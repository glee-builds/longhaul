// After a workout: time taken, what was done, weight changes for next time, new bests.
import { countSets } from "../engine/schedule.js";
import { h, fmtWeight, picture, icon, toast, chip } from "../ui.js";
import { programStatus } from "../engine/programs.js";
import { plural } from "./programs.js";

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

const FEW = 3; // fewer lifting sets than this: say so plainly instead of a "Next time" line

export function describeChange(c, name) {
  return c.change === "up" ? `${name}: go up to ${fmtWeight(c.to)} lb` : `${name}: go down to ${fmtWeight(c.to)} lb`;
}

export async function render(root, ctx) {
  const session = ctx.params.id ? await ctx.store.get("sessions", ctx.params.id) : null;
  if (!session) {
    root.append(h("h1", null, "Workout not found"),
      h("div", { class: "card stack" }, h("p", null, "This workout summary isn't on this device."),
        h("a", { class: "btn btn-primary btn-block", href: "#/today" }, "Done")));
    return;
  }
  const { exercisesById, programsById } = ctx.data;
  const program = programsById[session.programId];
  const workout = program?.workouts.find((w) => w.id === session.workoutId);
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
  const row = (id, sub, aside = null) => h("li", null, h(exercisesById[id] ? "a" : "div", { class: "item", href: exercisesById[id] ? `#/exercise/${encodeURIComponent(id)}` : null },
    picture(exercisesById[id], { size: "sm" }),
    h("span", { class: "item-body" }, h("span", { class: "item-title" }, nameOf(id)), h("span", { class: "item-sub" }, sub)),
    aside));

  // This session finished the program: celebrate, then offer the two ways on. Today never dead-ends either.
  let complete = null;
  if (session.programComplete && program) {
    const status = programStatus(program, await ctx.store.get("enrollments", program.id));
    const again = async () => {
      try { await ctx.state.restart(ctx.store, program.id, ctx.now()); toast(`${program.name} starts again at session 1.`); ctx.go("#/today"); } catch (e) { console.error(e); toast("Something went wrong. Nothing was changed."); }
    };
    complete = h("section", { class: "card hero summary-complete stack", "aria-labelledby": "complete-h" },
      h("div", { class: "summary-sun", "aria-hidden": "true" }),
      h("h2", { id: "complete-h" }, "Program complete"),
      h("p", null, `All ${program.sessions} sessions done.${status.completions > 1 ? ` That makes ${plural(status.completions, "time")}.` : ""}`),
      status.state === "completed"
        ? [h("button", { type: "button", class: "btn btn-primary btn-block", onclick: again }, "Do it again"),
          h("a", { class: "btn btn-block", href: "#/programs" }, "Pick another program")]
        : h("a", { class: "btn btn-block", href: "#/programs" }, "See programs"));
  }

  root.append(h("div", null, // h() drops null parts; root.append() would print them
    h("p", { class: "kicker" }, date),
    h("h1", null, workout?.name ?? "Workout"),
    program && h("p", { class: "muted summary-program" }, program.name),
    complete,
    h("div", { class: "chips summary-stats" },
      chip(String(minutes), minutes === 1 ? "minute" : "minutes", "chip-big"),
      count ? chip(String(count), count === 1 ? "set done" : "sets done", "chip-big") : null),
    count ? null : h("p", { class: "summary-none" }, "No lifting sets logged this time."),
    bests.length ? h("h2", null, "New bests") : null,
    bests.length ? h("ul", { class: "card rows" }, bests.map((b) => row(b.exerciseId, `${fmtWeight(b.weight)} lb for ${b.reps} reps`, h("span", { class: "badge badge-completed" }, icon("check", "icon badge-icon"), "Best")))) : null,
    count >= FEW || moves.length ? h("h2", null, "Next time") : null,
    !count ? null : moves.length
      ? h("ul", { class: "card rows" }, moves.map((c) => row(c.exerciseId, describeChange(c, "").replace(/^: /, "").replace(/^go/, "Go"))))
      : count < FEW ? h("p", { class: "muted" }, `Only ${plural(count, "lifting set")} logged this time.`)
      : h("p", { class: "muted" }, "Same weights next time. Keep building reps."),
    byExercise.size ? h("h2", null, "What you did") : null,
    byExercise.size ? h("ul", { class: "card rows" }, [...byExercise].map(([id, sets]) => row(id, describeSets(sets, secondsOf(id))))) : null,
    h("div", { class: "summary-done" }, h("a", { class: `btn btn-block${complete ? "" : " btn-primary"}`, href: "#/today" }, "Done"))));
}
