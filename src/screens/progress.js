import { h } from "../ui.js";

const when = (s) => s.date ?? s.startedAt ?? s.updatedAt;

export async function render(root, ctx) {
  const sessions = (await ctx.store.all("sessions")).sort((a, b) => Date.parse(when(b)) - Date.parse(when(a)));
  root.append(h("h1", null, "Progress"));
  if (!sessions.length) {
    root.append(h("div", { class: "card stack" },
      h("p", null, "No workouts yet. Your finished sessions will show up here."),
      h("a", { class: "btn btn-primary", href: "#/today" }, "Go to Today")));
    return;
  }
  root.append(h("div", { class: "stack" }, sessions.map((s) => {
    const d = new Date(when(s));
    const n = s.sets?.length ?? 0;
    const day = Number.isNaN(+d) ? "" : `${d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · `;
    return h("a", { class: "card tap", href: `#/summary/${encodeURIComponent(s.id)}` },
      h("h3", null, s.workoutName ?? s.workoutId ?? "Workout"),
      h("p", { class: "muted" }, `${day}${n} ${n === 1 ? "set" : "sets"}`));
  })));
}
