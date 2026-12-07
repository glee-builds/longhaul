import { h } from "../ui.js";
import { weekSummary } from "../engine/schedule.js";
import { plural } from "./programs.js";

const ago = (d) => (d === 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`);

// summary is the result of weekSummary(); returns one plain line.
export function weekLine({ sessions, sets, daysSinceLast }) {
  if (daysSinceLast == null) return "Your first workout is a great place to start. Take it easy and enjoy it.";
  const parts = [sessions ? `${plural(sessions, "session")} this week` : "No sessions yet this week"];
  if (sets) parts.push(plural(sets, "set"));
  parts.push(`last workout ${ago(daysSinceLast)}`);
  return parts.join(" · ");
}

export async function render(root, ctx) {
  const { store, data, state } = ctx;
  const draft = state.loadDraft();
  const active = await state.getActive(store, data);
  const sessions = await store.all("sessions");
  const week = h("p", { class: "muted week-line" }, weekLine(weekSummary(sessions, ctx.now())));

  const out = [h("h1", null, "Today")];
  if (draft) {
    out.push(h("section", { class: "card stack resume-card" },
      h("h2", null, "Workout in progress"),
      h("p", null, "You have a workout waiting. Pick up right where you stopped."),
      h("a", { class: "btn btn-primary btn-block", href: "#/play" }, "Resume workout")));
  }

  if (!active) {
    out.push(h("section", { class: "card stack" },
      h("h2", null, "Pick a program"),
      h("p", null, "Choose a program and Longhaul will plan each workout for you, one session at a time."),
      h("a", { class: `btn btn-block ${draft ? "" : "btn-primary"}`, href: "#/programs" }, "Browse programs")));
  } else if (active.enrollment.sessionsDone >= active.program.sessions) {
    out.push(h("section", { class: "card stack" },
      h("h2", null, "Program complete"),
      h("p", null, `You finished all ${active.program.sessions} sessions of ${active.program.name}. Well done.`),
      h("a", { class: "btn btn-primary btn-block", href: "#/programs" }, "Pick the next program"),
      h("a", { class: "btn btn-block", href: "#/preview" }, "Keep going with this one")));
  } else {
    const plan = await state.planWorkout(store, data, ctx.now());
    out.push(h("section", { class: "card stack" },
      h("p", { class: "muted today-program" }, active.program.name),
      h("h2", { class: "today-session" }, `Session ${plan.sessionNumber} of ${active.program.sessions}`),
      h("p", { class: "today-workout" }, `${plan.workout.name} · about ${plural(plan.minutes, "minute")}`),
      h("a", { class: `btn btn-block ${draft ? "" : "btn-primary"}`, href: "#/preview" }, "Start")));
  }
  out.push(week);
  root.append(...out);
}
