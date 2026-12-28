// Optional OAuth resource server for the single-owner hub. Supabase Auth
// verifies the exact bearer before any of its claims are used for access.
import type { ApiToken, DB } from "./db.ts";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const META_PATH = "/oauth-protected-resource";

function config() {
  try {
    const owner = Deno.env.get("FPM_OAUTH_OWNER_ID");
    const origin = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
    const key = Deno.env.get("FPM_OAUTH_PUBLISHABLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY");
    if (!owner || !UUID.test(owner) || !key || !origin || !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(origin)) {
      return null;
    }
    const raw = JSON.parse(Deno.env.get("FPM_OAUTH_CLIENTS") || "null");
    if (typeof raw !== "object" || !raw || Array.isArray(raw)) return null;
    const clients = new Map<string, string>();
    const rows = new Set<string>();
    for (const [client, id] of Object.entries(raw)) {
      if (!UUID.test(client) || typeof id !== "string" || !UUID.test(id) || rows.has(id)) return null;
      clients.set(client, id);
      rows.add(id);
    }
    return { owner, clients, key, issuer: origin + "/auth/v1", resource: origin + "/functions/v1/mcp" };
  } catch {
    return null;
  }
}

export function oauthMetadata(req: Request): Response | null {
  const path = new URL(req.url).pathname;
  if (req.method !== "GET" || !(path === "/functions/v1/mcp" + META_PATH || path === "/mcp" + META_PATH)) return null;
  const cfg = config();
  if (!cfg) return new Response(null, { status: 404 });
  return Response.json({
    resource: cfg.resource,
    authorization_servers: [cfg.issuer],
    bearer_methods_supported: ["header"],
  }, { headers: { "access-control-allow-origin": "*", "cache-control": "no-store" } });
}

export function oauthChallenge(): string {
  const cfg = config();
  return cfg ? `Bearer resource_metadata="${cfg.resource}${META_PATH}"` : 'Bearer realm="frictionless-pm"';
}

function decodePart(part: string) {
  const binary = atob(part.replaceAll("-", "+").replaceAll("_", "/"));
  const text = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  return JSON.parse(text);
}

export async function authenticateOAuth(db: DB, bearer: string): Promise<ApiToken | null> {
  const cfg = config();
  if (
    !cfg || !cfg.clients.size || bearer.length > 16384 ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(bearer)
  ) {
    return null;
  }
  try {
    // Same GET as supabase.auth.getUser(jwt). Never use a host from the JWT,
    // follow redirects, or send this bearer to the PostgREST service client.
    const response = await fetch(cfg.issuer + "/user", {
      headers: { apikey: cfg.key, authorization: "Bearer " + bearer },
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return null;
    const user = await response.json();
    if (user?.id !== cfg.owner || user.is_anonymous === true) return null;

    const [header, payload] = bearer.split(".");
    const { alg } = decodePart(header);
    const claims = decodePart(payload);
    const now = Math.floor(Date.now() / 1000);
    if (
      (alg !== "ES256" && alg !== "RS256") ||
      claims.iss !== cfg.issuer || claims.aud !== cfg.resource ||
      claims.role !== "authenticated" || claims.sub !== cfg.owner || claims.is_anonymous === true ||
      !Number.isSafeInteger(claims.exp) || claims.exp <= now ||
      (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > now))
    ) return null;
    const id = cfg.clients.get(claims.client_id);
    if (!id) return null;

    // Re-check the server-controlled role each time, including immediate revocation.
    const { data, error } = await db.from("api_tokens")
      .select("id,name,kind,source,trusted,memory_access,revoked_at")
      .eq("id", id).is("revoked_at", null).maybeSingle();
    if (
      error || !data || data.id !== id || data.revoked_at !== null || data.kind !== "assistant" ||
      data.trusted !== false || (data.memory_access !== "read" && data.memory_access !== "contribute")
    ) return null;
    return {
      id,
      name: data.name,
      kind: "assistant",
      source: data.source,
      trusted: false,
      memory_access: data.memory_access,
    };
  } catch {
    // No request headers, claims or provider diagnostics in the response or logs.
    return null;
  }
}
