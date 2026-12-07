import { h, toast } from "../ui.js";
import { repsText, timedText, plural } from "./programs.js";

// In-page confirm dialog (not window.confirm). Resolves true or false.
function confirmDialog({ title, body, yes }) {
  const opener = document.activeElement;
  return new Promise((resolve) => {
    const done = (v) => { document.removeEventListener("keydown", onKey, true); backdrop.remove(); opener?.focus?.(); resolve(v); };
    const cancel = h("button", { type: "button", class: "btn", onclick: () => done(false) }, "Cancel");
    const ok = h("button", { type: "button", class: "btn btn-primary", onclick: () => done(true) }, yes);
    const backdrop = h("div", { class: "dialog-backdrop", "data-dialog": "" },
      h("div", { class: "dialog stack", role: "dialog", "aria-modal": "true", "aria-labelledby": "dlg-title" },
        h("h2", { id: "dlg-title" }, title), h("p", null, body), ok, cancel));
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); done(false); }
      if (e.key === "Tab") { e.preventDefault(); (document.activeElement === ok ? cancel : ok).focus(); } // keep focus inside
    }
    document.addEventListener("keydown", onKey, true);
    backdrop.cancel = () => done(false);
    document.body.append(backdrop);
    cancel.focus();
  });
}

function workoutCard(workout, data) {
  const lifts = workout.blocks.filter((b) => b.type !== "warmup" && b.type !== "cooldown");
  const rows = lifts.flatMap((b) => b.items.map((it) => {
    const what = it.seconds != null ? `${it.seconds} seconds` : repsText(it.reps);
    return h("li", null, h("span", null, data.exercisesById[it.exerciseId]?.name ?? it.exerciseId),
      h("span", null, timedText(b) ? `${what}, ${timedText(b)}` : `${plural(b.rounds ?? 1, "round")} of ${what}`));
  }));
  return h("section", { class: "card workout" }, h("h3", null, workout.name), h("ul", null, rows),
    lifts.length < workout.blocks.length && h("p", { class: "muted extras" }, "Warm-up and cool-down included"));
}

export async function render(root, ctx) {
  const program = ctx.data.programsById[ctx.params.id];
  if (!program) {
    root.append(h("h1", null, "Program not found"),
      h("div", { class: "card stack" }, h("p", null, "We could not find that program. It may have been removed."),
        h("a", { class: "btn btn-primary", href: "#/programs" }, "See all programs")));
    return;
  }
  const enrollment = await ctx.store.get("enrollments", program.id);
  const active = !!enrollment?.active;
  const done = enrollment?.sessionsDone ?? 0;

  const run = async (fn) => {
    try { await fn(); ctx.go("#/today"); } catch (e) { console.error(e); toast("Something went wrong. Nothing was changed."); }
  };
  const act = async () => {
    const now = ctx.now();
    if (!enrollment) return run(() => ctx.state.join(ctx.store, ctx.data, program.id, now));
    if (!active) {
      const yes = await confirmDialog({
        title: `Switch to ${program.name}?`,
        body: `Your current program is paused, not erased. ${program.name} picks up where you left off, at session ${done + 1}. No workout history is deleted.`,
        yes: "Switch to this program",
      });
      return yes && run(() => ctx.state.join(ctx.store, ctx.data, program.id, now));
    }
    const yes = await confirmDialog({
      title: "Restart from session 1?",
      body: `You will go back to session 1 of ${program.name}. No workout history is deleted; past workouts stay in your Progress list.`,
      yes: "Restart from session 1",
    });
    return yes && run(() => ctx.state.restart(ctx.store, program.id, now));
  };

  root.append(h("div", null,
    h("h1", null, program.name),
    h("p", null, program.summary),
    done > 0 && h("p", { class: "muted" }, `${Math.min(done, program.sessions)} of ${program.sessions} done`),
    h("div", { class: "stack" },
      h("button", { type: "button", class: `btn btn-block ${active ? "" : "btn-primary"}`, onclick: act },
        !enrollment ? "Start this program" : active ? "Restart from session 1" : "Switch to this program"),
      enrollment && !active && h("p", { class: "muted" }, "Switching resumes where you left off in this program."),
      h("h2", null, `${plural(program.sessions, "session")}, ${plural(program.workouts.length, "workout")}`),
      program.workouts.map((w) => workoutCard(w, ctx.data)))));
  return () => document.querySelectorAll("[data-dialog]").forEach((d) => d.cancel());
}
