// Glue between the store and the engine: the only place screens read or write workout state.
// Every function takes store, data and now (ISO string) as arguments; nothing reads the clock.
import { snapDown, platesFor } from './engine/loads.js';
import { nextWeight, returnWeight, startingWeight, personalBest } from './engine/progression.js';
import { expandWorkout, estimateSeconds } from './engine/sequence.js';
import { nextWorkout, advance } from './engine/schedule.js';

export const DEFAULT_SETTINGS = {
  id: 'settings',
  equipment: { handleLb: 7.5, platePairs: { '1.25': 2, '2.5': 2, '5': 2, '10': 2 }, maxLb: 45 },
  voice: 'full',
  voiceName: null,
  voiceVolume: 2,
  audioMode: 'ambient',
  sounds: true,
  restScale: 1,
  liftOrder: 'alternate', // or 'one': all sets of one lift, then the other
  healthShortcut: false, // show "Save to Apple Health" after a workout
};

const weighted = (ex) => ex?.loadType === 'pair' || ex?.loadType === 'single';

const merge = (base, patch = {}) => ({ ...base, ...patch, equipment: { ...base.equipment, ...patch.equipment } });

// ---- settings ----

export async function getSettings(store) {
  return merge(DEFAULT_SETTINGS, (await store.get('settings', 'settings')) ?? {});
}

export async function saveSettings(store, patch, now) {
  return store.put('settings', merge(await getSettings(store), { ...patch, id: 'settings' }), now);
}

// ---- enrollments ----

// Every program the lifter is doing, most recently used first, as [{ program, enrollment }].
// "Used" is the enrollment's updatedAt (stamped on join, restart and every finished session).
export async function getActives(store, data) {
  const when = (e) => Date.parse(e.updatedAt) || Date.parse(e.startedAt) || 0;
  return (await store.all('enrollments'))
    .filter((e) => e.active && data.programsById[e.programId])
    .sort((a, b) => when(b) - when(a) || (a.id < b.id ? -1 : 1))
    .map((enrollment) => ({ program: data.programsById[enrollment.programId], enrollment }));
}

// The most recently used active program, or null.
export async function getActive(store, data) {
  return (await getActives(store, data))[0] ?? null;
}

// Makes programId active. Other enrollments are left as they are: many programs can run together.
async function activate(store, programId, now, reset) {
  const have = await store.get('enrollments', programId);
  const base = have ?? { id: programId, programId, startedAt: now, nextWorkoutIndex: 0, sessionsDone: 0 };
  return store.put('enrollments', { ...base, active: true, ...(reset ? { nextWorkoutIndex: 0, sessionsDone: 0 } : {}) }, now);
}

export async function join(store, data, programId, now) {
  if (!data.programsById[programId]) throw new Error(`Unknown program: ${programId}`);
  return activate(store, programId, now, false);
}

// Restart also makes the program active.
export function restart(store, programId, now) {
  return activate(store, programId, now, true);
}

// Takes the program off Today but keeps its place. Nothing happens when there is no enrollment.
export async function pause(store, programId, now) {
  const have = await store.get('enrollments', programId);
  return have ? store.put('enrollments', { ...have, active: false }, now) : null;
}

// ---- planning ----

// A remembered swap is used only while its new exercise still exists and is not retired.
const swapTarget = (data, id) => (data.exercisesById[id] && !data.exercisesById[id].retired ? id : null);

// The workout with the enrollment's remembered swaps applied ({ "<workoutId>:<originalId>": newId }).
// Also returns the swaps in the draft's form ({ "<blockIndex>:<originalId>": newId }), so the log can show the original.
function withRememberedSwaps(data, program, workout, remembered = {}) {
  const swaps = {};
  const blocks = workout.blocks.map((block, bi) => ({
    ...block,
    items: block.items.map((item) => {
      const to = swapTarget(data, remembered?.[`${workout.id}:${item.exerciseId}`]);
      if (!to || to === item.exerciseId) return item;
      swaps[`${bi}:${item.exerciseId}`] = to;
      return { ...item, exerciseId: to };
    }),
  }));
  return { workout: Object.keys(swaps).length ? { ...workout, blocks } : workout, swaps };
}

