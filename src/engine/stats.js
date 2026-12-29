// Pure numbers for the Progress and exercise screens. No DOM. Days are local days.
import { weekSummary, countSets } from "./schedule.js";
import { personalBest } from "./progression.js";

export const WEEK_GOALS = { sessions: 3, sets: 36 };
const pad = (n) => String(n).padStart(2, "0");
const live = (sessions) => sessions.filter((s) => !s.deleted);

// "2026-12-03" in local time, so a 23:30 session stays on its own day.
export const dayKey = (d) => { const x = new Date(d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };

// Sessions and lifting sets this week (Monday start) with their goals.
export function weekRings(sessions, now) {
  const w = weekSummary(sessions, now);
  return { sessions: w.sessions, sessionGoal: WEEK_GOALS.sessions, sets: w.sets, setGoal: WEEK_GOALS.sets };
}

// Lifting sets this week (Monday start) for each muscle, in MUSCLES order. A set counts once, for the
// lift's main muscle (exercise.muscle); warm sets, deleted sessions and lifts with no muscle are left out.
export const MUSCLES = [['chest', 'Chest'], ['back', 'Back'], ['shoulders', 'Shoulders'], ['biceps', 'Biceps'], ['triceps', 'Triceps'],
  ['forearms', 'Forearms'], ['quads', 'Quads'], ['hamstrings', 'Hamstrings and glutes'], ['calves', 'Calves'], ['core', 'Core']];
export const MUSCLE_SET_GOAL = 10;
export function muscleSets(sessions, exercisesById, now) {
  const today = new Date(now);
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  const nextMonday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7);
  const count = {};
  for (const s of live(sessions)) {
    const d = new Date(s.date);
    if (!(d >= monday && d < nextMonday)) continue;
    for (const set of s.sets ?? []) {
      const m = exercisesById[set.exerciseId]?.muscle;
      if (m && !set.warm) count[m] = (count[m] ?? 0) + 1;
    }
  }
  return MUSCLES.map(([id, name]) => ({ id, name, sets: count[id] ?? 0 }));
}

// Set of local day keys that have a workout.
export const workoutDays = (sessions) => new Set(live(sessions).map((s) => dayKey(s.date)));

// month is 0-11. Returns weeks of 7 cells, Monday first; a cell is { day, key } or null for padding.
export function monthGrid(year, month) {
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => ({ day: i + 1, key: `${year}-${pad(month + 1)}-${pad(i + 1)}` }))];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

// Oldest first: { date, sets: [{reps, weight}], weight } per session; weight is the most-used one (ties: heavier), null if none.
export function exerciseHistory(sessions, exerciseId) {
  return live(sessions)
    .map((s) => ({ date: s.date, sets: (s.sets ?? []).filter((x) => x.exerciseId === exerciseId && !x.warm).map((x) => ({ reps: x.reps, weight: x.weight })) }))
    .filter((s) => s.sets.length)
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
    .map((s) => {
      const count = new Map();
      for (const { weight } of s.sets) if (weight != null) count.set(weight, (count.get(weight) ?? 0) + 1);
      const top = [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
      return { ...s, weight: top ? top[0] : null };
    });
}

// Is set a better than set b? Heavier wins, then more reps; with no weights, more reps. Missing numbers count as 0.
const beats = (a, b) => (a.weight ?? 0) - (b.weight ?? 0) || (a.reps ?? 0) - (b.reps ?? 0);

// Newest first: { date, sessionId, sets: [{reps, weight}], best } per session with this exercise (warm-ups out);
// best is the index of the session's best set (the first of equals). record is the best set ever: { weight, reps, date, sessionId, index }, or null.
export function liftLog(sessions, exerciseId) {
  const rows = live(sessions)
    .map((s) => ({ date: s.date, sessionId: s.id ?? null, sets: (s.sets ?? []).filter((x) => x.exerciseId === exerciseId && !x.warm).map((x) => ({ reps: x.reps ?? null, weight: x.weight ?? null })) }))
    .filter((s) => s.sets.length)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .map((s) => ({ ...s, best: s.sets.reduce((bi, x, i) => (beats(x, s.sets[bi]) > 0 ? i : bi), 0) }));
  let record = null, at = -1;
  rows.forEach((r, i) => {
    const x = r.sets[r.best];
    if (!record || beats(x, record) > 0) { record = { weight: x.weight, reps: x.reps, date: r.date, sessionId: r.sessionId, index: r.best }; at = i; }
  });
  return { sessions: rows, record, recordSession: at };
}

export function minutesBetween(startedAt, date) {
  const ms = Date.parse(date) - Date.parse(startedAt);
  return Number.isFinite(ms) && ms >= 0 ? Math.max(1, Math.round(ms / 60000)) : 0;
}

export function allTime(sessions) {
  const l = live(sessions);
  return { workouts: l.length, sets: l.reduce((n, s) => n + countSets(s), 0), minutes: l.reduce((n, s) => n + minutesBetween(s.startedAt, s.date), 0) };
}

// Weighted exercises that have a personal best, heaviest first.
export function records(sessions, exercises) {
  return exercises.filter((e) => e.loadType === "pair" || e.loadType === "single")
    .map((e) => ({ exerciseId: e.id, ...personalBest(sessions, e.id) }))
    .filter((r) => r.weight != null)
    .sort((a, b) => b.weight - a.weight || b.reps - a.reps);
}
