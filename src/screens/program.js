import { h, toast, picture, banner, bar, badge, icon } from "../ui.js";
import { programStatus, workoutCounts } from "../engine/programs.js";
import { repsText, timedText, plural, levelTag, statusLine, patternWords } from "./programs.js";

const fmtDay = (d) => new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric" });

// In-page confirm dialog (not window.confirm). Resolves true or false.
export function confirmDialog({ title, body, yes }) {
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

function workoutCard(workout, data, { count, last }, isNext) {
  const lifts = workout.blocks.filter((b) => b.type !== "warmup" && b.type !== "cooldown");
  const rows = lifts.flatMap((b) => b.items.map((it) => {
    const ex = data.exercisesById[it.exerciseId];
    const what = it.seconds != null ? `${it.seconds} seconds` : repsText(it.reps);
    return h("li", { class: "item" },
      picture(ex, { size: "sm" }),
      h("div", { class: "item-body" },
        h("span", { class: "item-title" }, ex?.name ?? it.exerciseId),
        h("span", { class: "item-sub" }, timedText(b) ? `${what}, ${timedText(b)}` : `${plural(b.rounds ?? 1, "round")} of ${what}`)));
  }));
  return h("section", { class: `card workout${isNext ? " is-next" : ""}`, "aria-label": workout.name },
    h("div", { class: "workout-top" },
      h("h3", null, workout.name),
      isNext && h("span", { class: "badge badge-current" }, icon("play", "icon badge-icon"), "Next")),
    h("p", { class: "muted small workout-done num" }, count ? `Done ${plural(count, "time")} · last ${fmtDay(last)}` : "Not done yet"),
    h("ul", { class: "rows" }, rows),
    lifts.length < workout.blocks.length && h("p", { class: "muted small extras" }, "Warm-up and cool-down included"));
}

export async function render(root, ctx) {
  const { data, state, store } = ctx;
  const program = data.programsById[ctx.params.id];
  if (!program) {
    root.append(h("h1", null, "Program not found"),
      h("div", { class: "card stack" }, h("p", null, "We could not find that program. It may have been removed."),
        h("a", { class: "btn btn-primary", href: "#/programs" }, "See all programs")));
    return;
  }
  const enrollment = await store.get("enrollments", program.id);
  const status = programStatus(program, enrollment);
  const current = await state.getActive(store, data);
  const other = current && current.program.id !== program.id ? current.program : null;
  const counts = workoutCounts(program, await store.all("sessions"));
  const nextIdx = enrollment && status.state !== "completed" ? enrollment.nextWorkoutIndex % program.workouts.length : -1;
  const session = status.done + 1;

  const run = async (fn, msg) => {
    try { await fn(); if (msg) toast(msg); ctx.go("#/today"); } catch (e) { console.error(e); toast("Something went wrong. Nothing was changed."); }
  };
  const kept = other ? ` Your place in ${other.name} is kept.` : "";
  const join = () => run(() => state.join(store, data, program.id, ctx.now()), `Now on ${program.name}, session ${session}.${kept}`);
  const again = () => run(() => state.restart(store, program.id, ctx.now()), `${program.name} starts again at session 1.${kept}`);
  const restart = async () => {
    const yes = await confirmDialog({
      title: "Restart from session 1?",
      body: `You are at session ${session} of ${program.sessions}. Restarting goes back to session 1 of ${program.name}. No workout history is deleted; past workouts stay in Progress.`,
      yes: "Restart from session 1",
    });
    if (yes) again();
  };

  // One primary action; restarting a program with progress is a separate, quieter step with a confirm.
  let primary;
  if (status.state === "completed") primary = h("button", { type: "button", class: "btn btn-primary btn-block", onclick: again }, "Do it again");
  else if (status.active) primary = h("a", { class: "btn btn-primary btn-block", href: "#/preview" }, icon("play"), `Go to session ${session}`);
  else if (status.done > 0) primary = h("button", { type: "button", class: "btn btn-primary btn-block", onclick: join }, `Resume at session ${session} of ${program.sessions}`);
  else primary = h("button", { type: "button", class: "btn btn-primary btn-block", onclick: join }, "Start this program");
  const canRestart = status.done > 0 && status.state !== "completed";

  root.append(
    h("a", { class: "back", href: "#/programs" }, icon("back"), "Programs"),
    h("section", { class: "card lead program-head", "aria-labelledby": "program-h" },
      banner([data.exercisesById[data.programPics[program.id]]]),
      h("div", { class: "lead-body stack" },
        h("div", { class: "stack-s" },
          h("h1", { id: "program-h" }, program.name),
          h("p", { class: "program-meta" }, badge(status.state), levelTag(program.level), h("span", { class: "num" }, plural(program.sessions, "session")))),
        h("p", { class: "program-summary-lg" }, program.summary),
        // Not started: the meta line above already says how many sessions, so no status line here.
        status.state !== "not-started" && h("p", { class: "program-status-line num" }, h("strong", null, statusLine(status)),
          status.state !== "completed" && status.completions > 0 ? h("span", { class: "muted" }, ` · completed ${plural(status.completions, "time")} before`) : null),
        status.state !== "not-started" && bar(status.done, status.total, `${status.done} of ${status.total} sessions done`),
        // A completed program's status line already has the date.
        status.lastCompletedAt && status.state !== "completed" && h("p", { class: "muted small" }, `Last completed ${new Date(status.lastCompletedAt).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}`),
        other && !status.active && h("p", { class: "muted small" }, `You are on ${other.name} now. Switching keeps your place there.`),
        primary,
        canRestart && h("button", { type: "button", class: "btn btn-quiet btn-block", onclick: restart }, "Restart from session 1"))),
    h("h2", null, "Workouts"),
    h("p", { class: "muted" }, `${plural(program.workouts.length, "workout")} in rotation. ${patternWords(program.pattern)}.`),
    h("div", { class: "cols program-workouts" }, program.workouts.map((w, i) => workoutCard(w, data, counts[w.id], i === nextIdx))));
  return () => document.querySelectorAll("[data-dialog]").forEach((d) => d.cancel());
}
