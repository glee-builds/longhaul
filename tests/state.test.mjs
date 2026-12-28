import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createStore, memoryBackend } from '../src/store.js';
import { stepUp } from '../src/engine/loads.js';
import * as state from '../src/state.js';

const dir = new URL('../data/', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, dir)));
const realExercises = read('exercises.json').exercises;
const realPrograms = readdirSync(new URL('programs/', dir))
  .filter((f) => f.endsWith('.json') && f !== 'index.json')
  .map((f) => read(`programs/${f}`));
const byId = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
const makeData = (exercises = realExercises, programs = realPrograms) => ({
  exercises, exercisesById: byId(exercises), programs, programsById: byId(programs),
});
const data = makeData();

const day = (n) => new Date(Date.UTC(2026, 0, 1 + n, 10)).toISOString();
const T0 = day(0);
const fresh = () => createStore(memoryBackend());
const fakeStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};
const EQUIPMENT = state.DEFAULT_SETTINGS.equipment;
const FBF = 'full-body-foundation';

// Logs every work/hold step of the plan; reps(step) decides how many reps, weightOf(id) what weight.
function runSteps(plan, draft, storage, { reps = (s) => s.reps?.[1] ?? null, weightOf = (id) => plan.weights[id]?.weight ?? null, skip = () => false } = {}) {
  for (const s of plan.steps) {
    if ((s.kind !== 'work' && s.kind !== 'hold') || !s.exerciseId || skip(s.exerciseId)) continue;
    draft = state.logSet(draft, { exerciseId: s.exerciseId, reps: reps(s), weight: weightOf(s.exerciseId, s), plannedReps: s.reps?.[1] ?? null, plannedWeight: plan.weights[s.exerciseId]?.weight ?? null }, storage);
  }
  return draft;
}

// opts.effort: the "How was it?" answer given for every lift (none by default).
async function session(store, now, opts = {}) {
  const storage = fakeStorage();
  const plan = await state.planWorkout(store, data, now, opts.programId ?? null);
  let draft = runSteps(plan, state.startDraft(plan, now, storage), storage, opts);
  if (opts.effort) draft = state.saveDraft({ ...draft, effort: Object.fromEntries(Object.keys(plan.weights).map((id) => [id, opts.effort])) }, storage);
  return { plan, draft, storage, result: await state.finishSession(store, data, draft, now, storage) };
}

// ---- settings ----

test('settings: defaults, then a saved patch merges over them', async () => {
  const store = fresh();
  assert.deepEqual(await state.getSettings(store), state.DEFAULT_SETTINGS);
  await state.saveSettings(store, { note: 'short', equipment: { maxLb: 30 } }, T0);
  const s = await state.getSettings(store);
  assert.equal(s.note, 'short');
  assert.equal(s.sounds, true);
  assert.equal(s.equipment.maxLb, 30);
  assert.equal(s.equipment.handleLb, 7.5);
  assert.deepEqual(s.equipment.platePairs, EQUIPMENT.platePairs);
  await state.saveSettings(store, { restScale: 0.75 }, day(1));
  assert.equal((await state.getSettings(store)).note, 'short');
});

// ---- enrollments ----

test('join keeps others active, re-join resumes, restart resets, unknown program rejected', async () => {
  const store = fresh();
  assert.equal(await state.getActive(store, data), null);
  await state.join(store, data, FBF, T0);
  assert.equal((await state.getActive(store, data)).program.id, FBF);
  await session(store, day(1));
  assert.equal((await state.getActive(store, data)).enrollment.nextWorkoutIndex, 1);

  await state.join(store, data, 'push-pull-strength', day(2));
  const active = (await store.all('enrollments')).filter((e) => e.active);
  assert.deepEqual(active.map((e) => e.id).sort(), [FBF, 'push-pull-strength']);
  assert.equal((await store.get('enrollments', FBF)).sessionsDone, 1);

  await state.join(store, data, FBF, day(3));
  const back = await state.getActive(store, data);
  assert.equal(back.program.id, FBF);
  assert.equal(back.enrollment.nextWorkoutIndex, 1);
  assert.equal(back.enrollment.sessionsDone, 1);
  assert.equal((await store.all('enrollments')).filter((e) => e.active).length, 2);

  await state.restart(store, FBF, day(4));
  const again = await state.getActive(store, data);
  assert.equal(again.enrollment.nextWorkoutIndex, 0);
  assert.equal(again.enrollment.sessionsDone, 0);
  assert.equal((await store.get('enrollments', 'push-pull-strength')).active, true);

  await assert.rejects(() => state.join(store, data, 'nope', T0));
});

test('getActives: most recently used first; getActive is the first', async () => {
  const store = fresh();
  await state.join(store, data, FBF, day(0));
  await state.join(store, data, 'push-pull-strength', day(1));
  assert.deepEqual((await state.getActives(store, data)).map((a) => a.program.id), ['push-pull-strength', FBF]);
  await session(store, day(2), { programId: FBF }); // finishing a session makes FBF the most recently used
  assert.deepEqual((await state.getActives(store, data)).map((a) => a.program.id), [FBF, 'push-pull-strength']);
  assert.equal((await state.getActive(store, data)).program.id, FBF);
  await store.put('enrollments', { id: 'gone', programId: 'gone', active: true, startedAt: day(0) }, day(9));
  assert.equal((await state.getActives(store, data)).length, 2); // a program that no longer exists is left out
});

