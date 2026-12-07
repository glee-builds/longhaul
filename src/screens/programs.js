import { h } from "../ui.js";

const PATTERNS = {
  "full-body": "Whole body every session",
  "push-pull": "Alternates push days and pull days",
  "rotating-emphasis": "Whole body, with a rotating focus",
  "heavy-light": "Heavy day, then a lighter day",
};
const LEVELS = ["Easier", "Moderate", "Demanding"];

export const patternWords = (pattern) => PATTERNS[pattern] ?? "A mix of workouts";
export const levelLabel = (level) => LEVELS[Math.min(Math.max(level, 1), 3) - 1];
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// [8, 12] -> "8 to 12", [8, 8] -> "8"
// Timed blocks: "rounds" is minutes, not sets.
export const timedText = (block) => ({ emom: `one set a minute, ${block.rounds} min`, rounds: `as many rounds as you can, ${block.rounds} min` })[block.type] ?? null;
export const repsText = (reps) => (reps[0] === reps[1] ? String(reps[0]) : `${reps[0]} to ${reps[1]}`);

export async function render(root, ctx) {
  const enrollments = await ctx.store.all("enrollments");
  const cards = ctx.data.programs.map((p) => {
    const e = enrollments.find((x) => x.programId === p.id);
    const dots = Math.min(Math.max(p.level, 1), 3);
    return h("a", { class: "card tap program-card", href: `#/program/${encodeURIComponent(p.id)}` },
      h("div", { class: "row spread" }, h("h2", { class: "program-name" }, p.name), e?.active && h("span", { class: "pill" }, "Current")),
      h("p", null, p.summary),
      h("p", { class: "muted" }, patternWords(p.pattern)),
      h("p", { class: "level" },
        h("span", { class: "dots", "aria-hidden": "true" }, "●".repeat(dots) + "○".repeat(3 - dots)), ` ${levelLabel(p.level)}`),
      h("p", { class: "muted" }, `${plural(p.sessions, "session")} · ${plural(p.workouts.length, "workout")}`),
      e && e.sessionsDone > 0 && h("p", { class: "program-progress" }, `${Math.min(e.sessionsDone, p.sessions)} of ${p.sessions} done`));
  });
  root.append(h("h1", null, "Programs"), h("div", { class: "stack" }, cards));
}