// The weight plan for one exercise ({ weight, source, eased, plates }): from its history, else from similar lifts,
// eased after time away, scaled by the item's loadFactor. states: every exerciseStates record.
// With programId, the program's own weight and lastDone win when the record has them (byProgram); else the top-level ones.
function weightFor(exercise, loadFactor, { data, states, equipment, now, programId = null }) {
  if (!weighted(exercise)) return { weight: null, source: 'none', eased: false, plates: null };
  const top = states.find((s) => s.id === exercise.id);
  const mine = programId != null ? top?.byProgram?.[programId] : null;
  const exerciseState = mine && mine.weight != null ? { ...top, weight: mine.weight, lastDone: mine.lastDone ?? top.lastDone } : top;
  const similarStates = states.filter((s) => {
    const other = data.exercisesById[s.id];
    return s.id !== exercise.id && other?.pattern === exercise.pattern && other.loadType === exercise.loadType;
  });
  const start = startingWeight({ exercise, exerciseState, similarStates, equipment });
  let { weight, eased } = returnWeight({ weight: start.weight, lastDone: exerciseState?.lastDone, now, equipment });
  if (weight != null && loadFactor != null) weight = snapDown(weight * loadFactor, equipment);
  // A weight from before an equipment change may no longer be makeable.
  if (weight != null && !platesFor(weight, equipment)) weight = snapDown(weight, equipment);
  return { weight, source: start.source, eased, plates: weight == null ? null : platesFor(weight, equipment) };
}

// The weight plan for one exercise swapped in mid-workout (the same rules planWorkout uses).
// programId (optional): the program the workout belongs to, so its own weight for the lift is used.
export async function planExerciseWeight(store, data, exerciseId, loadFactor, now, programId = null) {
  const { equipment } = await getSettings(store);
  return weightFor(data.exercisesById[exerciseId], loadFactor ?? null, { data, states: await store.all('exerciseStates'), equipment, now, programId });
}

// Remembers (newId) or forgets (newId null, or the original) a swap for a program's workout, on its enrollment.
// Other enrollment fields are kept as they are. Nothing happens when the program has no enrollment.
export async function rememberSwap(store, programId, workoutId, originalId, newId, now) {
  const have = await store.get('enrollments', programId);
  if (!have) return null;
  const swaps = { ...have.swaps };
  const key = `${workoutId}:${originalId}`;
  if (newId == null || newId === originalId) delete swaps[key]; else swaps[key] = newId;
  return store.put('enrollments', { ...have, swaps }, now);
}

// Plans the next workout of programId (it must be active), or of the most recently used active program.
export async function planWorkout(store, data, now, programId = null) {
  const active = programId == null
    ? await getActive(store, data)
    : (await getActives(store, data)).find((a) => a.program.id === programId) ?? null;
  if (!active) return null;
  const { program, enrollment } = active;
  const { workout: base, index, sessionNumber, isLast } = nextWorkout(program, enrollment);
  const settings = await getSettings(store);
  const { equipment } = settings;
  const states = await store.all('exerciseStates');
  const { workout, swaps: applied } = withRememberedSwaps(data, program, base, enrollment.swaps);
  const weights = {};
  for (const item of workout.blocks.flatMap((b) => b.items)) {
    if (weights[item.exerciseId]) continue;
    weights[item.exerciseId] = weightFor(data.exercisesById[item.exerciseId], item.loadFactor, { data, states, equipment, now, programId: program.id });
  }

  const { liftOrder } = settings;
  const steps = expandWorkout(workout, data.exercisesById, { restScale: settings.restScale, liftOrder, loadOf: (id) => weights[id]?.weight ?? null });
  return { program, workout, index, sessionNumber, isLast, steps, minutes: Math.round(estimateSeconds(steps) / 60), weights, liftOrder, swaps: applied };
}

// The step options a draft plays with. A draft from before lift order existed keeps its old steps (no effort steps), so its stepIndex still fits.
export const draftSteps = (draft, restScale, weightOf) => ({
  restScale, liftOrder: draft.liftOrder ?? 'alternate', effort: !!draft.liftOrder, loadOf: weightOf,
});

// With programId, only that program's sessions count; when it has none with the lift, all sessions do.
const forProgram = (sessions, programId, has) => {
  if (programId == null) return sessions;
  const own = sessions.filter((s) => s.programId === programId && !s.deleted && has(s));
  return own.length ? own : sessions;
};

