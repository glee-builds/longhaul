// Progression: the weight to lift next, after a break, at the start, and the best so far.
import { snapDown, stepUp, stepDown } from './loads.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// effort: the lifter's answer after the last set ("easy" | "right" | "hard"), or none.
// Only "easy" raises the weight: reps logged with a plain Done prove nothing.
export function nextWeight({ weight, repRange: [lo], sets, equipment, effort = null }) {
  if (weight == null) return { weight: null, change: 'hold', reason: 'No weight to change.' };
  if (!sets.length) return { weight, change: 'hold', reason: 'No sets logged.' };
  if (effort === 'easy') {
    const up = stepUp(weight, equipment);
    return up > weight
      ? { weight: up, change: 'up', reason: 'You said it felt easy.' }
      : { weight, change: 'hold', reason: 'Already at the heaviest weight the plates make.' };
  }
  if (effort !== 'right' && sets.filter((s) => s.reps < lo).length >= 2) {
    const down = stepDown(weight, equipment);
    return down < weight
      ? { weight: down, change: 'down', reason: `Two or more sets fell short of ${lo} reps.` }
      : { weight, change: 'hold', reason: 'Already at the lightest weight the plates make.' };
  }
  if (effort === 'right') return { weight, change: 'hold', reason: 'You said it felt about right. Aim for more reps.' };
  if (effort === 'hard') return { weight, change: 'hold', reason: 'You said it felt hard. Stay until it feels easier.' };
  return { weight, change: 'hold', reason: 'No answer, so the weight stays. Tap Easy to go up.' };
}

// now and lastDone: ISO strings or Dates.
export function returnWeight({ weight, lastDone, now, equipment }) {
  if (weight == null || lastDone == null) return { weight, eased: false };
  if ((new Date(now) - new Date(lastDone)) / DAY_MS < 14) return { weight, eased: false };
  const lighter = snapDown(weight * 0.9, equipment);
  // At the lightest load snapping can't go lower, so nothing is eased.
  return lighter < weight ? { weight: lighter, eased: true } : { weight, eased: false };
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// similarStates: ExerciseStates the caller already picked for exercises with the same pattern and loadType.
export function startingWeight({ exercise, exerciseState, similarStates = [], equipment }) {
  if (exercise.loadType === 'bodyweight' || exercise.loadType === 'timed') return { weight: null, source: 'hint' };
  if (exerciseState?.weight != null) return { weight: exerciseState.weight, source: 'history' };
  const known = similarStates.map((s) => s.weight).filter((w) => w != null);
  if (known.length) return { weight: snapDown(median(known) * 0.8, equipment), source: 'similar' };
  if (exercise.startHint != null) return { weight: snapDown(exercise.startHint, equipment), source: 'hint' };
  return { weight: null, source: 'ask' };
}

// Heaviest weight done for 8+ reps; ties -> most reps, then earliest. Deleted sessions are ignored.
export function personalBest(sessions, exerciseId) {
  let best = null;
  for (const session of sessions) {
    if (session.deleted) continue;
    for (const set of session.sets ?? []) {
      if (set.exerciseId !== exerciseId || set.weight == null || set.reps < 8) continue;
      const better = !best || set.weight > best.weight
        || (set.weight === best.weight && (set.reps > best.reps
          || (set.reps === best.reps && new Date(session.date) < new Date(best.date))));
      if (better) best = { weight: set.weight, reps: set.reps, date: session.date };
    }
  }
  return best;
}
