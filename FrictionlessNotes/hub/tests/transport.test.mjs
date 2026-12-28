import test from "node:test";
import assert from "node:assert/strict";
import { setup } from "./db.mjs";

// Run the actual edge bundle, the original migrations and the memory migration.
// Substitute only Deno's listener and the small PostgREST surface used here.
test("shared memory, end to end, on an isolated PostgreSQL ledger", async (t) => {
  const { db, author, other, voice, reader, legacy, project, rpc, one } = await setup();
  const oldFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = oldFetch;
    delete globalThis.Deno;
    await db.close();
  });
  const origin = "https://example.invalid", endpoint = origin + "/functions/v1/mcp";
  let handler;
  const env = { SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: "test-only" };
  globalThis.Deno = {
    env: { get: (k) => env[k] },
    serve: (h) => {
      handler = h;
    },
  };
  globalThis.fetch = async (url, init) => {
    const { pathname, searchParams: q, origin: host } = new URL(url);
    assert.equal(host, origin);
    const name = pathname.split("/").at(-1);
    const args = JSON.parse(init.body ?? "{}");
    if (pathname.includes("/rpc/")) {
      if (name === "authenticate_token") {
        return Response.json([await one("select * from authenticate_token($1)", [args.p_token])]);
      }
      assert.match(name, /^(fpm_[a-z_]+|ledger_snapshot)$/);
      try {
        return Response.json(await rpc(name, args));
      } catch (e) {
        return Response.json({ code: e.code, message: e.message }, { status: 400 });
      }
    }
    if (name === "settings") return Response.json([{ timezone: "America/New_York" }]);
    if (name === "cursors" && init.method === "GET") {
      return Response.json(
        (await db.query("select * from cursors where token_id=$1", [q.get("token_id").slice(3)])).rows,
      );
    }
    if (name === "cursors" && init.method === "POST") {
      await db.query("update cursors set last_event_id=$1 where token_id=$2", [args.last_event_id, args.token_id]);
      return new Response(null, { status: 204 });
    }
    if (name === "memories") {
      assert.equal(q.get("select"), "id,kind,title");
      const ids=q.get("id").match(/[a-f0-9-]{36}/g);
      return Response.json((await db.query("select id,kind,title from memories where id=any($1::uuid[])",[ids])).rows);
    }
    if (name === "events") {
      return Response.json(
        (await db.query("select * from events where id>$1 order by id limit 200", [q.get("id").slice(3)])).rows,
      );
    }
    assert.fail("Unmodelled REST endpoint " + pathname);
  };
  await import("../dist/mcp.js");
  const post = (user, obj, path = "") =>
    handler(
      new Request(endpoint + path, {
        method: "POST",
        headers: user ? { authorization: "Bearer " + user.key } : {},
        body: JSON.stringify(obj),
      }),
    );
  const mcp = async (user, method, params = {}) => (await post(user, { jsonrpc: "2.0", id: 1, method, params })).json();
  const call = (user, name, args = {}) => mcp(user, "tools/call", { name, arguments: args });
  const shortcut = (user, action, extra) => post(user, { action, ...extra }, "/shortcuts");
  await t.test("health and bearer boundaries", async () => {
    assert.equal((await (await handler(new Request(endpoint))).json()).version, "0.2.2");
    for (const user of [null, { key: "fpm_wrong" }, voice]) assert.equal((await post(user, {})).status, 401);
    assert.equal((await post(null, {}, "?t=" + author.key)).status, 401);
    assert.equal((await post(null, {}, "/" + author.key)).status, 401);
    assert.equal((await shortcut(legacy, "now")).status, 401);
    assert.equal((await shortcut(reader, "capture", { text: "denied" })).status, 403);
  });
  await t.test("permissions apply on discovery and direct calls", async () => {
    const names = async (user) => (await mcp(user, "tools/list")).result.tools.map((t) => t.name);
    assert.deepEqual((await names(reader)).sort(), ["fetch", "list_plan", "now", "resume_project", "search"]);
    assert.ok(!(await names(legacy)).includes("search"));
    assert.ok((await names(author)).includes("remember"));
    for (
      const [u, name] of [[reader, "capture"], [reader, "remember"], [legacy, "search"], [author, "accept_proposal"]]
    ) {
      assert.equal((await call(u, name)).error.code, -32602);
    }
    for (const name of ["capture", "remember"]) {
      const text = "accidental fpm_example_" + "a".repeat(48);
      assert.ok((await call(author, name, { text })).result.isError);
    }
    for (const token of [author,legacy]) {
      const err = await call(token, "update_step", { id: "slope", done: true });
      assert.match(err.result.content[0].text,/exact step UUID/);
    }
    assert.equal((await one("select count(*) as n from tasks where done")).n,0);
  });
  const note = {
    project: "Orchard",
    title: "Inspection",
    text: "Access is by the western gate.",
    kind: "handoff",
    evidence: "source_excerpt",
    locator: "https://example.org/survey",
    request_key: "test-1",
  };
  await t.test("one writer, independent reader, third assistant resumes with sources", async () => {
    const saved = (await call(author, "remember", note)).result;
    assert.match(saved.content[0].text, /Remembered/);
    assert.ok((await call(author, "remember", note)).result.structuredContent.duplicate);
    const [hit] = (await call(reader, "search", { query: "western gate", project })).result.structuredContent.results;
    assert.equal(hit.id, saved.structuredContent.id);
    const detail = (await call(other, "fetch", { id: hit.id })).result.structuredContent;
    assert.equal(detail.source, "claude");
    assert.equal(detail.text, note.text);
    assert.equal(detail.url, note.locator);
    const brief = (await call(other, "resume_project", { project: "Orchard" })).result;
    assert.equal(brief.structuredContent.memories[0].id, hit.id);
    for (const snippet of ["Afternoon sunlight", "Measure slope", "western gate", note.locator]) {
      assert.ok(brief.content[0].text.includes(snippet));
    }
    assert.ok((await call(other, "resume_project", { project: "Orch" })).result.isError);
    assert.ok((await call(other, "remember", { ...note, locator: "https://example.org/?token=bad" })).result.isError);
  });
  await t.test("voice reads the same note, adds context and captures a separate task", async () => {
    const speak = async (action, extra) => (await (await shortcut(voice, action, extra)).json()).spoken;
    assert.match(await speak("recall", { text: "western" }), /gate/i);
    assert.match(await speak("remember", { text: "Bring binoculars", project: "Orchard" }), /Remembered/);
    assert.match(await speak("capture", { text: "Call the surveyor" }), /Captured/);
    assert.match(await speak("capture", { text: "Call the surveyor" }), /Already captured/);
    const results = async (query) => (await call(reader, "search", { query })).result.structuredContent.results;
    assert.equal((await results("binoculars"))[0].source, "siri");
    assert.equal((await results("surveyor")).length, 1);
    assert.equal((await results("surveyor"))[0].kind, "task");
    assert.match(await speak("resume", { project: "Orchard" }), /western gate/);
  });
  await t.test("read now uses the existing planner and a per-client cursor", async () => {
    const now = async (u) => (await mcp(u, "resources/read", { uri: "frictionless://now" })).result.contents[0].text;
    assert.match(await now(reader), /handoff · Inspection \[memory:/);
    assert.doesNotMatch(await now(reader), /Inspection \[memory:/);
    assert.match(await now(other), /handoff · Inspection \[memory:/);
    assert.equal((await one("select count(*) n from assessments")).n, 0);
  });
  await t.test("idea browsing works across assistants and creates no commitment", async () => {
    const before=(await one("select count(*) n from tasks")).n;
    const old=await call(author,"remember",{title:"Idea: Build a windbreak",text:"Consider trees on the north side."});
    const fresh=await call(other,"remember",{kind:"idea",text:"Experiment with hedges."});
    const result=await call(reader,"search",{kind:"idea",query:"*"});
    assert.deepEqual(new Set(result.result.structuredContent.results.map(r=>r.id).filter(id=>id.startsWith("memory:"))),
      new Set([old.result.structuredContent.id,fresh.result.structuredContent.id]));
    assert.equal((await call(reader,"search",{query:"trees",kind:"idea",limit:30})).result.isError,true);
    assert.equal((await call(reader,"search",{query:"*",kind:"task"})).result.isError,true);
    assert.equal((await one("select count(*) n from tasks")).n,before);
  });
  await t.test("canonical Library links retain identity without accepting arbitrary query values", async () => {
    const link = "https://chatgpt.com/library?file_id=libfile_demo_0123456789abcdef&account_id=personal";
    const save = async (locator) =>
      (await call(author, "remember", { locator, text: "Orchard land survey", kind: "document" })).result;
    const saved = await save(link);
    const record = (await call(reader, "fetch", { id: saved.structuredContent.id })).result;
    assert.equal(record.structuredContent.url, link);
    for (
      const bad of [
        link + "&key=x",
        link + "#x",
        link.replace("chatgpt.com", "lookalike.invalid"),
        link.replace("personal", "secret"),
      ]
    ) {
      assert.ok((await save(bad)).isError);
    }
  });
  await t.test("revoking one credential blocks it without disabling others", async () => {
    await db.query("update api_tokens set revoked_at=now() where id=$1", [author.id]);
    assert.equal((await post(author, {})).status, 401);
    assert.ok((await call(other, "search", { query: "western" })).result.structuredContent.results.length);
  });
});
