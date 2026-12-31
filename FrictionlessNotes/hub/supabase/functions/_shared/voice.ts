// Native microphone transport. A keyed original and its indexed annotations
// live in the existing memory ledger. No client-supplied tool or project IDs.
import type { ApiToken, DB } from "./db.ts";
import { allowed, callMemory, MemoryError } from "./memory.ts";

type Project = { id: string; name: string };
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function classify(text: string, projects: Project[]) {
  const parts = text.split(
    /(?:[;\n]+|[.!?]\s+|,?\s+(?:and\s+)?then\s+|,?\s+and\s+(?=I need to|I will|idea\b|remind me|new project\b))/i,
  )
    .map((s) => s.trim()).filter(Boolean);
  // Keep questions and conditional/quoted speech out of the task path.
  const uncertain = /[?"“”]|\b(?:maybe|perhaps|if|might|could|unless|said|asked|don't|not|never|cancel|instead)\b/i
    .test(text);
  return (parts.length && parts.length <= 12 ? parts : [text]).map((part) => {
    const matches = projects.filter((p) =>
      p.name.trim().length >= 3 &&
      new RegExp("(?<![\\p{L}\\p{N}])" + p.name.replace(/[.*+?^$()|[\]\\]/g, "\\$&") + "(?![\\p{L}\\p{N}])", "iu").test(
        part,
      )
    );
    const project = matches.length === 1 ? matches[0].id : undefined;
    let label = "Review";
    if (/^(?:idea\b|what if\b|consider\b)/i.test(part)) label = "Idea";
    else if (/^(?:reference\b|note\b|https?:\/\/)/i.test(part)) label = "Reference";
    else if (matches.length <= 1 && !uncertain && parts.length <= 12) {
      if (/^(?:new project|start a project|project)\b/i.test(part)) label = project ? "Project" : "Project candidate";
      else if (/^(?:I need to|I will|I'll|I’ll|remind me to|to[- ]?do:?)\s+\S/i.test(part) && part.length <= 4000) {
        label = "To-do";
      }
    }
    const date = /\b(?:deadline|due|no later than|must (?:be )?by)\b/i.test(part)
      ? "stated deadline for review"
      : /\b(?:tomorrow|today|next week|by|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{4}-\d\d-\d\d)\b/i.test(part)
      ? "timing hint for review"
      : "";
    return { part, project, label, date };
  });
}

export async function handleVoice(req: Request, db: DB, token: ApiToken) {
  const reply = (status: number, body: unknown = {}) =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });
  if (token.memory_access !== "voice" || !allowed(token, "remember", true) || !allowed(token, "capture", true)) {
    return reply(403);
  }
  const body = await req.json().catch(() => null);
  if (
    !body || Object.keys(body).sort().join() !== "capturedAt,id,text" ||
    typeof body.id !== "string" || !uuid.test(body.id) ||
    typeof body.text !== "string" || !body.text.trim() || body.text.length > 60000 ||
    typeof body.capturedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(body.capturedAt) ||
    !Number.isFinite(Date.parse(body.capturedAt))
  ) return reply(400);
  const id = body.id.toLowerCase();
  const key = "voice:" + id;
  try {
    const source = (await callMemory(db, token, "remember", {
      text: body.text,
      title: "Voice capture · " + body.capturedAt,
      locator: "FrictionlessNotes " + id,
      request_key: key,
      evidence: "user_statement",
    })).structuredContent.id;
    const projects = await db.from("projects").select("id,name").eq("archived", false);
    if (projects.error) throw projects.error;
    const parts = classify(body.text, projects.data);
    for (const [i, intent] of parts.entries()) {
      const request_key = key + ":" + i;
      // Preserve an earlier assignment across a project rename or a lost reply.
      const existing = await db.from("memories").select("id,project_id,title").eq("token_id", token.id)
        .eq("request_key", request_key).maybeSingle();
      if (existing.error) throw existing.error;
      const project = existing.data ? existing.data.project_id : intent.project;
      const title = existing.data?.title ??
        (intent.label + ": " + (intent.date ? intent.date + " · " : "") + intent.part.slice(0, 105));
      const action = existing.data?.id ?? (await callMemory(db, token, "remember", {
        text: intent.part,
        title,
        kind: intent.label === "Idea" ? "idea" : "note",
        locator: source,
        request_key,
        evidence: "assistant_summary",
        ...(project ? { project } : {}),
      })).structuredContent.id.slice(7);
      if (!title.startsWith("To-do:")) continue;
      // fpm_capture deduplicates by text for only two minutes. The annotation
      // UUID is a durable, server-issued primary key. Never upsert over edits.
      const result = await db.from("tasks").insert({
        id: action,
        text: intent.part,
        project_id: project ?? null,
        group_label: "inbox",
        source_capture_id: id,
        source_action_id: action,
        planned_by: token.source,
      });
      if (result.error) {
        if (result.error.code !== "23505") throw result.error;
        const prior = await db.from("tasks").select("source_capture_id,source_action_id").eq("id", action).single();
        if (prior.error || prior.data.source_capture_id !== id || prior.data.source_action_id !== action) {
          throw result.error;
        }
      }
    }
    return reply(200, { id, memory: source });
  } catch (e) {
    return reply(e instanceof MemoryError ? 422 : 503);
  }
}
