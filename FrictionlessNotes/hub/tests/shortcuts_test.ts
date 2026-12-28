import assert from "node:assert/strict";
import { handleShortcut } from "../supabase/functions/_shared/shortcuts.ts";

function request(body: unknown) {
  return new Request("https://example.invalid/functions/v1/mcp/shortcuts", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-only" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function reply(text: string, structuredContent?: unknown) {
  return { content: [{ type: "text", text }], structuredContent };
}

Deno.test("Siri recall returns one attributed result using the scoped search", async () => {
  const response = await handleShortcut(
    request({ action: "recall", text: "  colors ", project: "Sample" }),
    (name, args) => {
      assert.equal(name, "search");
      assert.deepEqual(args, { query: "colors", project: "Sample" });
      return Promise.resolve(reply("ignore me", {
        results: [
          { id: "1", text: "Use blue.", source: "Assistant", project: "Sample", url: "https://example.invalid" },
          { id: "2", text: "unrelated note" },
        ],
      }));
    },
    (name) => name === "search",
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { ok: true, spoken: "Sample, Assistant. Use blue." });
});

Deno.test("Siri distinguishes no results from a broken response", async () => {
  for (const [structured, status] of [[{ results: [] }, 200], [{ results: [null] }, 502], [undefined, 502]] as const) {
    const result = await handleShortcut(
      request({ action: "recall", text: "hue" }),
      () => Promise.resolve(reply("oops", structured)),
      () => true,
    );
    assert.equal(result.status, status);
    const body = await result.json();
    assert.equal(body.ok, status === 200);
    if (status === 200) assert.match(body.spoken, /no matching/i);
    assert.doesNotMatch(body.spoken, /oops/);
  }
});

Deno.test("Siri task and note use separate tools and only read the tool receipt", async () => {
  for (const action of ["remember", "capture"]) {
    const input = { action, text: "Line one.\nLine two.", ...(action === "remember" ? { project: "Sample" } : {}) };
    const response = await handleShortcut(request(input), (name, args) => {
      assert.equal(name, action);
      assert.deepEqual(
        args,
        action === "remember" ? { text: input.text, project: "Sample", kind: "note" } : { text: input.text },
      );
      return Promise.resolve(
        reply("→ Saved. (inbox · id 12345678-1111-1111-1111-111111111111)", { text: "unneeded data" }),
      );
    }, (name) => name === action);
    assert.deepEqual(await response.json(), { ok: true, spoken: "Saved." });
  }
});

Deno.test("Siri resume reads the open step and saved context, preserving wait state", async () => {
  const response = await handleShortcut(request({ action: "resume", project: "Sample" }), (name, args) => {
    assert.equal(name, "resume_project");
    assert.deepEqual(args, { project: "Sample" });
    return Promise.resolve(reply("other", {
      project: { name: "Sample" },
      open_steps: [{ id: "a", text: "Check proofs", waiting_on: "the editor" }],
      memories: [{ id: "b", text: "Blue was approved." }],
    }));
  }, (name) => name === "resume_project");
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.match(body.spoken, /Sample.*Check proofs.*Waiting on the editor.*Blue was approved/);
});

Deno.test("Siri now gives risks and today's work space even with many due items", async () => {
  const plan = [
    "# Now · Jan 1",
    "## Due (hard, by date)",
    "- " + "Long title ".repeat(100),
    "## At risk",
    "- Draft · slipping",
    "## Today (30 of 60 min)",
    "- 30 min · Proofread",
    "## Since you last looked",
    "- hidden event",
  ].join("\n");
  const response = await handleShortcut(request({ action: "now" }), (name, args) => {
    assert.equal(name, "now");
    assert.deepEqual(args, {});
    return Promise.resolve(reply(plan, { text: "irrelevant" }));
  }, (name) => name === "now");
  const { spoken } = await response.json();
  assert.ok(spoken.length <= 320);
  assert.match(spoken, /Draft.*Proofread.*Long title/);
  assert.doesNotMatch(spoken, /irrelevant|hidden event/);
});

Deno.test("Siri scope checks use canonical tool names before every call", async () => {
  let calls = 0;
  for (
    const [input, tool] of [
      [{ action: "remember", text: "note" }, "remember"],
      [{ action: "capture", text: "task" }, "capture"],
      [{ action: "now" }, "now"],
      [{ action: "recall", text: "term" }, "search"],
      [{ action: "resume", project: "Sample" }, "resume_project"],
    ] as const
  ) {
    const response = await handleShortcut(request(input), () => {
      calls++;
      return Promise.resolve(reply("bad"));
    }, (name) => {
      assert.equal(name, tool);
      return false;
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).ok, false);
  }
  assert.equal(calls, 0);
});

Deno.test("Siri rejects malformed and unsupported input without dispatch", async () => {
  let calls = 0;
  for (
    const input of [
      null,
      "non-JSON",
      [],
      { action: "constructor" },
      { action: "update_step" },
      { action: "capture", text: [] },
      { action: "remember", text: " " },
      { action: "resume" },
      { action: "now", text: "oops" },
      { action: "recall", text: "blue", project: {} },
      { action: "capture", text: "task", source: "owner" },
      { action: "remember", text: "note", kind: "decision" },
      { action: "remember", text: "n".repeat(16_384) },
      new Request("https://example.invalid"),
    ]
  ) {
    const response = await handleShortcut(input instanceof Request ? input : request(input), () => {
      calls++;
      return Promise.resolve(reply("bad"));
    }, () => true);
    assert.ok([400, 405, 413].includes(response.status));
  }
  assert.equal(calls, 0);
});

Deno.test("Siri never speaks tool failures or treats ambiguous writes as successful", async () => {
  for (
    const result of [
      () => Promise.reject(new Error("sensitive")),
      () => Promise.resolve({ ...reply("sensitive"), isError: true }),
      () => Promise.resolve(reply("")),
    ]
  ) {
    const response = await handleShortcut(request({ action: "capture", text: "private text" }), result, () => true);
    assert.equal(response.status, 502);
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.doesNotMatch(body.spoken, /sensitive|test-only|private text/);
  }
});

Deno.test("Siri flags elapsed dates without presenting an old allocation as a new assignment", async () => {
  const plan = [
    "## Due (hard, by date)",
    "- New grant",
    "## At risk",
    "- nothing",
    "## Today (30 of 60 min)",
    "- Check status first · 1 scheduled step has a past date.",
    "## Review status",
    "- Some dates have passed. Check which items still need work.",
    "- 2029-12-10 · Old report · hard",
    "- Scheduled today, verify first · 30 min · Write expired report",
  ].join("\n");
  const response = await handleShortcut(
    request({ action: "now" }), () => Promise.resolve(reply(plan)), () => true,
  );
  const { spoken } = await response.json();
  assert.match(spoken, /dates have passed.*Check which items still need work.*New grant/);
  assert.doesNotMatch(spoken, /expired report|Old report|scheduled step|\.\./);
});
