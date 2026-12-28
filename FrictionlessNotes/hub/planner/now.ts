// The `now` resource and `list_plan` tool (DESIGN-PM.md §9.2): the Now strip
// (Due · At risk · Today), targets with their dated paths, open decisions and
// pending proposals, rendered compactly for an assistant. Pure functions over
// a Ledger and a PlanAssessment.

import { type Day, formatEEEMMMd, shiftDay } from "./dates.ts";
import {
  type Allocation,
  capacityMinutes,
  committedMinutes,
  type Decision,
  decisionIsOpen,
  type Ledger,
  type PlanAssessment,
  type Target,
  TARGET_STATE_LABEL,
  type TargetState,
  tasksFor,
} from "./models.ts";

export interface ProposalLike {
  id: string;
  kind: string;
  target_id?: string | null;
  task_id?: string | null;
  change: unknown;
  evidence?: string | null;
  source: string;
  created_at: string;
  expires_at: string;
}

function changeFields(p: ProposalLike): Record<string, unknown> {
  return p.change && typeof p.change === "object" ? p.change as Record<string, unknown> : {};
}

function proposedDue(p: ProposalLike): string {
  const due = changeFields(p).due;
  return typeof due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : "9999-99-99";
}

// An unreviewed proposal must never affect schedule or capacity. Use the
// wall clock for expiration even if the scheduled cleanup hasn't run yet.
function pendingReview(rows: ProposalLike[], now: Date) {
  return rows.filter(p => Date.parse(p.expires_at) > now.getTime())
    .sort((x, y) => proposedDue(x).localeCompare(proposedDue(y)) ||
      Date.parse(x.expires_at) - Date.parse(y.expires_at) || x.id.localeCompare(y.id));
}

function proposalLine(p: ProposalLike, ledger: Ledger, zone: string) {
  const c = changeFields(p);
  const subject = c.title || ledger.targets.find(t => t.id === p.target_id)?.title ||
    ledger.tasks.find(t => t.id === p.task_id)?.text || c.text || p.kind;
  const due = proposedDue(p);
  const date = due === "9999-99-99" ? "" : due + " · " + (c.kind === "hard" ? "hard" : c.kind === "goal" ? "goal" : "date") + " · ";
  const expires = new Intl.DateTimeFormat("en-US", {
    year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: zone, timeZoneName: "short",
  }).format(new Date(p.expires_at));
  const label = String(subject).replace(/\s+/g, " ").slice(0, 140);
  const steps = Array.isArray(c.steps) && c.steps.length ? ` · ${c.steps.length} steps` : "";
  return `- ${date}${label}${steps} · ${p.source} · expires ${expires} [${p.id}]`;
}

export interface EventLike {
  id: number;
  at: string;
  source: string;
  kind: string;
  entity: string;
  entity_id?: string | null;
  summary: string;
}

export interface PlanView {
  today: Day;
  computedAt: string;
  due: { id: string; title: string; due: Day; kind: string; state: TargetState; slackDays: number | null; project?: string }[];
  atRisk: { id: string; title: string; state: TargetState; reason: string }[];
  today_cut: { taskId: string; text: string; minutes: number; target?: string }[];
  capacityToday: number;
  committedToday: number;
  decisions: Decision[];
  proposals: ProposalLike[];
}

export function planView(ledger: Ledger, a: PlanAssessment, proposals: ProposalLike[] = [], now = new Date()): PlanView {
  const taskByID = new Map(ledger.tasks.map((t) => [t.id, t]));
  const targetByID = new Map(ledger.targets.map((t) => [t.id, t]));
  const projectByID = new Map(ledger.projects.map((p) => [p.id, p]));
  const open = ledger.targets.filter((t) => !t.done);
  const hard = open.filter((t) => t.kind === "hard" && t.due).sort((x, y) => (x.due! < y.due! ? -1 : x.due! > y.due! ? 1 : 0));
  const due = hard.map((t) => {
    const st = a.targets[t.id];
    return {
      id: t.id, title: t.title, due: t.due!, kind: t.kind, state: st?.state ?? "onTrack", slackDays: st?.slackDays ?? null,
      project: t.projectID ? projectByID.get(t.projectID)?.name : undefined,
    };
  });
  const atRisk = open
    .filter((t) => ["willMiss", "atRisk", "slipping"].includes(a.targets[t.id]?.state))
    .sort((x, y) => sev(a.targets[x.id].state) - sev(a.targets[y.id].state))
    .map((t) => {
      const st = a.targets[t.id];
      let reason = `${st.slackDays ?? "?"} d slack`;
      if (st.lateTaskIDs.length > 0) {
        const s = taskByID.get(st.lateTaskIDs[0]);
        const ps = s ? a.steps[s.id] : undefined;
        if (s && ps) reason = `${s.text} lands ${ps.plannedEnd ? formatEEEMMMd(ps.plannedEnd) : "never"}, had to finish by ${ps.wall ? formatEEEMMMd(ps.wall) : "?"}`;
      }
      return { id: t.id, title: t.title, state: st.state, reason };
    });
  const today_cut = (a.allocations[a.today] ?? []).map((al: Allocation) => {
    const t = taskByID.get(al.taskID);
    const tg = t?.targetID ? targetByID.get(t.targetID) : undefined;
    return { taskId: al.taskID, text: t?.text ?? "?", minutes: al.minutes, target: tg?.title };
  });
  return {
    today: a.today,
    computedAt: a.computedAt,
    due,
    atRisk,
    today_cut,
    capacityToday: capacityMinutes(ledger.capacity, a.today),
    committedToday: committedMinutes(a, a.today),
    decisions: ledger.decisions.filter((d) => decisionIsOpen(d, now)).sort((x, y) => (x.raisedBy === "engine" ? 0 : 1) - (y.raisedBy === "engine" ? 0 : 1)),
    proposals: pendingReview(proposals, now),
  };
}

