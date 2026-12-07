import { countSets } from "../engine/schedule.js";
import { h } from "../ui.js";

const when = (s) => s.date ?? s.startedAt ?? s.updatedAt;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// "14 workouts · 310 sets"
export function totalLine(sessions) {
  const sets = sessions.reduce((sum, s) => sum + countSets(s), 0);
  return `${plural(sessions.length, "workout", "workouts")} · ${plural(sets, "set", "sets")}`;
}

// Whole minutes between start and finish, or null when the times are missing or odd.
export function minutesTaken(s) {
  const ms = Date.parse(s.date) - Date.parse(s.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? Math.max(1, Math.round(ms / 60000)) : null;
}

export function newestFirst(sessions) {
  return [...sessions].sort((a, b) => (Date.parse(when(b)) || 0) - (Date.parse(when(a)) || 0));
}

export async function render(root, ctx) {
  const sessions = newestFirst(await ctx.store.all("sessions"));
  root.append(h("h1", null, "Progress"));
  if (!sessions.length) {
    root.append(h("div", { class: "card stack" },
      h("p", null, "No workouts yet. Your finished sessions will show up here."),
      h("a", { class: "btn btn-primary", href: "#/today" }, "Go to Today")));
    return;
  }
  root.append(h("p", { class: "muted progress-total" }, totalLine(sessions)));
  root.append(h("div", { class: "stack" }, sessions.map((s) => {
    const program = ctx.data.programsById[s.programId];
    const workout = program?.workouts.find((w) => w.id === s.workoutId);
    const d = new Date(when(s));
    const day = Number.isNaN(+d) ? "" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    const mins = minutesTaken(s);
    const facts = [day, plural(countSets(s), "set", "sets"), mins ? `${mins} min` : ""].filter(Boolean).join(" · ");
    return h("a", { class: "card tap", href: `#/summary/${encodeURIComponent(s.id)}` },
      h("h3", null, workout?.name ?? "Workout"),
      program ? h("p", { class: "muted progress-program" }, program.name) : null,
      h("p", { class: "muted progress-facts" }, facts));
  })));
}
