import assert from "node:assert/strict";
import { authenticateOAuth, oauthChallenge, oauthMetadata } from "../supabase/functions/_shared/oauth.ts";
import { Rest } from "../supabase/functions/_shared/rest.ts";

const origin = "https://xxxxxxxxxxxxxxxxxxxx.supabase.co";
const resource = origin + "/functions/v1/mcp";
const issuer = origin + "/auth/v1";
const owner = "aaaa1111-1111-1111-1111-111111111111";
const client = "bbbb2222-2222-2222-2222-222222222222";
const id = "cccc3333-3333-3333-3333-333333333333";
const stranger = "dddd4444-4444-4444-4444-444444444444";
const db = new Rest(origin, "private-db-test-value");
const config: Record<string, string> = {
  SUPABASE_URL: origin,
  FPM_OAUTH_PUBLISHABLE_KEY: "public-test",
  FPM_OAUTH_OWNER_ID: owner,
  FPM_OAUTH_CLIENTS: JSON.stringify({ [client]: id }),
};
const assistant = {
  id,
  kind: "assistant",
  name: "Test",
  source: "test",
  trusted: false,
  memory_access: "read",
  revoked_at: null,
};
const claims = { iss: issuer, aud: resource, role: "authenticated", sub: owner, client_id: client, exp: 4102444800 };

function token(overrides: Record<string, unknown> = {}, alg = "ES256") {
  const enc = (v: unknown) => btoa(JSON.stringify(v)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return [enc({ alg }), enc({ ...claims, ...overrides }), "mockSignature"].join(".");
}

function setup(
  name: string,
  test: (f: {
    user: unknown;
    row: unknown;
    ok: boolean;
    requests: Request[];
  }) => Promise<void>,
) {
  Deno.test(name, async () => {
    const originalFetch = globalThis.fetch;
    const originalEnv = Deno.env.get;
    const f = { user: { id: owner } as unknown, row: assistant as unknown, ok: true, requests: [] as Request[] };
    // Replace the reader instead of accessing or mutating any real environment values.
    Deno.env.get = (key: string) => config[key];
    globalThis.fetch = (input, init) => {
      const req = new Request(input, init);
      f.requests.push(req);
      const body = req.url === issuer + "/user" ? f.user : [f.row];
      return Promise.resolve(Response.json(body, { status: f.ok ? 200 : 401 }));
    };
    try {
      await test(f);
    } finally {
      globalThis.fetch = originalFetch;
      Deno.env.get = originalEnv;
    }
  });
}

setup("OAuth discovery uses configured issuer even with a different request host", async (f) => {
  const req = new Request("https://untrusted.invalid/mcp/oauth-protected-resource");
  assert.equal(oauthChallenge(), `Bearer resource_metadata="${resource}/oauth-protected-resource"`);
  assert.deepEqual(await oauthMetadata(req)?.json(), {
    resource,
    authorization_servers: [issuer],
    bearer_methods_supported: ["header"],
  });
  assert.equal(oauthMetadata(new Request(resource)), null);
  assert.equal(f.requests.length, 0);
});

setup("OAuth defaults off and rejects role-row reuse or malformed settings", async (f) => {
  for (const clients of [undefined, "{", "[]", JSON.stringify({ [client]: id, [stranger]: id })]) {
    Deno.env.get = (key: string) => key === "FPM_OAUTH_CLIENTS" ? clients : config[key];
    assert.equal(oauthChallenge(), 'Bearer realm="frictionless-pm"');
    assert.equal(oauthMetadata(new Request(resource + "/oauth-protected-resource"))?.status, 404);
    assert.equal(await authenticateOAuth(db, token()), null);
  }
  assert.equal(f.requests.length, 0);
});

setup("OAuth verifies the exact bearer with Auth, then retrieves its dedicated role", async (f) => {
  for (const access of ["read", "contribute"]) {
    f.row = { ...assistant, memory_access: access };
    const jwt = token();
    const result = await authenticateOAuth(db, jwt);
    assert.equal(result?.id, id);
    assert.equal(result?.trusted, false);
    assert.equal(result?.memory_access, access);
    const [auth, role] = f.requests.splice(0);
    assert.equal(auth.url, issuer + "/user");
    assert.equal(auth.redirect, "error");
    assert.equal(auth.headers.get("authorization"), "Bearer " + jwt);
    assert.equal(auth.headers.get("apikey"), "public-test");
    assert.equal(new URL(role.url).searchParams.get("id"), "eq." + id);
    assert.equal(new URL(role.url).searchParams.get("revoked_at"), "is.null");
    assert.equal(role.headers.get("authorization"), "Bearer private-db-test-value");
  }
});

setup("OAuth requires successful Supabase Auth verification and matching owner", async (f) => {
  assert.equal(await authenticateOAuth(db, "fpm_chatgpt_legacy"), null);
  assert.equal(f.requests.length, 0);
  f.ok = false;
  assert.equal(await authenticateOAuth(db, token()), null);
  f.ok = true;
  f.user = { id: stranger };
  assert.equal(await authenticateOAuth(db, token()), null);
  assert.equal(f.requests.length, 2);
  globalThis.fetch = () => Promise.reject(new Error("unreachable"));
  assert.equal(await authenticateOAuth(db, token()), null);
});

setup("OAuth rejects wrong audience, role, subject, client, time, issuer and algorithm", async (f) => {
  for (
    const change of [
      { iss: "https://other.invalid/auth/v1" },
      { aud: "authenticated" },
      { aud: [resource] },
      { role: "service_role" },
      { sub: stranger },
      { client_id: stranger },
      { client_id: undefined },
      { is_anonymous: true },
      { exp: 1 },
      { exp: undefined },
      { nbf: 4102444800 },
    ]
  ) assert.equal(await authenticateOAuth(db, token(change)), null);
  assert.equal(await authenticateOAuth(db, token({}, "none")), null);
  assert.ok(f.requests.every((req) => req.url === issuer + "/user"));
});

setup("OAuth respects role revocation, type and scope on every request", async (f) => {
  for (
    const change of [
      { revoked_at: "2026-01-01" },
      { trusted: true },
      { kind: "device" },
      { kind: "feed" },
      { memory_access: "legacy" },
      { memory_access: "voice" },
      { id: stranger },
    ]
  ) {
    f.row = { ...assistant, ...change };
    assert.equal(await authenticateOAuth(db, token()), null);
  }
});
