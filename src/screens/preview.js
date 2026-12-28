import { h, clear, fmtWeight, picture, icon } from "../ui.js";
import { makeableLoads, stepUp, stepDown, platesFor } from "../engine/loads.js";
import { suggestion, liftsTitle, isSuperset } from "../engine/log.js";
import { repsText, timedText, plural } from "./programs.js";

const HEADINGS = { warmup: "Warm-up", cooldown: "Cool-down" };
const isWeighted = (ex) => ex?.loadType === "pair" || ex?.loadType === "single";

// "3 sets of 8 to 12 reps, each side", "45 s", "12 reps"
export function setsText(block, item, ex) {
  const rounds = block.rounds ?? 1;
  const unit = item.seconds != null ? `${item.seconds} s` : `${repsText(item.reps)} reps`;
  const text = timedText(block) ? `${unit}, ${timedText(block)}` : rounds > 1 ? `${plural(rounds, "set")} of ${unit}` : unit;
  return ex?.sides === 2 ? `${text}, each side` : text;
}

// Weight in plain words; null when the exercise has no weight line.
export function weightText(ex, weight) {
  if (ex?.loadType === "bodyweight") return "bodyweight";
  if (!isWeighted(ex)) return null;
  if (weight == null) return "Choose a weight";
  return `${fmtWeight(weight)} lb${ex.loadType === "pair" ? " each hand" : ""}`;
}

export async function render(root, ctx) {
  const { state, data, store } = ctx;
  if (state.loadDraft()) {
    root.append(h("h1", null, "Workout in progress"),
      h("div", { class: "card stack" },
        h("p", null, "You already have a workout going. Finish it before starting another."),
        h("a", { class: "btn btn-primary btn-block", href: "#/log" }, icon("play"), "Resume workout")));
    return;
  }
  const sessions = await store.all("sessions");
  const programId = ctx.params?.id ?? null;
  const plan = await state.planWorkout(store, data, ctx.now(), programId);
  if (!plan) { ctx.go(programId && data.programsById[programId] ? `#/program/${encodeURIComponent(programId)}` : "#/programs"); return; }
  const { equipment } = await state.getSettings(store);
  const loads = makeableLoads(equipment);
  const chosen = {}; // exerciseId -> weight chosen or changed here
  const open = new Set(); // exercises whose stepper is showing
  const weightOf = (id) => (id in chosen ? chosen[id] : plan.weights[id]?.weight ?? null);
  const items = plan.workout.blocks.flatMap((b) => b.items);
  const needsChoice = () => items.some((it) => isWeighted(data.exercisesById[it.exerciseId]) && weightOf(it.exerciseId) == null);
  const eased = items.some((it) => plan.weights[it.exerciseId]?.eased);

  const stepper = (id, ex) => {
    const w = weightOf(id);
    const set = (v) => { chosen[id] = v; draw(); document.getElementById(`step-${id}`)?.querySelector("[data-focus]")?.focus(); };
    return h("div", { class: "stepper", id: `step-${id}`, role: "group", "aria-label": `Weight for ${ex.name}` },
      h("button", { type: "button", class: "btn", "aria-label": "Lighter", onclick: () => set(w == null ? loads[0] : stepDown(w, equipment)), disabled: w != null && w <= loads[0] }, "−"),
      h("span", { class: "stepper-value", "data-focus": "", tabindex: "-1" }, w == null ? "Not chosen" : weightText(ex, w)),
      h("button", { type: "button", class: "btn", "aria-label": "Heavier", onclick: () => set(w == null ? loads[0] : stepUp(w, equipment)), disabled: w != null && w >= loads[loads.length - 1] }, "+"));
  };

  const row = (block, item) => {
    const ex = data.exercisesById[item.exerciseId];
    const id = item.exerciseId;
    const w = weightOf(id);
    const text = weightText(ex, w);
    const weighted = isWeighted(ex);
    const sug = weighted && w != null && w === plan.weights[id]?.weight
      ? suggestion({ weighted: true, reps: item.reps ?? null, loadFactor: item.loadFactor ?? null }, plan.weights[id], state.lastChange(sessions, id, plan.program.id), state.lastSets(sessions, id, plan.program.id))
      : null;
    return h("li", { class: "ex" },
      h("div", { class: "item" },
        picture(ex, { size: "sm" }),
        h("div", { class: "item-body" },
          ex ? h("a", { class: "item-title ex-link", href: `#/exercise/${encodeURIComponent(id)}` }, ex.name) : h("span", { class: "item-title" }, id),
          h("span", { class: "item-sub" }, setsText(block, item, ex)),
          text && h("span", { class: weighted ? `ex-weight${w == null ? " need" : ""}` : "item-sub" }, w == null && weighted ? "Needs a starting weight" : text),
          sug && h("span", { class: "item-sub" }, sug.reason)),
        weighted && w != null && h("button", { type: "button", class: "btn btn-quiet ex-change", "aria-expanded": String(open.has(id)), onclick: () => { open.has(id) ? open.delete(id) : open.add(id); draw(); } }, "Change")),
      weighted && (w == null || open.has(id)) && stepper(id, ex));
  };

  function draw() {
    const y = window.scrollY;
    clear(root);
    root.append(h("div", null,
      h("a", { class: "back", href: "#/today" }, icon("back"), "Today"),
      h("p", { class: "kicker" }, `${plan.program.name} · session ${plan.sessionNumber} of ${plan.program.sessions}`),
      h("h1", null, plan.workout.name),
      h("p", { class: "muted preview-mins" }, icon("clock"), `About ${plural(plan.minutes, "minute")}`),
      eased && h("div", { class: "card stack-s eased" }, h("p", { class: "kicker" }, "Lighter today"), h("p", null, "It has been a while, so weights start a little lighter.")),
      plan.workout.blocks.map((b) => h("section", { class: "block" },
        h("h2", null, HEADINGS[b.type] ?? (isSuperset(b) ? "Superset" : liftsTitle(b.items, data.exercisesById))),
        b.type === "pair" && b.items.length > 1 && h("p", { class: "muted small preview-order" },
          isSuperset(b) ? `One set of each, back to back, then rest about ${b.restSec} s.` : "Do these in any order: alternate them or finish one first."),
        h("ul", { class: "card rows ex-list" }, b.items.map((it) => row(b, it))))),
      h("div", { class: "preview-go" },
        needsChoice() && h("p", { class: "muted small" }, "Choose a starting weight for each lift marked above to begin."),
        h("button", { type: "button", class: "btn btn-primary btn-block start", disabled: needsChoice(), onclick: start }, icon("play"), "Start workout"))));
    window.scrollTo(0, y);
  }

  function start() {
    const weights = {};
    for (const [id, w] of Object.entries(plan.weights)) {
      const weight = weightOf(id);
      weights[id] = weight === w.weight ? w : { ...w, weight, plates: weight == null ? null : platesFor(weight, equipment) };
    }
    state.startDraft({ ...plan, weights }, ctx.now());
    ctx.go("#/log");
  }

  draw();
}
