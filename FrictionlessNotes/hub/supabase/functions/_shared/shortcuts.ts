// The MCP handler authenticates the device before dispatch. Only these five
// intent shapes are exposed to Shortcuts. Never forward arbitrary tool arguments.
type Fields = Record<string, unknown>;
type ToolReply = { content: { type: string; text: string }[]; structuredContent?: unknown; isError?: boolean };
type Call = (name: string, args: Fields) => Promise<ToolReply>;

function record(v: unknown): v is Fields {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function string(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function say(spoken: string, status = 200): Response {
  return Response.json({ ok: status === 200, spoken }, {
    status,
    headers: { "cache-control": "no-store", ...(status === 405 ? { allow: "POST" } : {}) },
  });
}

// Limit speech, not stored text. Skip links and internal IDs when reading aloud.
function brief(text: string, max = 320) {
  const clean = text.replace(/https?:\/\/\S+/gi, "link")
    .replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi, "")
    .replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  if (chars.length <= max) return clean;
  const head = chars.slice(0, max - 1).join("");
  return (head.lastIndexOf(" ") > max / 2 ? head.slice(0, head.lastIndexOf(" ")) : head) + "…";
}

function planSpeech(text: string) {
  // Read the first item per section so a long deadline list cannot crowd out today.
  const sections = new Map<string, string>();
  let key = "";
  for (const line of text.split("\n")) {
    if (line.startsWith("## ")) key = line.slice(3).split(" (")[0].trim();
    else if (key && line.startsWith("- ") && !sections.has(key)) sections.set(key, line.slice(2));
  }
  const lines = ["Review status", "At risk", "Today", "Due", "Needs you"].flatMap((label) => {
    const item = sections.get(label);
    if (!item || /^nothing( dated| scheduled)?$/i.test(item.trim())) return [];
    if (label === "Today" && sections.has("Review status") && item.startsWith("Check status first · ")) return [];
    if (label === "Review status") return [brief(item, 75).replace(/\.$/, "")];
    return [label + ". " + brief(item.replaceAll(" · ", ", "), 90)];
  });
  if (lines.length) return brief(lines.join(". "));
  if (sections.has("Today")) return "No scheduled work, hard deadlines, or risks to report.";
  return brief(text);
}

function recallSpeech(data: unknown) {
  if (!record(data) || !Array.isArray(data.results)) return "";
  if (!data.results.length) return "I found no matching records.";
  const first = data.results[0];
  if (!record(first)) return "";
  const content = string(first.text) || string(first.title);
  if (!content) return "";
  const context = [string(first.project), string(first.source)].filter(Boolean).join(", ");
  return brief((context ? brief(context, 70) + ". " : "") + content);
}

function resumeSpeech(data: unknown) {
  if (
    !record(data) || !record(data.project) || !string(data.project.name) ||
    !Array.isArray(data.open_steps) || !Array.isArray(data.memories)
  ) return "";
  const lines = [brief(string(data.project.name), 60)];
  const steps = data.open_steps.filter((s) => record(s) && string(s.text));
  const next = steps.find((s) => !s.waiting_on) ?? steps[0];
  if (next) {
    lines.push("Open step. " + brief(string(next.text), 90));
    if (next.waiting_on) lines.push("Waiting on " + brief(string(next.waiting_on), 55));
  } else lines.push("No open steps");
  const memory = data.memories.find((m) => record(m) && (string(m.text) || string(m.title)));
  const context = memory
    ? string(memory.text) || string(memory.title)
    : string(data.project.narrative) || string(data.project.goal);
  if (context) lines.push((memory ? "Saved note. " : "") + context);
  return brief(lines.join(". "));
}

export async function handleShortcut(req: Request, call: Call, allowed: (name: string) => boolean): Promise<Response> {
  if (req.method !== "POST") return say("Send this shortcut as a POST request.", 405);
  let body: unknown;
  try {
    const raw = await req.text();
    if (raw.length > 16_384) return say("That request is too long.", 413);
    body = JSON.parse(raw);
  } catch {
    return say("Check the shortcut’s JSON request body.", 400);
  }
  if (!record(body) || Object.keys(body).some((k) => !["action", "text", "project"].includes(k))) {
    return say("Check the shortcut fields.", 400);
  }
  const text = string(body.text);
  const project = string(body.project);
  if (("project" in body && !project) || ("text" in body && !text)) return say("Provide nonempty text.", 400);
  let name: string;
  let args: Fields;
  switch (body.action) {
    case "recall":
    case "remember":
      if (!text) return say("Provide text to remember or look up.", 400);
      name = body.action === "recall" ? "search" : "remember";
      args = name === "search" ? { query: text } : { text, kind: "note" };
      if (project) args.project = project;
      break;
    case "capture":
      if (!text || project) return say("Provide only task text for the inbox.", 400);
      name = "capture";
      args = { text };
      break;
    case "now":
      if (text || project) return say("The briefing takes no additional fields.", 400);
      name = "now";
      args = {};
      break;
    case "resume":
      if (!project || text) return say("Provide just a project name.", 400);
      name = "resume_project";
      args = { project };
      break;
    default:
      return say("Unknown shortcut action.", 400);
  }

  const failure = () =>
    say(
      name === "remember" || name === "capture"
        ? "I couldn’t verify the save. Check the hub before trying again."
        : "I couldn’t retrieve that information. Check the request and hub connection.",
      502,
    );
  try {
    if (!allowed(name)) return say("This shortcut does not have permission for that action.", 403);
    const result = await call(name, args);
    if (result.isError) return failure();
    if (name === "search" || name === "resume_project") {
      const speech = name === "search"
        ? recallSpeech(result.structuredContent)
        : resumeSpeech(result.structuredContent);
      return speech ? say(speech) : failure();
    }
    const message = string(result.content.find((c) => c.type === "text")?.text);
    if (!message) return failure();
    if (name === "now") return say(planSpeech(message));
    const receipt = brief(message.replace(/^→\s*/, "").replace(/\s*\([^()]*\bid\s+[\da-f-]{8,}\)\s*$/i, ""));
    return receipt ? say(receipt) : failure();
  } catch {
    // Never return server exceptions, bearer headers, or database diagnostics to the device.
    return failure();
  }
}