// The sets ({ reps, weight }) the lifter logged for exerciseId the last time it was done (warm-ups left out), or [].
// programId (optional): prefer the last time in that program, else the last time anywhere.
export function lastSets(sessions, exerciseId, programId = null) {
  const mine = (s) => (s.sets ?? []).filter((x) => x.exerciseId === exerciseId && !x.warm && x.reps != null);
  let best = null;
  for (const s of forProgram(sessions, programId, (x) => mine(x).length)) {
    if (s.deleted || !mine(s).length) continue;
    if (!best || new Date(s.date) > new Date(best.date)) best = s;
  }
  return best ? mine(best).map((x) => ({ reps: x.reps, weight: x.weight ?? null })) : [];
}

export const lastReps = (sessions, exerciseId) => lastSets(sessions, exerciseId).map((s) => s.reps);

// The weight change worked out for exerciseId in the latest session that has one ({ exerciseId, from, to, change,
// reason, date }), or null. programId (optional): prefer that program's sessions, else any.
export function lastChange(sessions, exerciseId, programId = null) {
  const has = (s) => (s.changes ?? []).some((c) => c.exerciseId === exerciseId);
  let best = null;
  for (const s of forProgram(sessions, programId, has)) {
    if (s.deleted || !has(s)) continue;
    if (!best || new Date(s.date) > new Date(best.date)) best = s;
  }
  const c = best?.changes.find((x) => x.exerciseId === exerciseId);
  return c ? { ...c, date: best.date } : null;
}

// ---- draft (the workout in progress, kept in localStorage) ----

const DRAFT_KEY = 'longhaul.draft';
const defaultStorage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export function loadDraft(storage = defaultStorage()) {
  try { return JSON.parse(storage?.getItem(DRAFT_KEY) ?? 'null'); } catch { return null; }
}

export function saveDraft(draft, storage = defaultStorage()) {
  storage?.setItem(DRAFT_KEY, JSON.stringify(draft));
  return draft;
}

export function clearDraft(storage = defaultStorage()) {
  storage?.removeItem(DRAFT_KEY);
}

export function startDraft(plan, now, storage = defaultStorage()) {
  return saveDraft({
    id: globalThis.crypto.randomUUID(),
    startedAt: now,
    programId: plan.program.id,
    workoutId: plan.workout.id,
    stepIndex: 0,
    sets: [],
    weights: plan.weights,
    liftOrder: plan.liftOrder ?? 'alternate', // kept for the whole workout, even if the setting changes
    effort: {},
    swaps: plan.swaps ?? {}, // lifts remembered from earlier sessions, by "<blockIndex>:<originalExerciseId>"
  }, storage);
}

export function logSet(draft, { exerciseId, reps, weight, plannedReps, plannedWeight, warm }, storage = defaultStorage()) {
  const set = { exerciseId, reps, weight, plannedReps, plannedWeight, ...(warm ? { warm } : {}) };
  return saveDraft({ ...draft, sets: [...draft.sets, set] }, storage);
}

// The weight used for the most sets; ties go to the heavier.
function mostUsed(weights) {
  const count = new Map();
  for (const w of weights) count.set(w, (count.get(w) ?? 0) + 1);
  let best = null;
  for (const [w, n] of count) if (best == null || n > count.get(best) || (n === count.get(best) && w > best)) best = w;
  return best;
}

// The workout's items with a session's swaps applied ({ "<blockIndex>:<originalId>": newId }).
function itemsOf(workout, swaps = {}) {
  return workout.blocks.flatMap((b, bi) => b.items.map((it) => (swaps?.[`${bi}:${it.exerciseId}`] ? { ...it, exerciseId: swaps[`${bi}:${it.exerciseId}`] } : it)));
}