function sev(s: TargetState): number {
  return ({ willMiss: 0, atRisk: 1, slipping: 2, onTrack: 3, backlog: 4, done: 5 } as Record<TargetState, number>)[s];
}

function slackText(d: number | null | undefined): string {
  if (d === null || d === undefined) return "";
  return d < 0 ? ` · ${-d} d late` : ` · ${d} d slack`;
}

/** The briefing an assistant reads at the start of every conversation. */
export function nowText(ledger: Ledger, a: PlanAssessment, proposals: ProposalLike[] = [], since: EventLike[] = [], now = new Date(), zone = "UTC"): string {
  const v = planView(ledger, a, proposals, now);
  // The ledger may predate today's assessment. Keep all dates and allocations
  // intact, but don't turn a past deadline into a new instruction to act.
  const past = ledger.targets.filter((t) => !t.done && t.due && t.due < a.today)
    .sort((x, y) => x.due!.localeCompare(y.due!));
  const pastIDs = new Set(past.map((t) => t.id));
  const due = v.due.filter((d) => !pastIDs.has(d.id));
  const risks = v.atRisk.filter((r) => !pastIDs.has(r.id));
  const steps = new Map(ledger.tasks.map((t) => [t.id, t]));
  const review: string[] = [];
  const today: string[] = [];
  for (const t of v.today_cut) {
    const step = steps.get(t.taskId);
    const line = `${t.minutes} min · ${t.text}${t.target ? ` (${t.target})` : ""}`;
    if (step?.dueDate && step.dueDate < a.today) review.push(`${step.dueDate} · ${line}`);
    else if (step?.targetID && pastIDs.has(step.targetID)) review.push(line);
    else today.push(line);
  }
  // Engine prompts about missed dates stay available in list_plan. Keep human
  // questions visible even if their target date passed.
  const decisions = v.decisions.filter((d) => !(d.raisedBy === "engine" && d.targetID && pastIDs.has(d.targetID)));
  const L: string[] = [];
  L.push(`# Now · ${formatEEEMMMd(v.today)} (plan ${v.computedAt.slice(0, 16).replace("T", " ")} UTC)`);
  L.push("");
  L.push("## Due (hard, by date)");
  if (due.length === 0) L.push("- nothing dated");
  for (const d of due.slice(0, 8)) L.push(`- ${d.due} · ${d.title} · ${TARGET_STATE_LABEL[d.state]}${slackText(d.slackDays)}`);
  L.push("");
  L.push("## At risk");
  if (risks.length === 0) L.push("- nothing");
  for (const r of risks) L.push(`- ${r.title} · ${TARGET_STATE_LABEL[r.state]} · ${r.reason}`);
  L.push("");
  L.push(`## Today (${v.committedToday} of ${v.capacityToday} min)`);
  if (v.today_cut.length === 0) L.push("- nothing scheduled");
  for (const line of today) L.push(`- ${line}`);
  if (review.length) L.push(`- Check status first · ${review.length} scheduled ${review.length === 1 ? "step has" : "steps have"} a past date.`);
  if (past.length || review.length) {
    L.push("");
    L.push("## Review status");
    L.push("- Some dates have passed. Check which items still need work.");
    for (const t of past.slice(0, 8)) L.push(`- ${t.due} · ${t.title} · ${t.kind}`);
    if (past.length > 8) L.push(`- … and ${past.length - 8} more in list_plan`);
    for (const line of review) L.push(`- Scheduled today, verify first · ${line}`);
  }
  if (decisions.length > 0) {
    L.push("");
    L.push(`## Needs you (${decisions.length})`);
    for (const d of decisions.slice(0, 5)) {
      L.push(`- [${d.code}] ${d.question}` + (d.options.length ? ` — options: ${d.options.map((o) => o.label).join(" / ")}` : ""));
    }
  }
  if (v.proposals.length > 0) {
    L.push("");
    L.push(`## Proposals waiting (${v.proposals.length}) · awaiting owner approval`);
    for (const p of v.proposals.slice(0, 12)) L.push(proposalLine(p, ledger, zone));
    if (v.proposals.length > 12) L.push(`- ${v.proposals.length - 12} more in list_plan(scope=proposals)`);
  }
  L.push("");
  L.push("## Since you last looked");
  if (since.length === 0) L.push("- nothing new");
  for (const e of since.slice(-12)) L.push(`- ${e.at.slice(0, 16).replace("T", " ")} · ${e.source} ${e.kind} ${e.entity}: ${e.summary}`);
  if (since.length > 12) L.push(`- … and ${since.length - 12} more`);
  return L.join("\n");
}

