// One finished workout: look at every set, fix reps or weight, remove a set, or delete the workout.
import { stepUp, stepDown } from "../engine/loads.js";
import { h, fmtWeight, picture, toast, icon } from "../ui.js";
import { confirmDialog } from "./program.js";

const MAX_REPS = 99;

export async function render(root, ctx) {
  const saved = ctx.params.id ? await ctx.store.get("sessions", ctx.params.id) : null;
  if (!saved) {
    root.append(h("h1", null, "Workout not found"),
      h("div", { class: "card stack" }, h("p", null, "This workout isn't on this device. It may have been deleted."),
        h("a", { class: "btn btn-primary btn-block", href: "#/progress" }, "Back to Progress")));
    return;
  }
  const { exercisesById, programsById } = ctx.data;
  const program = programsById[saved.programId];
  const workout = program?.workouts.find((w) => w.id === saved.workoutId);
  const { equipment } = await ctx.state.getSettings(ctx.store);
  const date = new Date(saved.date).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });

  let work = (saved.sets ?? []).map((s) => ({ ...s }));
  const original = JSON.stringify(work);
  const nameOf = (id) => exercisesById[id]?.name ?? id;

  const status = h("p", { class: "muted small", role: "status" });
  const list = h("div", { class: "stack" });
  const saveBtn = h("button", { type: "button", class: "btn btn-primary btn-block", onclick: save }, "Save changes");
  const refresh = () => { saveBtn.disabled = JSON.stringify(work) === original; };

  function stepper(label, valueText, onMinus, onPlus, minusLabel, plusLabel) {
    const value = h("span", { class: "sess-num num", "aria-live": "polite" });
    const paint = (t) => { value.textContent = t; };
    paint(valueText);
    const btn = (aria, sign, fn) => h("button", { type: "button", class: "btn sess-step", "aria-label": aria, onclick: () => { const t = fn(); if (t != null) { paint(t); refresh(); } } }, sign);
    return h("div", { class: "sess-stepper", role: "group", "aria-label": label },
      btn(minusLabel, "−", onMinus), value, btn(plusLabel, "+", onPlus));
  }

  function setRow(set, n, name, only) {
    const each = exercisesById[set.exerciseId]?.loadType === "pair" ? " each hand" : "";
    const ctrls = [];
    if (set.reps != null) {
      const text = () => `${set.reps} reps`;
      ctrls.push(stepper(`${name}, set ${n}, reps`, text(),
        () => { set.reps = Math.max(1, set.reps - 1); return text(); },
        () => { set.reps = Math.min(MAX_REPS, set.reps + 1); return text(); },
        "One less rep", "One more rep"));
    } else ctrls.push(h("p", { class: "muted sess-hold" }, "Hold, done"));
    if (set.weight != null) {
      const text = () => `${fmtWeight(set.weight)} lb${each}`;
      ctrls.push(stepper(`${name}, set ${n}, weight`, text(),
        () => { set.weight = stepDown(set.weight, equipment); return text(); },
        () => { set.weight = stepUp(set.weight, equipment); return text(); },
        "Lighter", "Heavier"));
    }
    return h("li", { class: "sess-set" },
      h("div", { class: "row spread" },
        h("span", { class: "sess-setnum" }, `Set ${n}`),
        h("button", {
          type: "button", class: "btn btn-quiet sess-remove", disabled: only,
          "aria-label": `Remove set ${n} of ${name}`,
          onclick: () => { work = work.filter((s) => s !== set); status.textContent = `Set ${n} of ${name} removed.`; draw(); refresh(); focusAfterRemove(set.exerciseId); },
        }, "Remove")),
      h("div", { class: "sess-ctrls" }, ctrls));
  }

  function draw() {
    const groups = new Map();
    for (const s of work) {
      if (!groups.has(s.exerciseId)) groups.set(s.exerciseId, []);
      groups.get(s.exerciseId).push(s);
    }
    list.replaceChildren(...[...groups].map(([id, sets]) => h("section", { class: "card stack-s", "aria-labelledby": `ex-${id}` },
      h("div", { class: "item sess-head" },
        picture(exercisesById[id], { size: "sm" }),
        h("h2", { id: `ex-${id}`, class: "sess-exname", tabindex: "-1" }, nameOf(id))),
      h("ul", { class: "rows" }, sets.map((s, i) => setRow(s, i + 1, nameOf(id), work.length === 1))))));
  }
  function focusAfterRemove(exerciseId) {
    (document.getElementById(`ex-${exerciseId}`) ?? document.getElementById("sess-title"))?.focus();
  }

  async function save() {
    saveBtn.disabled = true;
    try {
      await ctx.state.editSession(ctx.store, ctx.data, saved.id, work, ctx.now());
      toast("Changes saved.");
      ctx.go("#/progress");
    } catch (e) { console.error(e); toast("Something went wrong. Nothing was changed."); refresh(); }
  }

  async function remove() {
    const yes = await confirmDialog({
      title: "Delete this workout?",
      body: "This removes the workout and all its sets from your history, records and weight suggestions. It cannot be undone. Your place in the program does not move back.",
      yes: "Delete workout",
    });
    if (!yes) return;
    try {
      await ctx.state.deleteSession(ctx.store, ctx.data, saved.id, ctx.now());
      toast("Workout deleted.");
      ctx.go("#/progress");
    } catch (e) { console.error(e); toast("Something went wrong. Nothing was changed."); }
  }

  draw();
  refresh();
  root.append(h("div", null,
    h("a", { class: "back", href: "#/progress" }, icon("back"), "Back"),
    h("p", { class: "kicker" }, date),
    h("h1", { id: "sess-title", tabindex: "-1" }, workout?.name ?? "Workout"),
    program && h("p", { class: "muted" }, program.name),
    h("p", { class: "muted small" }, "Fix a mistake in the record. Weights step through the loads your dumbbells can make."),
    status, list,
    h("div", { class: "stack sess-actions" },
      saveBtn,
      h("a", { class: "btn btn-block", href: "#/progress" }, "Cancel"),
      h("button", { type: "button", class: "btn btn-quiet btn-block sess-delete", onclick: remove }, "Delete this workout"))));
  return () => document.querySelectorAll("[data-dialog]").forEach((d) => d.cancel());
}