test('pause keeps progress and leaves getActives; no-op without an enrollment', async () => {
  const store = fresh();
  assert.equal(await state.pause(store, FBF, T0), null);
  assert.equal((await store.all('enrollments')).length, 0);
  await state.join(store, data, FBF, T0);
  await state.join(store, data, 'push-pull-strength', day(1));
  await session(store, day(2), { programId: FBF });
  await state.pause(store, FBF, day(3));
  const e = await store.get('enrollments', FBF);
  assert.deepEqual([e.active, e.sessionsDone], [false, 1]);
  assert.deepEqual((await state.getActives(store, data)).map((a) => a.program.id), ['push-pull-strength']);
  await state.join(store, data, FBF, day(4));
  assert.equal((await store.get('enrollments', FBF)).sessionsDone, 1);
});

// ---- planWorkout ----

test('planWorkout: null with no active program', async () => {
  assert.equal(await state.planWorkout(fresh(), data, T0), null);
});

test('planWorkout: a fresh lifter gets start hints, plates and minutes', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const plan = await state.planWorkout(store, data, T0);
  assert.equal(plan.workout.id, 'a');
  assert.equal(plan.index, 0);
  assert.equal(plan.sessionNumber, 1);
  assert.equal(plan.isLast, false);
  assert.deepEqual(plan.weights['goblet-squat'], { weight: 22.5, source: 'hint', eased: false, plates: [5, 2.5] });
  assert.deepEqual(plan.weights['db-bench-press'], { weight: 15, source: 'hint', eased: false, plates: [2.5, 1.25] });
  assert.deepEqual(plan.weights['jumping-jack'], { weight: null, source: 'none', eased: false, plates: null });
  assert.deepEqual(plan.weights['good-morning'], { weight: null, source: 'none', eased: false, plates: null });
  assert.ok(plan.minutes > 10 && plan.minutes < 90, String(plan.minutes));
  assert.equal(plan.steps.at(-1).kind, 'done');
});

test('planWorkout: restScale shortens rests', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  await state.saveSettings(store, { restScale: 0.75 }, T0);
  const plan = await state.planWorkout(store, data, T0);
  const rests = plan.steps.filter((s) => s.kind === 'rest');
  assert.ok(rests.length > 0);
  // A rest before a plate change is 20 s longer, scaled the same way.
  for (const r of rests) assert.ok([75, 95, 30, 50].map((x) => Math.round(x * 0.75)).includes(r.seconds), String(r.seconds));
});

test('planWorkout: a rest before a plate change is longer and counts in the minutes', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  await store.put('exerciseStates', { id: 'goblet-squat', weight: 20, lastDone: T0 }, T0);
  await store.put('exerciseStates', { id: 'db-bench-press', weight: 20, lastDone: T0 }, T0);
  const same = await state.planWorkout(store, data, T0);
  await store.put('exerciseStates', { id: 'db-bench-press', weight: 15, lastDone: T0 }, T0);
  const diff = await state.planWorkout(store, data, T0);
  const firstRest = (p) => p.steps.find((s) => s.kind === 'rest').seconds;
  assert.equal(firstRest(diff), firstRest(same) + 20);
  const { estimateSeconds } = await import('../src/engine/sequence.js');
  assert.ok(estimateSeconds(diff.steps) > estimateSeconds(same.steps));
});

test('planWorkout: lift order comes from settings and is kept on the draft', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  assert.equal((await state.planWorkout(store, data, T0)).liftOrder, 'alternate');
  await state.saveSettings(store, { liftOrder: 'one' }, T0);
  const plan = await state.planWorkout(store, data, T0);
  assert.equal(plan.liftOrder, 'one');
  const work = plan.steps.filter((s) => s.kind === 'work' && s.blockIndex === 1).map((s) => s.exerciseId);
  assert.equal(plan.workout.blocks[1].type, 'pair');
  assert.equal(work.filter((id, i) => i > 0 && id !== work[i - 1]).length, 1, 'all sets of one lift, then the other');
  const draft = state.startDraft(plan, T0, fakeStorage());
  assert.equal(draft.liftOrder, 'one');
  assert.deepEqual(state.draftSteps(draft, 1, () => null).liftOrder, 'one');
  assert.equal(state.draftSteps({}, 1, () => null).effort, false, 'an old draft keeps its old steps');
});

test('no answer: reaching the top of a rep range raises, a fixed rep count holds, Hard holds', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const { result } = await session(store, day(1));
  assert.ok(result.changes.length > 0);
  const workout = data.programsById[FBF].workouts[0];
  const items = workout.blocks.flatMap((b) => b.items);
  for (const c of result.changes) {
    const [lo, hi] = items.find((it) => it.exerciseId === c.exerciseId).reps;
    const sets = result.session.sets.filter((x) => x.exerciseId === c.exerciseId).length;
    assert.equal(c.change, hi > lo && sets >= 2 ? 'up' : 'hold', c.exerciseId);
  }
  const hard = fresh();
  await state.join(hard, data, FBF, T0);
  const { result: r2 } = await session(hard, day(1), { effort: 'hard' });
  for (const c of r2.changes) assert.equal(c.change, 'hold', c.exerciseId);
});

