// Which workout is next, and how the week is going. Pure: callers pass `now`.

export function nextWorkout(program, enrollment) {
  const index = enrollment.nextWorkoutIndex % program.workouts.length;
  const sessionNumber = enrollment.sessionsDone + 1;
  return { workout: program.workouts[index], index, sessionNumber, isLast: sessionNumber >= program.sessions };
}

// Finishing the last session also records the completion (completions, lastCompletedAt); old records have neither.
export function advance(program, enrollment, now) {
  const sessionsDone = enrollment.sessionsDone + 1;
  const finished = sessionsDone === program.sessions;
  return {
    ...enrollment,
    nextWorkoutIndex: enrollment.nextWorkoutIndex + 1,
    sessionsDone,
    ...(finished ? { completions: (enrollment.completions ?? 0) + 1, lastCompletedAt: now } : {}),
    updatedAt: now,
  };
}

export function isComplete(program, enrollment) {
  return enrollment.sessionsDone >= program.sessions;
}

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// Lifting sets only: warm-up and cool-down moves are logged but not counted.
export const countSets = (session) => (session.sets ?? []).filter((s) => !s.warm).length;

export function weekSummary(sessions, now) {
  const today = startOfDay(new Date(now));
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  const nextMonday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7);
  const live = sessions.filter((s) => !s.deleted);
  const inWeek = live.filter((s) => {
    const d = new Date(s.date);
    return d >= monday && d < nextMonday;
  });
  let daysSinceLast = null;
  if (live.length) {
    const last = Math.max(...live.map((s) => new Date(s.date).getTime()));
    daysSinceLast = Math.max(0, Math.round((today - startOfDay(new Date(last))) / 86400000));
  }
  return { sessions: inWeek.length, sets: inWeek.reduce((n, s) => n + countSets(s), 0), daysSinceLast };
}
