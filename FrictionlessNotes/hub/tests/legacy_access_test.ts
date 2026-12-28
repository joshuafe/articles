import assert from "node:assert/strict";
import { todayIn } from "../planner/dates.ts";
import type { ApiToken } from "../supabase/functions/_shared/db.ts";

type Route = "sync" | "feed" | "replan";
type Handler = (req: Request) => Promise<Response>;
type Role = Pick<ApiToken, "kind" | "trusted" | "memory_access">;

// Register the real handlers without binding a port. The fixture replaces
// PostgREST and the environment reader so no credentials or network are used.
const handlers = new Map<Route, Handler>();
const serve = Deno.serve;
try {
  for (const route of ["sync", "feed", "replan"] as const) {
    Deno.serve = ((handler: Handler) => {
      handlers.set(route, handler);
    }) as unknown as typeof Deno.serve;
    await import(`../supabase/functions/${route}/index.ts`);
  }
} finally {
  Deno.serve = serve;
}

async function dispatch(route: Route, method: string, role: Role) {
  const originalFetch = globalThis.fetch;
  const originalEnv = Deno.env.get;
  const history: string[] = [];
  try {
    Deno.env.get = (key: string) =>
      key === "SUPABASE_URL" ? "https://example.invalid" : "fake-test-key";
    globalThis.fetch = (url) => {
      const path = new URL(String(url)).pathname.split("/").pop()!;
      history.push(path);
      if (path === "authenticate_token") {
        return Promise.resolve(
          Response.json([{
            id: "mock",
            source: "test",
            name: "sample",
            ...role,
          }]),
        );
      }
      if (path === "ledger_snapshot") {
        return Promise.resolve(Response.json({
          assessment: {
            today: todayIn("America/New_York"),
            computed_at: new Date().toISOString(),
          },
        }));
      }
      return Promise.resolve(Response.json([]));
    };
    const req = new Request("https://example.invalid/functions/v1/" + route, {
      method,
      headers: { authorization: "Bearer test-only" },
      body: method === "POST" ? "{}" : undefined,
    });
    return { response: await handlers.get(route)!(req), history };
  } finally {
    globalThis.fetch = originalFetch;
    Deno.env.get = originalEnv;
  }
}

Deno.test("scoped principals stop at authentication on all legacy routes", async () => {
  // Also check inconsistent role rows to keep the boundary independent of SQL constraints.
  for (const memory_access of ["read", "contribute", "voice"] as const) {
    for (const kind of ["assistant", "feed", "device"] as const) {
      for (const trusted of [true, false]) {
        for (
          const [route, method] of [["feed", "GET"], ["sync", "GET"], [
            "sync",
            "POST",
          ], ["replan", "POST"]] as const
        ) {
          const { response, history } = await dispatch(route, method, {
            kind,
            trusted,
            memory_access,
          });
          assert.equal(response.status, 401);
          assert.deepEqual(history, ["authenticate_token"]);
        }
      }
    }
  }
});

Deno.test("legacy sync still allows trusted non-feed credentials", async () => {
  for (const kind of ["device", "assistant", "feed"] as const) {
    for (const trusted of [true, false]) {
      const { response, history } = await dispatch("sync", "GET", {
        memory_access: "legacy",
        kind,
        trusted,
      });
      if (kind !== "feed" && trusted) {
        assert.equal(response.status, 200);
        assert.deepEqual(history, ["authenticate_token", "ledger_snapshot"]);
      } else {
        assert.equal(response.status, 401);
        assert.deepEqual(history, ["authenticate_token"]);
      }
    }
  }
});

Deno.test("only a legacy feed token gets the private calendar", async () => {
  for (const kind of ["device", "assistant", "feed"] as const) {
    const { response, history } = await dispatch("feed", "GET", {
      memory_access: "legacy",
      kind,
      trusted: false,
    });
    if (kind === "feed") {
      assert.equal(response.status, 200);
      assert.match(response.headers.get("cache-control")!, /no-store/);
      assert.match(await response.text(), /BEGIN:VCALENDAR/);
    } else {
      assert.equal(response.status, 401);
      assert.deepEqual(history, ["authenticate_token"]);
    }
  }
});

Deno.test("replan still allows the trusted legacy planner and blocks untrusted assistants", async () => {
  for (const kind of ["device", "assistant"] as const) {
    for (const trusted of [true, false]) {
      const { response, history } = await dispatch("replan", "POST", {
        kind,
        trusted,
        memory_access: "legacy",
      });
      if (trusted) {
        assert.equal(response.status, 200);
        assert.ok(history.includes("assessments"));
      } else {
        assert.equal(response.status, 401);
        assert.deepEqual(history, ["authenticate_token"]);
      }
    }
  }
});