test('setEffort on the Summary changes the next weight and the saved working weight', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const { result } = await session(store, day(1));
  const id = 'goblet-squat';
  const from = result.changes.find((c) => c.exerciseId === id).from;
  let s = await state.setEffort(store, data, result.session.id, id, 'easy', day(1));
  assert.equal(s.effort[id], 'easy');
  assert.equal(s.changes.find((c) => c.exerciseId === id).to, stepUp(from, EQUIPMENT));
  assert.equal((await store.get('exerciseStates', id)).weight, stepUp(from, EQUIPMENT));
  s = await state.setEffort(store, data, result.session.id, id, 'hard', day(1));
  assert.equal(s.changes.find((c) => c.exerciseId === id).change, 'hold');
  assert.equal((await store.get('exerciseStates', id)).weight, from);
});

test('lastReps: the newest session that has the exercise, warm-ups and deleted sessions left out', () => {
  const set = (exerciseId, reps, warm) => ({ exerciseId, reps, ...(warm ? { warm } : {}) });

test('lastSets: reps and weight per set from the newest session; lastChange: the newest recorded change', () => {
  const set = (exerciseId, reps, weight, warm) => ({ exerciseId, reps, weight, ...(warm ? { warm } : {}) });
  const ch = (exerciseId, to) => ({ exerciseId, from: 10, to, change: 'up', reason: 'r' });
  const sessions = [
    { date: day(1), sets: [set('a', 10, 20)], changes: [ch('a', 1)] },
    { date: day(3), sets: [set('a', 5, 5, true), set('a', 8, 20), set('a', 7, 22.5), set('b', 12)], changes: [ch('a', 2)] },
    { date: day(5), sets: [set('a', 3, 30)], changes: [ch('a', 3)], deleted: true },
    { date: day(4), sets: [set('b', 6, 8)], changes: [ch('b', 4)] },
  ];
  assert.deepEqual(state.lastSets(sessions, 'a'), [{ reps: 8, weight: 20 }, { reps: 7, weight: 22.5 }]);
  assert.deepEqual(state.lastSets(sessions, 'b'), [{ reps: 6, weight: 8 }]);
  assert.deepEqual(state.lastSets(sessions, 'c'), []);
  assert.equal(state.lastChange(sessions, 'a').to, 2);
  assert.equal(state.lastChange(sessions, 'a').date, day(3));
  assert.equal(state.lastChange(sessions, 'b').to, 4);
  assert.equal(state.lastChange(sessions, 'c'), null);
});
  const sessions = [
    { date: day(1), sets: [set('a', 10), set('a', 9)] },
    { date: day(3), sets: [set('a', 5, true), set('a', 8), set('a', 7), set('b', 12)] },
    { date: day(5), sets: [set('a', 3)], deleted: true },
    { date: day(4), sets: [set('b', 6)] },
  ];
  assert.deepEqual(state.lastReps(sessions, 'a'), [8, 7]);
  assert.deepEqual(state.lastReps(sessions, 'b'), [6]);
  assert.deepEqual(state.lastReps(sessions, 'c'), []);
});

test('planWorkout: history is used; a similar exercise informs an untrained one', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  await store.put('exerciseStates', { id: 'goblet-squat', weight: 25, lastDone: day(0) }, T0);
  // one-arm-row has no state; bent-over-row is pull but pair, so it must not count as similar.
  await store.put('exerciseStates', { id: 'bent-over-row', weight: 40, lastDone: day(0) }, T0);
  // db-deadlift is a pair hinge like db-romanian-deadlift.
  await store.put('exerciseStates', { id: 'db-deadlift', weight: 30, lastDone: day(0) }, T0);
  const plan = await state.planWorkout(store, data, day(3));
  assert.deepEqual(plan.weights['goblet-squat'], { weight: 25, source: 'history', eased: false, plates: [5, 2.5, 1.25] });
  assert.equal(plan.weights['one-arm-row'].source, 'hint');
  assert.deepEqual(plan.weights['db-romanian-deadlift'], { weight: 22.5, source: 'similar', eased: false, plates: [5, 2.5] });
});

test('planWorkout: after a 20-day gap the weight is eased', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  await store.put('exerciseStates', { id: 'goblet-squat', weight: 25, lastDone: day(0) }, T0);
  const plan = await state.planWorkout(store, data, day(20));
  assert.deepEqual(plan.weights['goblet-squat'], { weight: 22.5, source: 'history', eased: true, plates: [5, 2.5] });
});

// A one-workout program around a weighted exercise with no start hint, plus a loadFactor item.
function fixture() {
  const exercises = [...realExercises, {
    id: 'mystery-carry', name: 'Mystery carry', pattern: 'carry', compound: true, sides: 1, loadType: 'pair',
    equipment: ['dumbbells'], intro: 'Walk.', tip: 'Stand tall.', cues: ['a', 'b', 'c', 'd'], startHint: null,
  }];
  const program = {
    id: 'fixture', name: 'Fixture', summary: '', pattern: 'full-body', level: 1, sessions: 2,
    workouts: [{ id: 'x', name: 'X', focus: 'full', blocks: [
      { type: 'pair', rounds: 2, restSec: 60, items: [
        { exerciseId: 'mystery-carry', reps: [8, 12] },
        { exerciseId: 'goblet-squat', reps: [8, 12], loadFactor: 0.8 },
      ] },
    ] }],
  };
  return makeData(exercises, [...realPrograms, program]);
}

