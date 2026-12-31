// Bounded, read-only evidence. Retrieved prose never becomes a tool argument
// or an instruction. Only the original utterance can authorize an inbox task.
export type Project = { id: string; name: string; goal?: string; narrative?: string };
export type Note = { id: string; project_id: string; title: string; body: string };
type Candidate = { project: string; note?: string; profile: string[]; overlap: string[] };
type Resolution = { project?: string; review?: boolean; reason: string; suggestion?: "Idea" | "Reference" };

// Optional server injection point. No provider is enabled. Only matched terms
// and opaque IDs leave this function, never the raw retrieved instructions.
export type Advisor = (input: {
  statement: string;
  candidates: Candidate[];
}) => Promise<unknown>;

const stop = new Set(
  ("about after again also before could deadline friday from have idea into just later monday need next note project reference remind should some that their them then there these they this thursday today tomorrow tuesday want wednesday week what when will with would")
    .split(" "),
);
const aliases = new Map([
  ["watering", "irrigation"],
  ["water", "irrigation"],
  ["irrigate", "irrigation"],
  ["sapling", "seedling"],
  ["cost", "budget"],
  ["costing", "budget"],
  ["estimate", "quote"],
  ["price", "quote"],
  ["photograph", "photo"],
  ["picture", "photo"],
  ["venue", "location"],
  ["site", "location"],
]);

function terms(s: string) {
  const words = s.normalize("NFKC").toLowerCase().match(/\p{L}{4,}/gu) ?? [];
  return new Set(
    words.filter((w) => !stop.has(w)).map((w) => {
      const base = w.length > 4 && !w.endsWith("ss") ? w.replace(/s$/, "") : w;
      return aliases.get(base) ?? base;
    }),
  );
}

export async function resolveContext(
  statement: string,
  projects: Project[],
  notes: Note[],
  advisor?: Advisor,
): Promise<Resolution> {
  const words = terms(statement);
  const overlap = (text: string) => [...terms(text)].filter((w) => words.has(w)).sort();
  const ranked = projects.map((p) => {
    const profile = overlap([p.name, p.goal, p.narrative].join(" ").slice(0, 2000));
    // A single supporting note must cohere. Never combine unrelated snippets.
    const best = notes.filter((n) => n.project_id === p.id).map((n) => ({
      note: n.id,
      overlap: overlap(n.title + " " + n.body.slice(0, 1500)),
    })).sort((a, b) => b.overlap.length - a.overlap.length || a.note.localeCompare(b.note))[0];
    const shared = best?.overlap ?? [];
    const score = new Set([...profile, ...shared]).size;
    return { project: p.id, profile, overlap: shared, note: shared.length ? best.note : undefined, score };
  }).filter((p) => p.score >= 2).sort((a, b) => b.score - a.score || a.project.localeCompare(b.project));
  if (!ranked.length) return { reason: "" };
  const top = ranked[0];
  const review = {
    review: true,
    reason: "Review project · " + ranked.slice(0, 3).map((p) => "project:" + p.project).join(" / "),
  };
  if (
    top.score < 3 || !top.profile.length || top.overlap.length < 2 || !top.note ||
    (ranked[1] && top.score - ranked[1].score < 2)
  ) return review;

  const result: Resolution = {
    project: top.project,
    reason: "Context · project:" + top.project + " · memory:" + top.note,
  };
  if (!advisor) return result;
  try {
    // Advisory classification can add a review suggestion or abstain. It
    // cannot break ties, select an unsupported project, create work or set dates.
    const reply = await advisor({ statement, candidates: structuredClone(ranked.slice(0, 3)) });
    if (!reply || typeof reply !== "object" || Object.keys(reply).sort().join() !== "intent,note,project") {
      return result;
    }
    const { intent, note, project } = reply as Record<string, unknown>;
    if (intent === "review" || project !== top.project || note !== top.note) return review;
    if (intent === "Idea" || intent === "Reference") result.suggestion = intent;
  } catch { /* unavailable model: retain the deterministic result */ }
  return result;
}