// Safe to call twice for the same draft: the session id is draft.id, and every write is
// skipped once it carries that id, so a reload (or a crash halfway) never applies progression twice.
export async function finishSession(store, data, draft, now, storage = defaultStorage()) {
  const done = await store.get('sessions', draft.id);
  if (done) {
    clearDraft(storage);
    return { session: done, changes: done.changes, bests: done.bests };
  }
  const program = data.programsById[draft.programId];
  const workout = program.workouts.find((w) => w.id === draft.workoutId);
  const { equipment } = await getSettings(store);
  const earlier = await store.all('sessions');
  const changes = [];
  const bests = [];

  const items = new Map();
  for (const item of itemsOf(workout, draft.swaps)) if (!items.has(item.exerciseId)) items.set(item.exerciseId, item);

  for (const [exerciseId, item] of items) {
    // A lighter-on-purpose day (loadFactor) must not pull the working weight down.
    if (!weighted(data.exercisesById[exerciseId]) || !item.reps || item.loadFactor != null) continue;
    const sets = draft.sets.filter((s) => s.exerciseId === exerciseId);
    const used = mostUsed(sets.map((s) => s.weight).filter((w) => w != null));
    if (used == null) continue; // not done: keep its state untouched
    const next = nextWeight({ weight: used, repRange: item.reps, sets, equipment, effort: draft.effort?.[exerciseId] });
    changes.push({ exerciseId, from: used, to: next.weight, change: next.change, reason: next.reason });
    const state = await store.get('exerciseStates', exerciseId);
    if (state?.lastSessionId !== draft.id) {
      await store.put('exerciseStates', {
        ...state, id: exerciseId, weight: next.weight, lastDone: now, lastSessionId: draft.id,
        byProgram: { ...state?.byProgram, [draft.programId]: { weight: next.weight, lastDone: now, lastSessionId: draft.id } },
      }, now);
    }
    const before = personalBest(earlier, exerciseId);
    const mine = personalBest([{ date: now, sets }], exerciseId);
    if (mine && (!before || mine.weight > before.weight || (mine.weight === before.weight && mine.reps > before.reps))) {
      bests.push({ exerciseId, weight: mine.weight, reps: mine.reps });
    }
  }

  let enrollment = await store.get('enrollments', draft.programId);
  if (enrollment && enrollment.lastSessionId !== draft.id) {
    enrollment = await store.put('enrollments', { ...advance(program, enrollment, now), lastSessionId: draft.id }, now);
  }
  // This session finished the program (also true after a crash between the two writes).
  const programComplete = enrollment?.lastSessionId === draft.id && enrollment.sessionsDone === program.sessions;
  // Written last: its presence means everything above is done.
  const session = await store.put('sessions', {
    id: draft.id, date: now, startedAt: draft.startedAt, programId: draft.programId, workoutId: draft.workoutId,
    sets: draft.sets, changes, bests, effort: { ...draft.effort },
    ...(Object.keys(draft.swaps ?? {}).length ? { swaps: draft.swaps } : {}), ...(programComplete ? { programComplete: true } : {}),
  }, now);
  clearDraft(storage);
  return { session, changes, bests };
}

// The lifter answers or changes "How was it?" after the workout (on the Summary): the session's next weight
// for that lift follows, and so does the saved working weight, unless a later session has already moved it on.
export async function setEffort(store, data, sessionId, exerciseId, effort, now) {
  const session = await store.get('sessions', sessionId);
  if (!session) throw new Error('This workout is no longer on this device.');
  await store.put('sessions', { ...session, effort: { ...session.effort, [exerciseId]: effort } }, now);
  await rebuildExercises(store, data, [exerciseId], now);
  return store.get('sessions', sessionId);
}

// ---- fixing the record (edit or delete a finished session) ----

const byDate = (a, b) => (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0) || (a.id < b.id ? -1 : 1);

// What finishSession works out for one exercise in one session, or null when it stores nothing for it.
// Keep the skip rules and engine calls identical to finishSession; tests hold the two together.
function outcomeOf(data, session, exerciseId, equipment) {
  const workout = data.programsById[session.programId]?.workouts.find((w) => w.id === session.workoutId);
  const item = workout && itemsOf(workout, session.swaps).find((it) => it.exerciseId === exerciseId);
  if (!item || !weighted(data.exercisesById[exerciseId]) || !item.reps || item.loadFactor != null) return null;
  const sets = (session.sets ?? []).filter((s) => s.exerciseId === exerciseId);
  const used = mostUsed(sets.map((s) => s.weight).filter((w) => w != null));
  if (used == null) return null;
  const next = nextWeight({ weight: used, repRange: item.reps, sets, equipment, effort: session.effort?.[exerciseId] });
  return { sets, next, change: { exerciseId, from: used, to: next.weight, change: next.change, reason: next.reason } };
}

