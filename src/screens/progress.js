import { countSets } from "../engine/schedule.js";
import { weekRings, monthGrid, workoutDays, dayKey, allTime, records } from "../engine/stats.js";
import { h, svg, fmtWeight } from "../ui.js";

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
  const sessions = newestFirst(all);
  const now = new Date(ctx.now());
  const week = weekRings(all, now);
  const total = allTime(all);
  const days = workoutDays(all);
  const todayKey = dayKey(now);
  const exercises = Object.values(ctx.data.exercisesById);
  const recs = records(all, exercises);
  let year = now.getFullYear(), month = now.getMonth();

  const calendar = h("section", { class: "card stack", "aria-labelledby": "cal-h" });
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

  root.append(
    h("h1", null, "Progress"),
    h("section", { class: "stack", "aria-labelledby": "wk-h" },
      h("h2", { id: "wk-h" }, "This week"),
      h("div", { class: "rings" },
        h("div", { class: "card" }, ring(week.sessions, week.sessionGoal, "workouts"), h("p", { class: "muted ring-cap" }, "Workouts")),
        h("div", { class: "card" }, ring(week.sets, week.setGoal, "sets"), h("p", { class: "muted ring-cap" }, "Lifting sets")))),
    h("h2", null, "Calendar"),
    calendar,
    h("h2", null, "Personal records"),
    recs.length
      ? h("ul", { class: "card records" }, recs.map((r) => h("li", null,
        h("a", { class: "record", href: `#/exercise/${encodeURIComponent(r.exerciseId)}` },
          h("strong", null, ctx.data.exercisesById[r.exerciseId]?.name ?? r.exerciseId),
          h("span", { class: "muted" }, `${fmtWeight(r.weight)} lb for ${plural(r.reps, "rep", "reps")}`)))))
      : h("p", { class: "muted" }, "Records appear after a weighted lift done for 8 or more reps."),
    h("h2", null, "All time"),
    h("dl", { class: "card totals" },
      h("div", null, h("dt", { class: "muted" }, "Workouts"), h("dd", { class: "big-number" }, String(total.workouts))),
      h("div", null, h("dt", { class: "muted" }, "Lifting sets"), h("dd", { class: "big-number" }, String(total.sets))),
      h("div", null, h("dt", { class: "muted" }, "Minutes"), h("dd", { class: "big-number" }, String(total.minutes)))),
    h("h2", null, "History"),
  );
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
