import { h, clear, toast, picture, banner, chip, bar, icon } from "../ui.js";
import { weekSummary } from "../engine/schedule.js";
import { weekRings } from "../engine/stats.js";
import { groupPrograms, liftIds, programStatus } from "../engine/programs.js";
import { logPlan, adoptDraft, progress } from "../engine/log.js";
import { plural } from "./programs.js";
import { refreshApp } from "../update.js";

const ago = (d) => (d === 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`);

// summary is the result of weekSummary(); returns one plain line.
export function weekLine({ sessions, sets, daysSinceLast }) {
  if (daysSinceLast == null) return "Your first workout is a great place to start. Take it easy and enjoy it.";
  const parts = [sessions ? `${plural(sessions, "session")} this week` : "No sessions yet this week"];
  if (sets) parts.push(plural(sets, "set"));
  parts.push(`last workout ${ago(daysSinceLast)}`);
  return parts.join(" · ");
}

// The workout left mid-way: where it stands and what is on screen when it resumes.
function resumeCard(ctx, draft) {
  const { data } = ctx;
  const program = data.programsById[draft.programId];
  const workout = program?.workouts.find((w) => w.id === draft.workoutId);
  let where = null, ex = null;
  try {
    const sections = logPlan(workout, data.exercisesById);
    const { done, total } = progress(sections, adoptDraft(draft, sections));
    where = `${done} of ${total} sets logged`;
    const logged = adoptDraft(draft, sections).log ?? {};
    const entries = sections.flatMap((sec) => sec.entries);
    const next = entries.find((e) => e.slots.some((slot) => !logged[slot])) ?? entries[0];
    ex = data.exercisesById[next?.exerciseId];
  } catch { /* an old or removed workout: the log explains */ }
  return h("section", { class: "card lead today-resume", "aria-labelledby": "resume-h" },
    banner([ex]),
    h("div", { class: "lead-body stack" },
      h("div", { class: "stack-s" },
        h("p", { class: "kicker" }, "Workout in progress"),
        h("h2", { id: "resume-h", class: "today-title" }, workout?.name ?? "Workout"),
        where && h("p", { class: "muted num" }, where)),
      h("a", { class: "btn btn-primary btn-block", href: "#/log" }, icon("play"), "Resume workout")));
}

// One compact card for an active program after the first: small picture, same text, a normal button.
function compactCard(ctx, { program, plan, draft }) {
  const { data } = ctx;
  const id = `next-${program.id}`;
  const inProgress = draft && draft.programId === program.id && draft.workoutId === plan.workout.id;
  return h("section", { class: "card today-compact", "aria-labelledby": id },
    h("div", { class: "today-compact-top" },
      picture(data.exercisesById[data.programPics[program.id]], { size: "sm" }),
      h("div", { class: "today-compact-text stack-s" },
        h("p", { class: "kicker" }, program.name),
        h("h2", { id, class: "today-compact-title" }, inProgress ? `Session ${plan.sessionNumber} of ${program.sessions}, in progress` : plan.workout.name))),
    !inProgress && h("div", { class: "chips" },
      chip(`${plan.sessionNumber} of ${program.sessions}`, "session"),
      chip(`${plan.minutes} min`, "about")),
    inProgress
      ? bar(plan.sessionNumber - 1, program.sessions, `${plan.sessionNumber - 1} of ${program.sessions} sessions done`)
      : h("a", { class: "btn btn-block", href: `#/preview/${encodeURIComponent(program.id)}` }, !draft && icon("play"), "Start workout"));
}

