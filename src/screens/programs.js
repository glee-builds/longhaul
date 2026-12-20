import { h, banner, bar, badge } from "../ui.js";
import { groupPrograms } from "../engine/programs.js";

const PATTERNS = {
  "full-body": "Whole body every session",
  "push-pull": "Alternates push days and pull days",
  "rotating-emphasis": "Whole body, with a rotating focus",
  "heavy-light": "Heavy day, then a lighter day",
  "mobility": "Stretching and mobility every session",
  "mixed": "A mix of strength, conditioning and mobility",
  "accessory": "A short add-on for one body area",
};
const LEVELS = ["Easier", "Moderate", "Demanding"];

export const patternWords = (pattern) => PATTERNS[pattern] ?? "A mix of workouts";
export const levelLabel = (level) => LEVELS[Math.min(Math.max(level, 1), 3) - 1];
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// [8, 12] -> "8 to 12", [8, 8] -> "8"
// Timed blocks: "rounds" is minutes, not sets.
export const timedText = (block) => ({ emom: `one set a minute, ${block.rounds} min`, rounds: `as many rounds as you can, ${block.rounds} min` })[block.type] ?? null;
export const repsText = (reps) => (reps[0] === reps[1] ? String(reps[0]) : `${reps[0]} to ${reps[1]}`);

// Level as three dots (decorative) plus the word.
export const levelTag = (level) => {
  const dots = Math.min(Math.max(level, 1), 3);
  return h("span", { class: "level" }, h("span", { class: "level-dots", "aria-hidden": "true" }, "●".repeat(dots) + "○".repeat(3 - dots)), levelLabel(level));
};

// One line on where the lifter stands, written out (the bar repeats it visually).
export function statusLine(status) {
  if (status.state === "completed") {
    const when = status.lastCompletedAt ? new Date(status.lastCompletedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : null;
    return [status.completions > 1 ? `Completed ${plural(status.completions, "time")}` : "Completed", when && `last on ${when}`].filter(Boolean).join(", ");
  }
  if (status.done > 0) return `${status.done} of ${status.total} done`;
  return status.active ? "Starts at session 1" : plural(status.total, "session");
}

// The program card used on the list. status comes from programStatus().
export function programCard(program, status, data) {
  return h("a", { class: "card tap lead program-card", href: `#/program/${encodeURIComponent(program.id)}` },
    banner([data.exercisesById[data.programPics[program.id]]], { size: "sm", lazy: true }),
    h("div", { class: "lead-body program-card-body" },
      h("div", { class: "program-card-top" }, h("h3", { class: "program-name" }, program.name), badge(status.state)),
      h("p", { class: "program-summary" }, program.summary),
      h("p", { class: "program-meta" }, levelTag(program.level), h("span", null, plural(program.sessions, "session"))),
      (status.done > 0 || status.completions > 0) && h("div", { class: "program-progress" },
        h("span", { class: "num" }, statusLine(status)),
        status.state !== "completed" && bar(status.done, status.total, `${status.done} of ${status.total} sessions done`))));
}

export async function render(root, ctx) {
  const { data } = ctx;
  const g = groupPrograms(data.programs, await ctx.store.all("enrollments"));
  const started = g.current.length + g.inProgress.length + g.completed.length > 0;
  const group = (id, title, list) => list.length > 0 && h("section", { class: "program-group", "aria-labelledby": id },
    h("h2", { id }, title),
    h("div", { class: "program-grid" }, list.map(({ program, status }) => programCard(program, status, data))));
  root.append(h("h1", null, "Programs"), h("div", null,
    group("pg-current", "Your programs", g.current),
    group("pg-progress", "Paused", g.inProgress),
    group("pg-done", "Completed", g.completed),
    group("pg-all", started ? "More programs" : "All programs", g.other)));
}