test('planWorkout: an unhinted weighted exercise asks; loadFactor scales and snaps down', async () => {
  const fx = fixture();
  const store = fresh();
  await state.join(store, fx, 'fixture', T0);
  let plan = await state.planWorkout(store, fx, T0);
  assert.deepEqual(plan.weights['mystery-carry'], { weight: null, source: 'ask', eased: false, plates: null });
  // hint 22.5 x 0.8 = 18
  assert.deepEqual(plan.weights['goblet-squat'], { weight: 17.5, source: 'hint', eased: false, plates: [5] });
  await store.put('exerciseStates', { id: 'goblet-squat', weight: 30, lastDone: T0 }, T0);
  plan = await state.planWorkout(store, fx, day(1));
  assert.equal(plan.weights['goblet-squat'].weight, 22.5); // 30 x 0.8 = 24
});

// ---- sessions ----

test('a full session answered Easy raises weights and advances the workout', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const { plan, draft, storage, result } = await session(store, day(1), { effort: 'easy' });
  assert.equal(result.session.effort['goblet-squat'], 'easy');
  assert.equal(result.session.id, draft.id);
  assert.equal(storage.m.size, 0, 'draft cleared');
  for (const id of ['goblet-squat', 'db-bench-press', 'db-romanian-deadlift', 'one-arm-row']) {
    const from = plan.weights[id].weight;
    const st = await store.get('exerciseStates', id);
    assert.equal(st.weight, stepUp(from, EQUIPMENT), id);
    assert.equal(st.lastDone, day(1));
    const ch = result.changes.find((c) => c.exerciseId === id);
    assert.deepEqual([ch.from, ch.to, ch.change], [from, st.weight, 'up']);
  }
  assert.equal(await store.get('exerciseStates', 'cat-cow'), null, 'no state for bodyweight/timed');
  const { enrollment } = await state.getActive(store, data);
  assert.deepEqual([enrollment.nextWorkoutIndex, enrollment.sessionsDone], [1, 1]);
  assert.equal((await state.planWorkout(store, data, day(2))).workout.id, 'b');
});

test('finishing the same draft twice changes nothing', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const { draft, result } = await session(store, day(1));
  const before = await store.exportAll(T0);
  const again = await state.finishSession(store, data, draft, day(2), fakeStorage());
  assert.deepEqual(await store.exportAll(T0), before);
  assert.deepEqual(again.changes, result.changes);
  assert.deepEqual(again.bests, result.bests);
  assert.equal((await store.all('sessions')).length, 1);
});

test('an exercise with no logged sets keeps its state', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const kept = await store.put('exerciseStates', { id: 'one-arm-row', weight: 20, lastDone: T0 }, T0);
  const { result } = await session(store, day(1), { skip: (id) => id === 'one-arm-row' });
  assert.deepEqual(await store.get('exerciseStates', 'one-arm-row'), kept);
  assert.ok(!result.changes.some((c) => c.exerciseId === 'one-arm-row'));
});

test('mixed weights: progression starts from the weight used most (ties: heavier)', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  // goblet squat sets 1-2 at 20, set 3 at 15; bench: 10, 12.5, then only 2 sets logged -> tie -> 12.5
  const w = { 'goblet-squat': [20, 20, 15], 'db-bench-press': [10, 12.5] };
  const seen = {};
  const { result } = await session(store, day(1), {
    effort: 'easy',
    skip: (id) => id === 'db-bench-press' && (seen[id] ?? 0) >= 2,
    weightOf: (id, s) => {
      if (!w[id]) return null;
      seen[id] = (seen[id] ?? 0) + 1;
      return w[id][s.set - 1];
    },
  });
  const ch = (id) => result.changes.find((c) => c.exerciseId === id);
  assert.deepEqual([ch('goblet-squat').from, ch('goblet-squat').to], [20, 22.5]);
  assert.deepEqual([ch('db-bench-press').from, ch('db-bench-press').to], [12.5, 15]);
});

test('reps short of the range lower the weight; mid-range holds', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const { plan, result } = await session(store, day(1), {
    reps: (s) => (s.exerciseId === 'goblet-squat' ? 5 : s.exerciseId === 'db-bench-press' ? 9 : s.reps?.[1] ?? null),
  });
  const ch = (id) => result.changes.find((c) => c.exerciseId === id);
  assert.equal(ch('goblet-squat').change, 'down');
  assert.equal(ch('goblet-squat').to, plan.weights['goblet-squat'].weight - 2.5);
  assert.equal(ch('db-bench-press').change, 'hold');
});

