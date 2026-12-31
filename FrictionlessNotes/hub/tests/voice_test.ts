import { classify } from "../supabase/functions/_shared/voice.ts";

const projects = [{ id: "a", name: "Orchard" }, {
  id: "b",
  name: "Orchard Studio",
}];

Deno.test("ambiguous project, hypothetical, quoted, or negated speech stays for review", () => {
  for (
    const text of [
      "I need to visit Orchard Studio",
      "If it rains then I will reschedule",
      "She said: “I need to call”",
      "I will not order the paint",
      "Could I try a different shade?",
    ]
  ) {
    if (classify(text, projects).some((p) => p.label !== "Review")) {
      throw Error(text);
    }
  }
});

Deno.test("one statement can describe independent projects and dates without inheriting context", () => {
  const parts = classify(
    "Project Orchard. I need to check Orchard tomorrow and I will order paint due Friday",
    projects,
  );
  const [project, hint, deadline] = parts;
  if (
    parts.length !== 3 || project.label !== "Project" || hint.project !== "a" ||
    deadline.project ||
    hint.date !== "timing hint for review" ||
    deadline.date !== "stated deadline for review"
  ) throw Error("routing");
});
