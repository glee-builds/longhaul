// After a workout: time taken, what was done, weight changes for next time, new bests.
import { countSets } from "../engine/schedule.js";
import { h, fmtWeight } from "../ui.js";

// "12, 12, 11 reps at 20 lb"; a weight change mid-exercise starts a new group: "12, 12 reps at 20 lb; 10 reps at 22.5 lb".
// Holds (no reps) read as "45 s" or "2 × 45 s" when seconds is known, else "done".
export function describeSets(sets, seconds = null) {
  if (sets.every((s) => s.reps == null)) {
    const one = seconds != null ? `${seconds} s` : "done";
    return sets.length > 1 ? `${sets.length} × ${one}` : one;
  }
  const groups = [];
  for (const s of sets) {
    const last = groups[groups.length - 1];
    if (last && last.weight === s.weight) last.reps.push(s.reps);
    else groups.push({ weight: s.weight, reps: [s.reps] });
  }
  return groups.map((g) => `${g.reps.join(", ")} reps${g.weight != null ? ` at ${fmtWeight(g.weight)} lb` : ""}`).join("; ");
}

export function describeChange(c, name) {
  return c.change === "up" ? `${name}: go up to ${fmtWeight(c.to)} lb` : `${name}: go down to ${fmtWeight(c.to)} lb`;
}

export async function render(root, ctx) {
  const session = ctx.params.id ? await ctx.store.get("sessions", ctx.params.id) : null;
  const done = h("a", { class: "btn btn-primary btn-block", href: "#/today" }, "Done");
  if (!session) {
    root.append(h("h1", null, "Workout not found"),
      h("div", { class: "card stack" }, h("p", null, "This workout summary isn't on this device."), done));
    return;
  }
  const { exercisesById, programsById } = ctx.data;
  const workout = programsById[session.programId]?.workouts.find((w) => w.id === session.workoutId);
  const nameOf = (id) => exercisesById[id]?.name ?? id;
  const secondsOf = (id) => workout?.blocks.flatMap((b) => b.items).find((it) => it.exerciseId === id)?.seconds ?? null;
  const minutes = Math.max(1, Math.round((new Date(session.date) - new Date(session.startedAt)) / 60000));
  const date = new Date(session.date).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  const byExercise = new Map();
  for (const s of session.sets ?? []) {
    if (!byExercise.has(s.exerciseId)) byExercise.set(s.exerciseId, []);
    byExercise.get(s.exerciseId).push(s);
  }
  const moves = (session.changes ?? []).filter((c) => c.change === "up" || c.change === "down");
  const bests = session.bests ?? [];
  const count = countSets(session);

  root.append(
    h("p", { class: "muted summary-date" }, date),
    h("h1", null, workout?.name ?? "Workout"),
    h("div", { class: "summary-stats" },
      h("div", { class: "card" }, h("span", { class: "big-number" }, String(minutes)), h("span", { class: "muted" }, minutes === 1 ? "minute" : "minutes")),
      h("div", { class: "card" }, h("span", { class: "big-number" }, String(count)), h("span", { class: "muted" }, count === 1 ? "set done" : "sets done"))),
    h("h2", null, "What you did"),
    byExercise.size
      ? h("ul", { class: "card summary-list" }, [...byExercise].map(([id, sets]) =>
        h("li", null, h("strong", null, exercisesById[id] ? h("a", { href: `#/exercise/${encodeURIComponent(id)}` }, nameOf(id)) : nameOf(id)),h("span", { class: "muted" }, describeSets(sets, secondsOf(id))))))
      : h("p", { class: "muted" }, "No sets were logged."),
    h("h2", null, "Next time"),
    moves.length
      ? h("ul", { class: "card summary-list" }, moves.map((c) => h("li", null, describeChange(c, nameOf(c.exerciseId)))))
      : h("p", { class: "muted" }, "Same weights next time. Keep building reps."),
    bests.length ? h("h2", null, "New bests") : null,
    bests.length
      ? h("ul", { class: "card summary-list" }, bests.map((b) => h("li", null, `${nameOf(b.exerciseId)}: ${fmtWeight(b.weight)} lb for ${b.reps} reps`)))
      : null,
    h("div", { class: "summary-done" }, done),
  );
}