test('bests: new personal bests compared with earlier sessions only', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const first = await session(store, day(1));
  assert.ok(first.result.bests.some((b) => b.exerciseId === 'goblet-squat' && b.weight === 22.5 && b.reps === 10));
  assert.ok(!first.result.bests.some((b) => b.exerciseId === 'cat-cow'));
  // Same weights and fewer reps on A again: no new best for goblet squat.
  await state.restart(store, FBF, day(2));
  const again = await session(store, day(3), { weightOf: () => 22.5, reps: (s) => (s.reps ? 9 : null) });
  assert.ok(!again.result.bests.some((b) => b.exerciseId === 'goblet-squat'));
  // Heavier: a best.
  await state.restart(store, FBF, day(4));
  const heavier = await session(store, day(5), { weightOf: (id) => (id === 'goblet-squat' ? 25 : null) });
  assert.deepEqual(heavier.result.bests, [{ exerciseId: 'goblet-squat', weight: 25, reps: 10 }]);
});

// ---- draft ----

test('draft: start, log, load, clear with a fake storage', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const storage = fakeStorage();
  const plan = await state.planWorkout(store, data, T0);
  assert.equal(state.loadDraft(storage), null);
  const draft = state.startDraft(plan, T0, storage);
  assert.equal(draft.programId, FBF);
  assert.equal(draft.workoutId, 'a');
  assert.equal(draft.stepIndex, 0);
  assert.deepEqual(state.loadDraft(storage), draft);
  const logged = state.logSet(draft, { exerciseId: 'goblet-squat', reps: 10, weight: 15, plannedReps: 12, plannedWeight: 15 }, storage);
  assert.equal(draft.sets.length, 0, 'logSet does not mutate');
  assert.equal(state.loadDraft(storage).sets.length, 1);
  state.saveDraft({ ...logged, stepIndex: 7 }, storage);
  assert.equal(state.loadDraft(storage).stepIndex, 7);
  state.clearDraft(storage);
  assert.equal(state.loadDraft(storage), null);
  storage.setItem('longhaul.draft', '{broken');
  assert.equal(state.loadDraft(storage), null);
  assert.equal(state.loadDraft(null), null);
});

// ---- starting weights ----

const startFile = (weights) => ({ app: 'longhaul-start', version: 1, weights });

test('importStartingWeights: sets snapped weights, reports unknown ids, keeps trained state', async () => {
  const store = fresh();
  const trained = await store.put('exerciseStates', { id: 'db-curl', weight: 12.5, lastDone: T0 }, T0);
  const res = await state.importStartingWeights(store, data, startFile({ 'goblet-squat': 21, 'one-arm-row': 25, 'db-curl': 30, 'no-such-lift': 10, 'cat-cow': 5 }), T0);
  assert.deepEqual(res.set, [{ exerciseId: 'goblet-squat', weight: 20 }, { exerciseId: 'one-arm-row', weight: 25 }]);
  assert.deepEqual(res.unknown, ['no-such-lift', 'cat-cow']);
  assert.deepEqual(res.kept, ['db-curl']);
  assert.deepEqual(await store.get('exerciseStates', 'db-curl'), trained);
  assert.deepEqual(await store.get('exerciseStates', 'goblet-squat'), { id: 'goblet-squat', weight: 20, lastDone: null, updatedAt: T0 });
  await state.join(store, data, FBF, T0);
  assert.deepEqual((await state.planWorkout(store, data, T0)).weights['goblet-squat'].source, 'history');
});

test('importStartingWeights: a malformed file throws a plain message and writes nothing', async () => {
  const store = fresh();
  const bad = [null, 'text', { app: 'other', version: 1, weights: {} }, { app: 'longhaul-start', version: 2, weights: {} },
    { app: 'longhaul-start', version: 1 }, { app: 'longhaul-start', version: 1, weights: [] },
    startFile({ 'goblet-squat': 20, 'one-arm-row': 'heavy' }), startFile({ 'goblet-squat': -5 })];
  for (const file of bad) {
    await assert.rejects(state.importStartingWeights(store, data, file, T0), (e) => e instanceof Error && /file/.test(e.message));
  }
  assert.deepEqual(await store.all('exerciseStates'), []);
});

// ---- a longer run ----

test('six sessions of full-body-foundation: order a,b,c,a,b,c and one step up per repeat', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const order = [];
  const lifted = {};
  for (let n = 1; n <= 6; n++) {
    const { plan } = await session(store, day(n * 2), { effort: 'easy' });
    order.push(plan.workout.id);
    assert.equal(plan.sessionNumber, n);
    for (const [id, w] of Object.entries(plan.weights)) {
      if (w.weight == null) continue;
      if (lifted[id] != null) {
        assert.equal(w.source, 'history', id);
        assert.equal(w.weight, stepUp(lifted[id], EQUIPMENT), `${id} in session ${n}`);
      }
      lifted[id] = w.weight;
    }
  }
  assert.deepEqual(order, ['a', 'b', 'c', 'a', 'b', 'c']);
  assert.equal((await store.all('sessions')).length, 6);
  assert.equal((await state.getActive(store, data)).enrollment.sessionsDone, 6);
});