export function summarizeChange(change: unknown): string {
  if (change && typeof change === "object") {
    return Object.entries(change as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
      .join(", ")
      .slice(0, 200);
  }
  return String(change);
}

/** Full plan for `list_plan`: every open target with its dated path. */
export function listPlan(ledger: Ledger, a: PlanAssessment, scope = "all", proposals: ProposalLike[] = [], now = new Date()) {
  const v = planView(ledger, a, proposals, now);
  const projectByID = new Map(ledger.projects.map((p) => [p.id, p]));
  const wantTargets = scope === "all" || scope === "targets" || scope.startsWith("project:");
  const projectFilter = scope.startsWith("project:") ? scope.slice(8).trim().toLowerCase() : null;
  const targets = !wantTargets ? [] : ledger.targets
    .filter((t) => !t.done)
    .filter((t) => !projectFilter || (t.projectID && projectByID.get(t.projectID)?.name.toLowerCase().includes(projectFilter)))
    .sort((x, y) => ((x.due ?? "9999") < (y.due ?? "9999") ? -1 : (x.due ?? "9999") > (y.due ?? "9999") ? 1 : 0))
    .map((t: Target) => {
      const st = a.targets[t.id];
      return {
        id: t.id,
        title: t.title,
        due: t.due ?? null,
        kind: t.kind,
        project: t.projectID ? projectByID.get(t.projectID)?.name ?? null : null,
        state: st?.state ?? null,
        slackDays: st?.slackDays ?? null,
        remainingMinutes: st?.remainingMinutes ?? 0,
        whyItMatters: t.whyItMatters ?? null,
        steps: tasksFor(ledger, t.id).map((s) => {
          const ps = a.steps[s.id];
          return {
            id: s.id, text: s.text, done: s.done, effortMinutes: s.effortMinutes ?? null, leadDays: s.leadDays,
            milestone: s.milestone, needsYou: s.needsYou, waitingOn: s.waitingOn ?? null,
            wall: ps?.wall ?? null, plannedStart: ps?.plannedStart ?? null, plannedEnd: ps?.plannedEnd ?? null,
            targetDate: ps?.targetDate ?? null, late: ps?.late ?? false,
          };
        }),
      };
    });
  const loose = (scope === "all" || scope === "tasks")
    ? ledger.tasks.filter((t) => !t.done && t.category === "todo" && (!t.targetID || !ledger.targets.some((x) => x.id === t.targetID && !x.done)))
      .map((t) => ({ id: t.id, text: t.text, dueDate: t.dueDate ?? null, dueKind: t.dueKind ?? null, effortMinutes: t.effortMinutes ?? null, targetDate: a.steps[t.id]?.targetDate ?? null }))
    : [];
  const week: { day: Day; capacity: number; committed: number }[] = [];
  for (let i = 0; i < 7; i++) {
    const d = shiftDay(a.today, i);
    week.push({ day: d, capacity: capacityMinutes(ledger.capacity, d), committed: committedMinutes(a, d) });
  }
  return {
    today: v.today,
    computedAt: v.computedAt,
    now: { due: v.due, atRisk: v.atRisk, today: v.today_cut, capacityToday: v.capacityToday, committedToday: v.committedToday },
    week,
    targets,
    looseTasks: loose,
    decisions: (scope === "all" || scope === "decisions" || scope === "now") ? v.decisions : [],
    proposals: (scope === "all" || scope === "proposals" || scope === "now") ? v.proposals : [],
  };
}
