import { h, clear, picture, badge } from "../ui.js";
import { groupPrograms, programKind, KINDS, KIND_LABELS } from "../engine/programs.js";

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

// One compact row on the list: small picture, name, one muted line (kind, sessions, level), and a badge when active or paused.
export function programRow(program, status, data) {
  const kind = programKind(program);
  return h("a", { class: "program-row", href: `#/program/${encodeURIComponent(program.id)}` },
    picture(data.exercisesById[data.programPics[program.id]], { size: "sm" }),
    h("div", { class: "program-row-body" },
      h("span", { class: "program-name" }, program.name),
      h("span", { class: "program-row-meta" }, `${KIND_LABELS[kind]} · ${plural(program.sessions, "session")} · ${levelLabel(program.level)}`)),
    (status.state === "current" || status.state === "in-progress") && badge(status.state));
}

let chosenKind = "all"; // the filter stays while the lifter opens a program and comes back

export async function render(root, ctx) {
  const { data } = ctx;
  const g = groupPrograms(data.programs, await ctx.store.all("enrollments"));
  const started = g.current.length + g.inProgress.length + g.completed.length > 0;
  const groups = [["pg-current", "Your programs", g.current], ["pg-progress", "Paused", g.inProgress], ["pg-done", "Completed", g.completed], ["pg-all", started ? "More programs" : "All programs", g.other]];
  const list = h("div", null);
  const chips = h("div", { class: "filter-chips", role: "group", "aria-label": "Filter programs" });
  const drawList = () => {
    clear(list);
    let shown = 0;
    for (const [id, title, items] of groups) {
      const keep = items.filter(({ program }) => chosenKind === "all" || programKind(program) === chosenKind);
      if (!keep.length) continue;
      shown += keep.length;
      list.append(h("section", { class: "program-group", "aria-labelledby": id },
        h("h2", { id }, title),
        h("div", { class: "card program-rows" }, keep.map(({ program, status }) => programRow(program, status, data)))));
    }
    if (!shown) list.append(h("p", { class: "muted program-none" }, "No programs of this kind."));
  };
  const drawChips = () => {
    clear(chips);
    for (const [key, label] of [["all", "All"], ...KINDS.map((k) => [k, KIND_LABELS[k]])]) {
      chips.append(h("button", { type: "button", class: "filter-chip", "aria-pressed": String(chosenKind === key),
        onclick: () => { chosenKind = key; drawChips(); drawList(); } }, label));
    }
  };
  drawChips(); drawList();
  root.append(h("h1", null, "Programs"), chips, list);
}