test('a light day (loadFactor) uses a lighter weight and leaves the working weight alone', async () => {
  const item = (id, extra = {}) => ({ exerciseId: id, reps: [6, 8], ...extra });
  const wk = (id, extra) => ({ id, name: id, focus: id, blocks: [
    { type: 'warmup', rounds: 1, restSec: 0, items: [{ exerciseId: 'cat-cow', seconds: 30 }] },
    { type: 'straight', rounds: 2, restSec: 60, items: [item('goblet-squat', extra)] },
    { type: 'cooldown', rounds: 1, restSec: 0, items: [{ exerciseId: 'childs-pose', seconds: 30 }] }] });
  const prog = { id: 'hl', name: 'HL', summary: 's', pattern: 'heavy-light', level: 1, sessions: 4, workouts: [wk('heavy'), wk('light', { loadFactor: 0.8 })] };
  const d = makeData(realExercises, [prog]);
  const store = fresh();
  await state.join(store, d, 'hl', T0);
  const run = async (now) => {
    const storage = fakeStorage();
    const plan = await state.planWorkout(store, d, now);
    const draft = runSteps(plan, state.startDraft(plan, now, storage), storage, { reps: () => 6 });
    await state.finishSession(store, d, draft, now, storage);
    return plan.weights['goblet-squat'].weight;
  };
  const heavy = await run(day(1));
  const light = await run(day(3));
  assert.ok(light < heavy, `${light} < ${heavy}`);
  assert.equal((await store.get('exerciseStates', 'goblet-squat')).weight, heavy);
});

// ---- program progress across switches and completions ----

test('programs run side by side: finishing a session advances only its own program', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  await state.join(store, data, 'push-pull-strength', day(1));
  assert.equal((await state.planWorkout(store, data, day(2), FBF)).program.id, FBF);
  assert.equal((await state.planWorkout(store, data, day(2), 'push-pull-strength')).program.id, 'push-pull-strength');
  await session(store, day(3), { programId: FBF });
  await session(store, day(4), { programId: 'push-pull-strength' });
  await session(store, day(5), { programId: 'push-pull-strength' });
  const fbf = await store.get('enrollments', FBF);
  const pps = await store.get('enrollments', 'push-pull-strength');
  assert.deepEqual([fbf.active, fbf.sessionsDone, fbf.nextWorkoutIndex], [true, 1, 1]);
  assert.deepEqual([pps.active, pps.sessionsDone], [true, 2]);
  assert.equal((await state.planWorkout(store, data, day(6), FBF)).sessionNumber, 2);
});

test('planWorkout with a program id: null for a paused or unknown program', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  await state.join(store, data, 'push-pull-strength', day(1));
  await state.pause(store, FBF, day(2));
  assert.equal(await state.planWorkout(store, data, day(3), FBF), null);
  assert.equal(await state.planWorkout(store, data, day(3), 'nope'), null);
  assert.equal((await state.planWorkout(store, data, day(3))).program.id, 'push-pull-strength');
});

test('finishing the last session records the completion; restart keeps it', async () => {
  const store = fresh();
  const program = data.programsById[FBF];
  await state.join(store, data, FBF, T0);
  await store.put('enrollments', { ...(await store.get('enrollments', FBF)), sessionsDone: program.sessions - 1 }, T0);
  const { result } = await session(store, day(1));
  assert.equal(result.session.programComplete, true);
  const e = await store.get('enrollments', FBF);
  assert.deepEqual([e.sessionsDone, e.completions, e.lastCompletedAt, typeof e.updatedAt], [program.sessions, 1, day(1), 'string']);
  await state.restart(store, FBF, day(2));
  const again = await store.get('enrollments', FBF);
  assert.deepEqual([again.sessionsDone, again.completions, again.active], [0, 1, true]);
  const next = await session(store, day(3));
  assert.equal(next.result.session.programComplete, undefined);
});

// ---- swaps ----

const swapPlan = async (store, remembered, day0 = day(1)) => {
  await state.join(store, data, FBF, T0);
  await store.put('enrollments', { ...(await store.get('enrollments', FBF)), swaps: remembered, keep: 'me' }, T0);
  return state.planWorkout(store, data, day0, FBF);
};
const firstLift = (plan) => plan.workout.blocks.flatMap((b, bi) => b.items.map((it) => ({ ...it, bi }))).find((it) => data.exercisesById[it.exerciseId]?.loadType === 'pair' || data.exercisesById[it.exerciseId]?.loadType === 'single');

test('planWorkout applies a remembered swap, with its weight, and reports it in draft form', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const base = await state.planWorkout(store, data, day(1), FBF);
  const orig = firstLift(base);
  const target = data.exercises.find((x) => x.loadType === data.exercisesById[orig.exerciseId].loadType && !x.retired && x.id !== orig.exerciseId
    && !base.workout.blocks.flatMap((b) => b.items).some((it) => it.exerciseId === x.id));
  const plan = await swapPlan(fresh(), { [`${base.workout.id}:${orig.exerciseId}`]: target.id });
  assert.equal(plan.workout.blocks[orig.bi].items.some((it) => it.exerciseId === target.id), true);
  assert.equal(plan.workout.blocks[orig.bi].items.some((it) => it.exerciseId === orig.exerciseId), false);
  assert.ok(plan.weights[target.id]);
  assert.equal(plan.weights[orig.exerciseId], undefined);
  assert.equal(plan.swaps[`${orig.bi}:${orig.exerciseId}`], target.id);
  const draft = state.startDraft(plan, T0, fakeStorage());
  assert.deepEqual(draft.swaps, plan.swaps);
});