// Rebuilds the stored weight of each exercise, and the "next time" and "new best" notes kept on sessions,
// from the sessions that remain, oldest first. The next weight depends only on the latest session that did
// the exercise, so that session decides. An exercise nothing remains for loses its state (back to the
// starting-weight rules); a state with no lastSessionId (an imported starting weight) is kept.
// Cannot rebuild: a starting weight that a later session replaced, or equipment that has changed since.
export async function rebuildExercises(store, data, exerciseIds, now) {
  const ids = new Set(exerciseIds);
  const { equipment } = await getSettings(store);
  const sessions = (await store.all('sessions')).sort(byDate);

  for (const id of ids) {
    let last = null;
    const perProgram = {};
    for (const s of sessions) {
      const o = outcomeOf(data, s, id, equipment);
      if (!o) continue;
      last = { s, o };
      perProgram[s.programId] = { weight: o.next.weight, lastDone: s.date, lastSessionId: s.id };
    }
    const have = await store.get('exerciseStates', id);
    if (last) {
      const want = { ...have, id, weight: last.o.next.weight, lastDone: last.s.date, lastSessionId: last.s.id, byProgram: perProgram };
      if (have?.weight !== want.weight || have?.lastDone !== want.lastDone || have?.lastSessionId !== want.lastSessionId
        || JSON.stringify(have?.byProgram ?? null) !== JSON.stringify(perProgram)) {
        await store.put('exerciseStates', want, now);
      }
    } else if (have?.lastSessionId) {
      await store.remove('exerciseStates', id, now);
    }
  }

  for (let i = 0; i < sessions.length; i++) {
    const s = sessions[i];
    const workout = data.programsById[s.programId]?.workouts.find((w) => w.id === s.workoutId);
    if (!workout || !(s.sets ?? []).some((x) => ids.has(x.exerciseId))) continue;
    const changes = [], bests = [];
    for (const exerciseId of new Set(itemsOf(workout, s.swaps).map((it) => it.exerciseId))) {
      const o = outcomeOf(data, s, exerciseId, equipment);
      if (!o) continue;
      changes.push(o.change);
      const before = personalBest(sessions.slice(0, i), exerciseId);
      const mine = personalBest([{ date: s.date, sets: o.sets }], exerciseId);
      if (mine && (!before || mine.weight > before.weight || (mine.weight === before.weight && mine.reps > before.reps))) {
        bests.push({ exerciseId, weight: mine.weight, reps: mine.reps });
      }
    }
    if (JSON.stringify([changes, bests]) !== JSON.stringify([s.changes ?? [], s.bests ?? []])) {
      await store.put('sessions', { ...s, changes, bests }, now);
    }
  }
}

// Replaces a session's sets (changed reps or weights, removed sets) and rebuilds what depends on them.
// Does not touch the program place: the enrollment is left as it is.
export async function editSession(store, data, id, sets, now) {
  const session = await store.get('sessions', id);
  if (!session) throw new Error('This workout is no longer on this device.');
  if (!sets.length) throw new Error('A workout needs at least one set. Delete the workout instead.');
  await store.put('sessions', { ...session, sets }, now);
  await rebuildExercises(store, data, [...(session.sets ?? []), ...sets].map((s) => s.exerciseId), now);
}

// Deletes the session (a tombstone, so other devices drop it too). The program place stays where it is.
export async function deleteSession(store, data, id, now) {
  const session = await store.get('sessions', id);
  if (!session) return;
  await store.remove('sessions', id, now);
  await rebuildExercises(store, data, (session.sets ?? []).map((s) => s.exerciseId), now);
}

// ---- starting weights file ----

export async function importStartingWeights(store, data, file, now) {
  if (!file || typeof file !== 'object' || file.app !== 'longhaul-start') throw new Error('This file is not a Longhaul starting-weights file.');
  if (file.version !== 1) throw new Error(`This starting-weights file is version ${file.version}; this app reads version 1 only.`);
  const { weights } = file;
  if (!weights || typeof weights !== 'object' || Array.isArray(weights)) throw new Error('This file has no list of weights, so it may be damaged.');
  for (const [id, lb] of Object.entries(weights)) {
    if (typeof lb !== 'number' || !Number.isFinite(lb) || lb <= 0) throw new Error(`The weight for "${id}" is not a number of pounds, so the file may be damaged.`);
  }
  // Checked everything first: a bad file writes nothing.
  const { equipment } = await getSettings(store);
  const set = [];
  const unknown = [];
  const kept = [];
  for (const [exerciseId, lb] of Object.entries(weights)) {
    if (!weighted(data.exercisesById[exerciseId])) { unknown.push(exerciseId); continue; }
    if ((await store.get('exerciseStates', exerciseId))?.lastDone) { kept.push(exerciseId); continue; }
    const weight = snapDown(lb, equipment);
    await store.put('exerciseStates', { ...(await store.get('exerciseStates', exerciseId)), id: exerciseId, weight, lastDone: null }, now);
    set.push({ exerciseId, weight });
  }
  return { set, unknown, kept };
}