export async function render(root, ctx) {
  const { store, data, state } = ctx;
  const draft = state.loadDraft();
  const actives = await state.getActives(store, data);
  const sessions = await store.all("sessions");
  const enrollments = await store.all("enrollments");
  const exOf = (id) => data.exercisesById[id];
  const rerender = async () => { clear(root); await render(root, ctx); };
  const run = async (fn, msg) => {
    try { await fn(); toast(msg); await rerender(); } catch (e) { console.error(e); toast("Something went wrong. Nothing was changed."); }
  };

  const main = [];
  if (draft) main.push(resumeCard(ctx, draft));

  const go = draft ? "btn btn-block" : "btn btn-primary btn-block"; // one coral button: Resume wins when a workout is going
  if (!actives.length) {
    main.push(h("section", { class: "card lead", "aria-labelledby": "pick-h" },
      banner(data.programs.slice(0, 6).map((p) => exOf(data.programPics[p.id]))),
      h("div", { class: "lead-body stack" },
        h("div", { class: "stack-s" },
          h("p", { class: "kicker" }, "Get started"),
          h("h2", { id: "pick-h", class: "today-title" }, "Pick a program"),
          h("p", { class: "muted" }, "Choose a program and Longhaul plans each workout for you, one session at a time.")),
        h("a", { class: go, href: "#/programs" }, "Browse programs"))));
  }
  for (const [i, { program, enrollment }] of actives.entries()) {
    const status = programStatus(program, enrollment);
    const lead = i === 0;
    if (status.state === "completed") {
      main.push(h("section", { class: "card lead", "aria-labelledby": `done-${i}` },
        banner([exOf(data.programPics[program.id])]),
        h("div", { class: "lead-body stack" },
          h("div", { class: "stack-s" },
            h("p", { class: "kicker" }, program.name),
            h("h2", { id: `done-${i}`, class: "today-title" }, "Program complete"),
            h("p", { class: "muted" }, `You finished all ${program.sessions} sessions. Well done.${status.completions > 1 ? ` Completed ${plural(status.completions, "time")} so far.` : ""}`)),
          h("button", { type: "button", class: lead ? go : "btn btn-block", onclick: () => run(() => state.restart(store, program.id, ctx.now()), `${program.name} starts again at session 1.`) }, "Do it again"),
          h("button", { type: "button", class: "btn btn-quiet btn-block", onclick: () => run(() => state.pause(store, program.id, ctx.now()), `${program.name} removed from Today.`) }, "Remove from Today"))));
      continue;
    }
    const plan = await state.planWorkout(store, data, ctx.now(), program.id);
    if (!plan) continue;
    if (!lead) { main.push(compactCard(ctx, { program, plan, draft })); continue; }
    const sameAsDraft = draft && draft.programId === program.id && draft.workoutId === plan.workout.id;
    if (sameAsDraft) { // the resume card above already is this session: show only where the program stands
      main.push(h("section", { class: "card stack", "aria-labelledby": "next-h" },
        h("h2", { id: "next-h" }, program.name),
        h("p", { class: "today-session num" }, `Session ${plan.sessionNumber} of ${program.sessions}, in progress`),
        bar(plan.sessionNumber - 1, program.sessions, `${plan.sessionNumber - 1} of ${program.sessions} sessions done`)));
    } else main.push(h("section", { class: "card lead today-next", "aria-labelledby": "next-h" },
      banner(liftIds(plan.workout).map(exOf)),
      h("div", { class: "lead-body stack" },
        h("div", { class: "stack-s" },
          h("p", { class: "kicker" }, program.name),
          h("h2", { id: "next-h", class: "today-title" }, plan.workout.name)),
        h("div", { class: "chips" },
          chip(`${plan.sessionNumber} of ${program.sessions}`, "session"),
          chip(`${plan.minutes} min`, "about")),
        h("a", { class: go, href: `#/preview/${encodeURIComponent(program.id)}` }, !draft && icon("play"), "Start workout"))));
  }
  if (actives.length) main.push(h("a", { class: "btn btn-quiet btn-block", href: "#/programs" }, "Add another program"));

  // This week, from the same numbers as the Progress rings.
  const week = weekRings(sessions, ctx.now());
  const side = [h("section", { class: "card stack", "aria-labelledby": "week-h" },
    h("h2", { id: "week-h" }, "This week"),
    h("div", { class: "stack-s" },
      h("p", { class: "today-week num" }, h("strong", null, `${week.sessions} of ${week.sessionGoal}`), " workouts"),
      bar(Math.min(week.sessions, week.sessionGoal), week.sessionGoal, "Workouts this week")),
    h("p", { class: "muted small" }, weekLine(weekSummary(sessions, ctx.now()))))];

  // Programs with progress that are paused: one tap puts them back on Today.
  const others = groupPrograms(data.programs, enrollments).inProgress;
  if (others.length) {
    side.push(h("section", { class: "card", "aria-labelledby": "others-h" },
      h("h2", { id: "others-h" }, "Paused programs"),
      h("ul", { class: "rows" }, others.map(({ program, status: st }) => h("li", { class: "item" },
        picture(exOf(data.programPics[program.id]), { size: "sm" }),
        h("div", { class: "item-body" },
          h("a", { class: "item-title today-other-link", href: `#/program/${encodeURIComponent(program.id)}` }, program.name),
          h("span", { class: "item-sub num" }, `${st.done} of ${st.total} done`),
          bar(st.done, st.total, `${program.name}: ${st.done} of ${st.total} sessions done`)),
        h("button", { type: "button", class: "btn today-switch", "aria-label": `Resume ${program.name} at session ${st.done + 1}`,
          onclick: () => run(() => state.join(store, data, program.id, ctx.now()), `${program.name} is back on Today, session ${st.done + 1}.`) }, "Resume"))))));
  }

  const refresh = h("button", { type: "button", class: "today-refresh", "aria-label": "Refresh",
    onclick: () => { refresh.disabled = true; refresh.setAttribute("aria-busy", "true"); refreshApp(); } }, icon("refresh"));
  root.append(h("div", { class: "today-head" }, h("h1", null, "Today"), refresh), h("div", { class: "cols today-cols" }, h("div", { class: "stack" }, main), h("div", { class: "stack" }, side)));
}