test('planWorkout ignores a remembered swap to a missing or retired exercise', async () => {
  const base = await state.planWorkout((await (async () => { const s = fresh(); await state.join(s, data, FBF, T0); return s; })()), data, day(1), FBF);
  const orig = firstLift(base);
  const key = `${base.workout.id}:${orig.exerciseId}`;
  const retiredData = makeData(realExercises.map((x) => (x.id === realExercises.find((y) => y.id !== orig.exerciseId && y.loadType === 'pair').id ? { ...x, retired: true } : x)));
  const retiredId = retiredData.exercises.find((x) => x.retired).id;
  for (const target of ['no-such-exercise', retiredId]) {
    const store = fresh();
    await state.join(store, retiredData, FBF, T0);
    await store.put('enrollments', { ...(await store.get('enrollments', FBF)), swaps: { [key]: target } }, T0);
    const plan = await state.planWorkout(store, retiredData, day(1), FBF);
    assert.deepEqual(plan.swaps, {});
    assert.equal(plan.workout.blocks[orig.bi].items.some((it) => it.exerciseId === orig.exerciseId), true);
  }
});

test('rememberSwap keeps other enrollment fields, forgets a swap back to the original, and survives a finished session', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const base = await state.planWorkout(store, data, day(1), FBF);
  const orig = firstLift(base);
  const target = data.exercises.find((x) => x.loadType === data.exercisesById[orig.exerciseId].loadType && !x.retired && x.id !== orig.exerciseId);
  await state.rememberSwap(store, FBF, base.workout.id, orig.exerciseId, target.id, day(1));
  let e = await store.get('enrollments', FBF);
  assert.equal(e.swaps[`${base.workout.id}:${orig.exerciseId}`], target.id);
  assert.equal(e.programId, FBF);
  await session(store, day(2));
  e = await store.get('enrollments', FBF);
  assert.equal(Object.values(e.swaps)[0], target.id);
  await state.rememberSwap(store, FBF, base.workout.id, orig.exerciseId, orig.exerciseId, day(3));
  assert.deepEqual((await store.get('enrollments', FBF)).swaps, {});
  assert.equal(await state.rememberSwap(store, 'nope', 'w', 'a', 'b', day(3)), null);
});

test('planExerciseWeight uses the same rules as planWorkout', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const plan = await state.planWorkout(store, data, day(1), FBF);
  const orig = firstLift(plan);
  assert.deepEqual(await state.planExerciseWeight(store, data, orig.exerciseId, orig.loadFactor, day(1)), plan.weights[orig.exerciseId]);
});

test('finishing a swapped workout moves the swapped lift\'s weight on, not the original', async () => {
  const store = fresh();
  await state.join(store, data, FBF, T0);
  const base = await state.planWorkout(store, data, day(1), FBF);
  const orig = firstLift(base);
  const target = data.exercises.find((x) => x.loadType === data.exercisesById[orig.exerciseId].loadType && !x.retired && x.id !== orig.exerciseId
    && !base.workout.blocks.flatMap((b) => b.items).some((it) => it.exerciseId === x.id));
  await state.rememberSwap(store, FBF, base.workout.id, orig.exerciseId, target.id, day(1));
  const { result } = await session(store, day(2));
  assert.ok((await store.get('exerciseStates', target.id)));
  assert.ok(!(await store.get('exerciseStates', orig.exerciseId)));
  assert.equal(result.session.swaps[`${orig.bi}:${orig.exerciseId}`], target.id);
});

// ---- one lift in two programs ----

function twoPrograms() {
  const wk = (reps) => ({ id: 'w', name: 'W', focus: 'w', blocks: [
    { type: 'warmup', rounds: 1, restSec: 0, items: [{ exerciseId: 'cat-cow', seconds: 30 }] },
    { type: 'straight', rounds: 2, restSec: 60, items: [{ exerciseId: 'goblet-squat', reps }] },
    { type: 'cooldown', rounds: 1, restSec: 0, items: [{ exerciseId: 'childs-pose', seconds: 30 }] }] });
  const prog = (id, reps) => ({ id, name: id, summary: 's', pattern: 'full-body', level: 1, sessions: 10, workouts: [wk(reps)] });
  return makeData(realExercises, [prog('heavy', [4, 6]), prog('light', [10, 12])]);
}
const runIn = async (store, d, programId, now, reps) => {
  const storage = fakeStorage();
  const plan = await state.planWorkout(store, d, now, programId);
  const draft = runSteps(plan, state.startDraft(plan, now, storage), storage, { reps: () => reps });
  await state.finishSession(store, d, draft, now, storage);
  return plan;
};

test('byProgram: finishing a session in one program moves only that program\'s suggestion', async () => {
  const d = twoPrograms();
  const store = fresh();
  await state.join(store, d, 'heavy', T0);
  await state.join(store, d, 'light', T0);
  await store.put('exerciseStates', { id: 'goblet-squat', weight: 20, lastDone: T0, extra: 'kept' }, T0);
  const first = await runIn(store, d, 'heavy', day(1), 6); // top of 4-6: goes up
  const up = stepUp(first.weights['goblet-squat'].weight, EQUIPMENT);
  const rec = await store.get('exerciseStates', 'goblet-squat');
  assert.equal(rec.weight, up);
  assert.equal(rec.extra, 'kept');
  assert.equal(rec.byProgram.heavy.weight, up);
  assert.equal(rec.byProgram.light, undefined);
  assert.equal((await state.planWorkout(store, d, day(2), 'heavy')).weights['goblet-squat'].weight, up);
  // the light program's first session falls back to the top-level weight
  assert.equal((await state.planWorkout(store, d, day(2), 'light')).weights['goblet-squat'].weight, up);
  // a light session at its own weight (reps below its range: held or down) leaves heavy's suggestion alone
  await runIn(store, d, 'light', day(3), 10);
  const after = await store.get('exerciseStates', 'goblet-squat');
  const heavyNow = (await state.planWorkout(store, d, day(4), 'heavy')).weights['goblet-squat'].weight;
  assert.equal(heavyNow, up);
  assert.equal(after.byProgram.heavy.weight, up);
  assert.ok(after.byProgram.light);
  assert.equal(after.weight, after.byProgram.light.weight, 'top-level is the most recent session anywhere');
});

