import { countSets } from "../engine/schedule.js";
import { weekRings, monthGrid, workoutDays, dayKey, allTime, records, muscleSets, MUSCLE_SET_GOAL } from "../engine/stats.js";
import { groupPrograms, byMonth } from "../engine/programs.js";
import { h, svg, fmtWeight, picture, bar, icon } from "../ui.js";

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

// Decorative ring; the numbers are real text beside it.
function ring(value, goal, label) {
  const r = 40, c = 2 * Math.PI * r, frac = Math.min(1, value / goal);
  return h("div", { class: "ring" },
    svg("svg", { viewBox: "0 0 100 100", "aria-hidden": "true", focusable: "false", class: "ring-svg" },
      svg("circle", { cx: 50, cy: 50, r, class: "ring-track" }),
      value > 0 && svg("circle", { cx: 50, cy: 50, r, class: "ring-bar", "stroke-dasharray": `${(frac * c).toFixed(1)} ${c.toFixed(1)}`, transform: "rotate(-90 50 50)" })),
    h("div", { class: "ring-text" },
      h("span", { class: "ring-num" }, String(value)),
      h("span", { class: "muted ring-goal" }, `of ${goal} ${label}`)));
}

// Personal records: heaviest weight first (see records() in engine/stats.js).
export async function render(root, ctx) {
  const all = await ctx.store.all("sessions");
  if (!all.length) { // nothing to count yet: say what to do instead of a page of zeros
    const picked = (await ctx.store.all("enrollments")).length > 0;
    root.append(h("a", { class: "back", href: "#/today" }, icon("back"), "Today"),
      h("h1", null, "Progress"),
      h("section", { class: "card stack empty", "aria-labelledby": "empty-h" },
        h("h2", { id: "empty-h" }, "No workouts yet"),
        h("p", { class: "muted" }, "Finish a workout and your weeks, records and history show up here."),
        picked
          ? h("a", { class: "btn btn-primary btn-block", href: "#/today" }, "Go to today's workout")
          : h("a", { class: "btn btn-primary btn-block", href: "#/programs" }, "Pick a program")));
    return;
  }
  const sessions = newestFirst(all);
  const now = new Date(ctx.now());
  const week = weekRings(all, now);
  const muscles = muscleSets(all, ctx.data.exercisesById, now);
  const total = allTime(all);
  const days = workoutDays(all);
  const todayKey = dayKey(now);
  const exercises = Object.values(ctx.data.exercisesById);
  const recs = records(all, exercises);
  let year = now.getFullYear(), month = now.getMonth();

  const calendar = h("div", { class: "card stack" });
  function drawCalendar() {
    const name = new Date(year, month, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
    const step = (n) => () => { month += n; if (month < 0) { month = 11; year--; } else if (month > 11) { month = 0; year++; } drawCalendar(); document.getElementById(n < 0 ? "cal-prev" : "cal-next")?.focus(); };
    const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    calendar.replaceChildren(
      h("div", { class: "row spread" },
        h("button", { type: "button", id: "cal-prev", class: "btn btn-quiet cal-nav", onclick: step(-1) }, "Previous"),
        h("h3", { id: "cal-h", class: "cal-title", "aria-live": "polite" }, name),
        h("button", { type: "button", id: "cal-next", class: "btn btn-quiet cal-nav", onclick: step(1) }, "Next")),
      h("table", { class: "cal" },
        h("thead", null, h("tr", null, weekdays.map((d) => h("th", { scope: "col", abbr: d }, d.slice(0, 1))))),
        h("tbody", null, monthGrid(year, month).map((w) => h("tr", null, w.map((cell) => {
          if (!cell) return h("td", null);
          const on = days.has(cell.key);
          const label = on ? `Workout on ${new Date(year, month, cell.day).toLocaleDateString(undefined, { month: "long", day: "numeric" })}` : null;
          return h("td", null, h("span", {
            class: `day${on ? " marked" : ""}${cell.key === todayKey ? " today" : ""}`,
            role: on ? "img" : null, "aria-label": label, "aria-current": cell.key === todayKey ? "date" : null,
          }, String(cell.day)));
        }))))),
      h("p", { class: "muted cal-key" }, "Filled day: workout. Outlined day: today."));
  }
  drawCalendar();

  // Programs: the current one and any with progress, then the completed ones with their dates.
  const g = groupPrograms(ctx.data.programs, await ctx.store.all("enrollments"));
  const going = [...g.current, ...g.inProgress].filter(({ status }) => status.state !== "completed");
  const finished = [...g.current, ...g.completed].filter(({ status }) => status.state === "completed");
  const exOf = (id) => ctx.data.exercisesById[id];
  const longDate = (d) => new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const programRow = ({ program, status }) => h("li", null, h("a", { class: "item", href: `#/program/${encodeURIComponent(program.id)}` },
    picture(exOf(ctx.data.programPics[program.id]), { size: "sm" }),
    h("span", { class: "item-body" },
      h("span", { class: "item-title" }, program.name),
      status.state === "completed"
        ? h("span", { class: "item-sub" }, `${status.completions > 1 ? `Completed ${plural(status.completions, "time", "times")}` : "Completed"}${status.lastCompletedAt ? `, last on ${longDate(status.lastCompletedAt)}` : ""}`)
        : [h("span", { class: "item-sub num" }, `${status.done} of ${status.total} done${status.active ? " · active" : ""}`), bar(status.done, status.total, `${program.name}: ${status.done} of ${status.total} sessions done`)])));
  const programsBox = going.length || finished.length
    ? h("div", { class: "card stack-s" },
      going.length ? [h("h3", { class: "progress-sub" }, "In progress"), h("ul", { class: "rows" }, going.map(programRow))] : null,
      finished.length ? [h("h3", { class: "progress-sub" }, "Completed"), h("ul", { class: "rows" }, finished.map(programRow))] : null)
    : h("div", { class: "card stack" }, h("p", { class: "muted" }, "Programs you start show their progress here."), h("a", { class: "btn", href: "#/programs" }, "Browse programs"));

  root.append(h("div", null,
    h("a", { class: "back", href: "#/today" }, icon("back"), "Today"),
    h("h1", null, "Progress"),
    h("div", { class: "cols" },
      h("section", { class: "stack", "aria-labelledby": "wk-h" },
        h("h2", { id: "wk-h" }, "This week"),
        h("div", { class: "rings" },
          h("div", { class: "card" }, ring(week.sessions, week.sessionGoal, "workouts"), h("p", { class: "muted ring-cap" }, "Workouts")),
          h("div", { class: "card" }, ring(week.sets, week.setGoal, "sets"), h("p", { class: "muted ring-cap" }, "Lifting sets"))),
        h("div", { class: "card stack-s", role: "group", "aria-labelledby": "mus-h" },
          h("h3", { id: "mus-h", class: "progress-sub" }, "Sets per muscle this week"),
          h("ul", { class: "muscles" }, muscles.map((m) => h("li", { class: "muscle" },
            h("span", { class: "muscle-name" }, m.name),
            h("span", { class: "muscle-n num" }, `${m.sets} of ${MUSCLE_SET_GOAL}`),
            bar(m.sets, MUSCLE_SET_GOAL, `${m.name}: ${m.sets} of ${MUSCLE_SET_GOAL} sets this week`)))),
          h("p", { class: "muted muscle-help" }, `Each set counts once, for the lift's main muscle. Around ${MUSCLE_SET_GOAL} hard sets a week per muscle is a common target.`))),
      h("section", { class: "stack", "aria-labelledby": "all-h" },
        h("h2", { id: "all-h" }, "All time"),
        h("dl", { class: "chips totals" },
          h("div", { class: "chip" }, h("dt", { class: "chip-cap" }, "Workouts"), h("dd", { class: "chip-value" }, String(total.workouts))),
          h("div", { class: "chip" }, h("dt", { class: "chip-cap" }, "Lifting sets"), h("dd", { class: "chip-value" }, String(total.sets))),
          h("div", { class: "chip" }, h("dt", { class: "chip-cap" }, "Minutes"), h("dd", { class: "chip-value" }, String(total.minutes)))))),
    h("h2", null, "Programs"),
    programsBox,
    h("div", { class: "cols" },
      h("section", { "aria-labelledby": "cal-sec" }, h("h2", { id: "cal-sec" }, "Calendar"), calendar),
      h("section", { "aria-labelledby": "rec-h" },
        h("h2", { id: "rec-h" }, "Personal records"),
        recs.length
          ? h("ul", { class: "card rows" }, recs.map((r) => h("li", null,
            h("a", { class: "item", href: `#/exercise/${encodeURIComponent(r.exerciseId)}` },
              picture(exOf(r.exerciseId), { size: "xs" }),
              h("span", { class: "item-body" }, h("span", { class: "item-title" }, exOf(r.exerciseId)?.name ?? r.exerciseId)),
              h("span", { class: "item-aside num" }, `${fmtWeight(r.weight)} lb × ${r.reps}`)))))
          : h("div", { class: "card stack empty" },
            h("p", { class: "muted" }, "No records yet. Lift a weight for 8 or more reps and your best shows up here."),
            h("a", { class: "btn btn-block", href: "#/today" }, "Go to today's workout")))),
    h("h2", null, "History")));
  root.append(h("p", { class: "muted progress-total" }, totalLine(sessions)));
  // Grouped by month, newest first. The picture is the session's first lift.
  const monthName = (year, month) => new Date(year, month, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  root.append(h("div", { class: "stack" }, byMonth(sessions).map(({ year, month, sessions: list }) => h("section", { "aria-label": monthName(year, month) },
    h("h3", { class: "progress-month" }, monthName(year, month)),
    h("ul", { class: "card rows" }, list.map((s) => {
      const program = ctx.data.programsById[s.programId];
      const workout = program?.workouts.find((w) => w.id === s.workoutId);
      const d = new Date(when(s));
      const day = Number.isNaN(+d) ? "" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
      const mins = minutesTaken(s);
      const first = (s.sets ?? []).find((x) => !x.warm)?.exerciseId ?? s.sets?.[0]?.exerciseId;
      return h("li", null, h("a", { class: "item", href: `#/session/${encodeURIComponent(s.id)}` },
        picture(exOf(first), { size: "sm" }),
        h("span", { class: "item-body" },
          h("span", { class: "item-title" }, workout?.name ?? "Workout"),
          h("span", { class: "item-sub" }, [program?.name, day].filter(Boolean).join(" · "))),
        h("span", { class: "item-aside num" }, plural(countSets(s), "set", "sets"), h("br"), mins ? `${mins} min` : "")));
    }))))));
}
