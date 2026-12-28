import assert from "node:assert/strict";
import { type Decision, emptyLedger, type PlanAssessment, type Target, type Task } from "./models.ts";
import { listPlan, nowText } from "./now.ts";

const createdAt = "2030-01-01T12:00:00Z";

function target(id: string, due: string, kind: Target["kind"] = "hard"): Target {
  return { id, title: id, due, kind, done: false, createdAt };
}
function task(id: string, targetID?: string): Task {
  return {
    id,
    targetID,
    text: id,
    done: false,
    category: "todo",
    createdAt,
    pathOrder: 0,
    leadDays: 0,
    milestone: false,
    needsYou: false,
    state: "todo",
  };
}
function decision(id: string, raisedBy: string): Decision {
  return {
    id,
    question: id,
    raisedBy,
    targetID: "Old report",
    code: id,
    whyNow: "",
    background: "",
    touches: "",
    ifUnanswered: "",
    options: [],
    askedAt: createdAt,
  };
}
function assessment(...ids: string[]): PlanAssessment {
  return {
    today: "2030-01-01",
    computedAt: createdAt,
    raised: [],
    steps: {},
    targets: {},
    allocations: { "2030-01-01": ids.map((taskID) => ({ taskID, minutes: 30 })) },
  };
}

Deno.test("Now separates elapsed open dates and their steps from today's work without changing the ledger", () => {
  const ledger = emptyLedger();
  ledger.targets = [
    target("Old report", "2029-12-31"),
    target("Annual goal", "2029-12-30", "goal"),
    { ...target("Closed report", "2029-12-30"), done: true },
    target("Due now", "2030-01-01"),
    target("Future work", "2030-01-03"),
  ];
  ledger.tasks = [task("Old step", "Old report"), task("Current step", "Due now")];
  ledger.decisions = [decision("Old automated warning", "engine"), decision("Open question", "user")];
  const a = assessment("Old step", "Current step");
  for (const t of ledger.targets) {
    a.targets[t.id] = { targetID: t.id, state: "atRisk", lateTaskIDs: [], remainingMinutes: 30 };
  }
  const before = structuredClone({ ledger, a });
  // A server clock in the next year must not override the planner's local day.
  const text = nowText(ledger, a, [], [], new Date("2031-01-01T12:00:00Z"));
  const [active, review] = text.split("## Review status");
  assert.match(active, /Due now/);
  assert.match(active, /## At risk[\s\S]*Future work/);
  assert.match(active, /Today \(60 of 120 min\)\n- 30 min · Current step/);
  assert.doesNotMatch(active, /Old report|Old step|Annual goal/);
  assert.match(review, /Check which items still need work/);
  assert.match(review, /2029-12-31 · Old report · hard/);
  assert.match(review, /2029-12-30 · Annual goal · goal/);
  assert.match(review, /verify first · 30 min · Old step/);
  assert.match(text, /Open question/);
  assert.doesNotMatch(text, /Closed report|Old automated warning/);
  assert.equal(listPlan(ledger, a).decisions.length, 2);
  assert.deepEqual({ ledger, a }, before);
});

Deno.test("Now checks an independent step deadline even without a dated target", () => {
  const ledger = emptyLedger();
  ledger.tasks = [{ ...task("Old step"), dueDate: "2029-12-15", dueKind: "hard" }];
  const a = assessment("Old step");
  const output = nowText(ledger, a);
  assert.match(output, /Check status first · 1 scheduled step has a past date/);
  assert.match(output, /verify first · 2029-12-15 · 30 min · Old step/);
  ledger.tasks[0].dueDate = a.today;
  assert.doesNotMatch(nowText(ledger, a), /Review status|Check status first/);
});

Deno.test("Pending dates stay separate, sorted and visible until the exact cutoff", () => {
  const now = new Date("2030-01-01T12:00:00Z");
  const ledger = emptyLedger();
  ledger.targets = [target("Approved deadline","2030-06-01")];
  const pending = Array.from({length:7}, (_,i) => ({
    id:"proposal-"+i, kind:"add_target", source:"assistant",
    change:{title:"Draft "+i,kind:i===0?"goal":"hard",due:"2030-01-0"+(i+2),steps:[{text:"Prepare"},{text:"Check"}]},
    created_at:createdAt, expires_at:"2030-01-03T21:00:00Z",
  })).reverse();
  pending.push({...pending[0],id:"OLD",expires_at:createdAt});
  const output = nowText(ledger,assessment(),pending,[],now,"America/New_York");
  const [active,review] = output.split("## Proposals waiting (7)");
  assert.match(active,/Approved deadline/);
  assert.doesNotMatch(active,/Draft/);
  assert.match(review,/2030-01-02 · goal · Draft 0 · 2 steps · assistant · expires Jan 3, 2030, 4:00 PM EST/);
  assert.match(review,/Draft 6/);
  assert.doesNotMatch(review,/OLD/);
  assert.equal(listPlan(ledger,assessment(),"proposals",pending,now).proposals[0].id,"proposal-0");
  assert.equal(pending[0].id,"proposal-6");
  const more=nowText(ledger,assessment(),pending.concat(pending),[],now);
  assert.match(more,/2 more in list_plan/);
});
