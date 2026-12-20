// Program progress and history in plain numbers. Pure: no DOM, no clock, no storage.

const LIFT = (b) => b.type !== "warmup" && b.type !== "cooldown";

// Where a program stands for the lifter.
// state: "not-started" | "current" | "in-progress" | "completed"
// "current" means active (the lifter is doing it; any number can be). A program whose last session is done reads as "completed" with active: true.
export function programStatus(program, enrollment) {
  const total = program.sessions;
  const done = Math.min(enrollment?.sessionsDone ?? 0, total);
  const completions = enrollment?.completions ?? (done >= total ? 1 : 0); // old records: a finished run counts once
  const active = !!enrollment?.active;
  const base = { done, total, completions, lastCompletedAt: enrollment?.lastCompletedAt ?? null, active };
  if (done >= total) return { ...base, state: "completed" };
  if (active) return { ...base, state: "current" };
  if (done > 0) return { ...base, state: "in-progress" };
  if (completions > 0) return { ...base, state: "completed" };
  return { ...base, state: "not-started" };
}

// Programs grouped for the list. Each program is in exactly one group, in data order. `current` holds every active program;
// `inProgress` holds the paused ones with progress.
export function groupPrograms(programs, enrollments) {
  const byId = new Map(enrollments.map((e) => [e.programId, e]));
  const out = { current: [], inProgress: [], completed: [], other: [] };
  for (const program of programs) {
    const status = programStatus(program, byId.get(program.id));
    const key = status.active ? "current" : { "in-progress": "inProgress", completed: "completed" }[status.state] ?? "other";
    out[key].push({ program, status });
  }
  return out;
}

// Exercise ids of a workout's lifts (no warm-up or cool-down), first appearance order, no repeats.
export function liftIds(workout) {
  return [...new Set(workout.blocks.filter(LIFT).flatMap((b) => b.items.map((it) => it.exerciseId)))];
}

// The program's first lift, for its card picture.
export const firstLiftId = (program) => liftIds(program.workouts[0])[0] ?? program.workouts[0].blocks[0]?.items[0]?.exerciseId ?? null;

// programId -> the exercise whose picture stands for the program. Starts from the first lift, but most
// programs open with the same lift, so each takes its first lift (with a picture) that no earlier program took.
// keyOf(id) names the picture file, so two lifts that share one file count as the same picture.
export function programPictures(programs, hasPicture = () => true, keyOf = (id) => id) {
  const taken = new Set();
  const out = {};
  for (const p of programs) {
    const ids = p.workouts.flatMap(liftIds).filter(hasPicture);
    const id = ids.find((x) => !taken.has(keyOf(x))) ?? ids[0] ?? firstLiftId(p);
    taken.add(keyOf(id));
    out[p.id] = id;
  }
  return out;
}

// workoutId -> { count, last } for one program's finished sessions. last is the newest date or null.
export function workoutCounts(program, sessions) {
  const out = Object.fromEntries(program.workouts.map((w) => [w.id, { count: 0, last: null }]));
  for (const s of sessions) {
    if (s.deleted || s.programId !== program.id || !out[s.workoutId]) continue;
    const c = out[s.workoutId];
    c.count++;
    if (!c.last || Date.parse(s.date) > Date.parse(c.last)) c.last = s.date;
  }
  return out;
}

// Sessions newest first, grouped by local month: [{ year, month (0-11), sessions }].
export function byMonth(sessions) {
  const sorted = sessions.filter((s) => !s.deleted && !Number.isNaN(Date.parse(s.date)))
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const groups = [];
  for (const s of sorted) {
    const d = new Date(s.date);
    const last = groups[groups.length - 1];
    if (last && last.year === d.getFullYear() && last.month === d.getMonth()) last.sessions.push(s);
    else groups.push({ year: d.getFullYear(), month: d.getMonth(), sessions: [s] });
  }
  return groups;
}

export const KINDS = ["strength", "mobility", "hiit", "mixed", "addon"];
export const KIND_LABELS = { strength: "Strength", mobility: "Mobility", hiit: "HIIT", mixed: "Mixed", addon: "Add-on" };

// What sort of program this is, for the filter chips: "strength" | "mobility" | "hiit" | "mixed" | "addon".
// Mostly conditioning workouts mean HIIT (checked first: the HIIT programs are filed under the "mixed" pattern).
export function programKind(program) {
  if (program.pattern === "accessory") return "addon";
  const ws = program.workouts ?? [];
  if (ws.length && ws.filter((w) => w.focus === "conditioning").length * 2 > ws.length) return "hiit";
  if (program.pattern === "mobility") return "mobility";
  if (program.pattern === "mixed") return "mixed";
  return "strength";
}