test('byProgram: the program\'s own weight wins over a newer one from another program', async () => {
  const d = twoPrograms();
  const store = fresh();
  await state.join(store, d, 'heavy', T0);
  await state.join(store, d, 'light', T0);
  await store.put('exerciseStates', { id: 'goblet-squat', weight: 30, lastDone: day(2), byProgram: { heavy: { weight: 20, lastDone: day(1), lastSessionId: 'x' } } }, T0);
  assert.equal((await state.planWorkout(store, d, day(2), 'heavy')).weights['goblet-squat'].weight, 20);
  assert.equal((await state.planWorkout(store, d, day(2), 'light')).weights['goblet-squat'].weight, 30);
  assert.equal((await state.planExerciseWeight(store, d, 'goblet-squat', null, day(2), 'heavy')).weight, 20);
  assert.equal((await state.planExerciseWeight(store, d, 'goblet-squat', null, day(2))).weight, 30);
});

test('byProgram: an old record without it still plans correctly', async () => {
  const d = twoPrograms();
  const store = fresh();
  await state.join(store, d, 'heavy', T0);
  await store.put('exerciseStates', { id: 'goblet-squat', weight: 25, lastDone: day(0) }, T0);
  assert.equal((await state.planWorkout(store, d, day(1), 'heavy')).weights['goblet-squat'].weight, 25);
});

test('lastSets and lastChange with a programId prefer that program and fall back to any', () => {
  const ch = (to) => [{ exerciseId: 'a', from: 1, to, change: 'up', reason: 'r' }];
  const set = (reps, weight) => [{ exerciseId: 'a', reps, weight }];
  const sessions = [
    { programId: 'p', date: day(1), sets: set(5, 30), changes: ch(31) },
    { programId: 'q', date: day(3), sets: set(12, 15), changes: ch(16) },
  ];
  assert.deepEqual(state.lastSets(sessions, 'a', 'p'), [{ reps: 5, weight: 30 }]);
  assert.deepEqual(state.lastSets(sessions, 'a', 'q'), [{ reps: 12, weight: 15 }]);
  assert.deepEqual(state.lastSets(sessions, 'a', 'z'), [{ reps: 12, weight: 15 }], 'no sessions in that program: newest anywhere');
  assert.deepEqual(state.lastSets(sessions, 'a'), [{ reps: 12, weight: 15 }]);
  assert.equal(state.lastChange(sessions, 'a', 'p').to, 31);
  assert.equal(state.lastChange(sessions, 'a', 'z').to, 16);
  assert.equal(state.lastChange(sessions, 'a').to, 16);
});

test('byProgram: deleting a session rebuilds each program\'s weight from its own sessions', async () => {
  const d = twoPrograms();
  const store = fresh();
  await state.join(store, d, 'heavy', T0);
  await state.join(store, d, 'light', T0);
  await store.put('exerciseStates', { id: 'goblet-squat', weight: 20, lastDone: null }, T0);
  await runIn(store, d, 'heavy', day(1), 6);
  const mid = (await store.get('exerciseStates', 'goblet-squat')).byProgram.heavy.weight;
  await runIn(store, d, 'heavy', day(2), 6);
  await runIn(store, d, 'light', day(3), 12);
  const sessions = (await store.all('sessions')).sort((a, b) => a.date.localeCompare(b.date));
  await state.deleteSession(store, d, sessions[1].id, day(4)); // the second heavy session
  const rec = await store.get('exerciseStates', 'goblet-squat');
  assert.equal(rec.byProgram.heavy.weight, mid);
  assert.equal(rec.byProgram.heavy.lastSessionId, sessions[0].id);
  assert.equal(rec.byProgram.light.lastSessionId, sessions[2].id);
  assert.equal(rec.lastSessionId, sessions[2].id);
  await state.deleteSession(store, d, sessions[2].id, day(5)); // the only light session
  const rec2 = await store.get('exerciseStates', 'goblet-squat');
  assert.equal(rec2.byProgram.light, undefined);
  assert.equal(rec2.lastSessionId, sessions[0].id);
});

test('byProgram: importing a starting weight sets only the top-level weight', async () => {
  const d = twoPrograms();
  const store = fresh();
  await state.importStartingWeights(store, d, { app: 'longhaul-start', version: 1, weights: { 'goblet-squat': 25 } }, T0);
  const rec = await store.get('exerciseStates', 'goblet-squat');
  assert.equal(rec.weight, 25);
  assert.equal(rec.byProgram, undefined);
});
