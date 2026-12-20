import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStore, memoryBackend, mergeRecords } from '../src/store.js';
import { stepUp, stepDown } from '../src/engine/loads.js';
import { personalBest } from '../src/engine/progression.js';
import { allTime, exerciseHistory, records } from '../src/engine/stats.js';
import * as state from '../src/state.js';

const dir = new URL('../data/', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, dir)));
const exercises = read('exercises.json').exercises;
const program = read('programs/full-body-foundation.json');
const byId = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
const data = { exercises, exercisesById: byId(exercises), programs: [program], programsById: byId([program]) };
const EQ = state.DEFAULT_SETTINGS.equipment;
const day = (n) => new Date(Date.UTC(2026, 0, 1 + n, 10)).toISOString();
const storage = () => ({ getItem: () => null, setItem() {}, removeItem() {} });
const lifts = (w) => [...new Set(w.blocks.flatMap((b) => b.items).filter((i) => i.reps && ['pair', 'single'].includes(data.exercisesById[i.exerciseId].loadType)).map((i) => i.exerciseId))];

// Logs workout `wi` of the program on day n: every lift gets one set per entry of reps, at weight w,
// and the effort answer given (none by default) for every lift.
async function log(store, id, wi, n, reps, w, effort) {
  const sets = lifts(program.workouts[wi]).flatMap((exerciseId) => reps.map((r) => ({ exerciseId, reps: r, weight: w })));
  const answers = effort ? Object.fromEntries(lifts(program.workouts[wi]).map((x) => [x, effort])) : {};
  const draft = { id, startedAt: day(n), programId: program.id, workoutId: program.workouts[wi].id, sets, effort: answers };
  await state.finishSession(store, data, draft, day(n), storage());
}
const fresh = async () => { const s = createStore(memoryBackend()); await state.join(s, data, program.id, day(0)); return s; };
const snapshot = async (store) => ({
  states: (await store.all('exerciseStates')).map(({ id, weight, lastDone, lastSessionId }) => ({ id, weight, lastDone, lastSessionId })).sort((a, b) => a.id.localeCompare(b.id)),
  sessions: (await store.all('sessions')).map(({ id, sets, changes, bests }) => ({ id, sets, changes, bests })).sort((a, b) => a.id.localeCompare(b.id)),
});

const W1 = 20, W2 = stepUp(20, EQ), W3 = stepUp(W2, EQ);

test('editing a session leaves the same state as logging the edited data in the first place', async () => {
  const live = await fresh();
  await log(live, 's1', 0, 1, [12, 12, 12], W1);
  await log(live, 's2', 0, 3, [12, 12, 12], W2, 'easy'); // answered Easy, so s3 is at W3
  await log(live, 's3', 0, 5, [10, 10, 10], W3);
  // The lifter fixes s2: it was really a hard day at 9 reps.
  const s2 = await live.get('sessions', 's2');
  await state.editSession(live, data, 's2', s2.sets.map((s) => ({ ...s, reps: 9 })), day(6));

  const clean = await fresh();
  await log(clean, 's1', 0, 1, [12, 12, 12], W1);
  await log(clean, 's2', 0, 3, [9, 9, 9], W2, 'easy');
  await log(clean, 's3', 0, 5, [10, 10, 10], W3);
  assert.deepEqual(await snapshot(live), await snapshot(clean));
});

test('editing the latest session changes the weight suggested next time', async () => {
  const store = await fresh();
  await log(store, 's1', 0, 1, [12, 12, 12], W1);
  const id = lifts(program.workouts[0])[0];
  assert.equal((await store.get('exerciseStates', id)).weight, W2, 'every set at the top, no answer: up a step');
  const s1 = await store.get('sessions', 's1');
  await state.editSession(store, data, 's1', s1.sets.map((s) => (s.exerciseId === id ? { ...s, reps: 5 } : s)), day(2));
  assert.equal((await store.get('exerciseStates', id)).weight, stepDown(W1, EQ), 'two or more sets short: down a step');
});

test('an edited session answered Easy still goes up', async () => {
  const store = await fresh();
  await log(store, 's1', 0, 1, [12, 12, 12], W1, 'easy');
  const id = lifts(program.workouts[0])[0];
  assert.equal((await store.get('exerciseStates', id)).weight, W2);
  const s1 = await store.get('sessions', 's1');
  await state.editSession(store, data, 's1', s1.sets.map((s) => (s.exerciseId === id ? { ...s, reps: 10 } : s)), day(2));
  assert.equal((await store.get('exerciseStates', id)).weight, W2);
  assert.equal((await store.get('sessions', 's1')).changes.find((c) => c.exerciseId === id).change, 'up');
});

test('changing the effort answer later (Summary) equals giving it at the time', async () => {
  const live = await fresh();
  await log(live, 's1', 0, 1, [12, 12, 12], W1);
  const id = lifts(program.workouts[0])[0];
  await state.setEffort(live, data, 's1', id, 'easy', day(1));
  assert.equal((await live.get('exerciseStates', id)).weight, W2);
  const clean = await fresh();
  const sets = lifts(program.workouts[0]).flatMap((exerciseId) => [12, 12, 12].map((r) => ({ exerciseId, reps: r, weight: W1 })));
  await state.finishSession(clean, data, { id: 's1', startedAt: day(1), programId: program.id, workoutId: program.workouts[0].id, sets, effort: { [id]: 'easy' } }, day(1), storage());
  assert.deepEqual(await snapshot(live), await snapshot(clean));
  // A later session moved the weight on: changing the old answer leaves the working weight alone.
  await log(live, 's2', 0, 3, [10, 10, 10], W2);
  await state.setEffort(live, data, 's1', id, 'hard', day(4));
  assert.equal((await live.get('exerciseStates', id)).weight, W2);
});

test('deleting a session equals never having logged it, and the program place stays', async () => {
  const live = await fresh();
  await log(live, 's1', 0, 1, [12, 12, 12], W1);
  await log(live, 's2', 1, 3, [12, 12, 12], W1);
  await log(live, 's3', 0, 5, [12, 12, 12], W2); // the test session to delete
  const before = await live.get('enrollments', program.id);
  await state.deleteSession(live, data, 's3', day(6));
  assert.deepEqual(await live.get('enrollments', program.id), before);

  const clean = await fresh();
  await log(clean, 's1', 0, 1, [12, 12, 12], W1);
  await log(clean, 's2', 1, 3, [12, 12, 12], W1);
  assert.deepEqual(await snapshot(live), await snapshot(clean));
  assert.equal(await live.get('sessions', 's3'), null);
});

test('deleting the only session of an exercise removes its weight', async () => {
  const store = await fresh();
  await log(store, 's1', 0, 1, [12, 12, 12], W1);
  await state.deleteSession(store, data, 's1', day(2));
  assert.deepEqual(await store.all('exerciseStates'), []);
});

test('an imported starting weight survives deleting the sessions', async () => {
  const store = await fresh();
  const id = lifts(program.workouts[0])[0];
  await state.importStartingWeights(store, data, { app: 'longhaul-start', version: 1, weights: { [id]: 25 } }, day(0));
  await state.deleteSession(store, data, 'nope', day(1)); // unknown id: nothing happens
  await state.rebuildExercises(store, data, [id], day(1));
  assert.equal((await store.get('exerciseStates', id)).weight, 25);
});

test('records, totals, history and bests all follow an edit and a delete', async () => {
  const store = await fresh();
  await log(store, 's1', 0, 1, [10, 10], W1);
  await log(store, 's2', 0, 3, [10, 10], W3);
  const id = lifts(program.workouts[0])[0];
  const all = () => store.all('sessions');
  assert.equal(personalBest(await all(), id).weight, W3);
  assert.equal((await store.get('sessions', 's2')).bests.length, lifts(program.workouts[0]).length); // new bests

  await state.deleteSession(store, data, 's2', day(4));
  assert.equal(personalBest(await all(), id).weight, W1);
  assert.equal(allTime(await all()).workouts, 1);
  assert.equal(exerciseHistory(await all(), id).length, 1);

  const s1 = await store.get('sessions', 's1');
  await state.editSession(store, data, 's1', s1.sets.filter((s) => s.exerciseId !== id), day(5));
  assert.equal(personalBest(await all(), id), null);
  assert.ok(!records(await all(), exercises).some((r) => r.exerciseId === id));
});

test('a later new-best note is dropped when the earlier session that held the record is edited', async () => {
  const store = await fresh();
  await log(store, 's1', 0, 1, [10, 10], W2);
  await log(store, 's2', 0, 3, [10, 10], W2);
  assert.equal((await store.get('sessions', 's2')).bests.length, 0);
  const s1 = await store.get('sessions', 's1');
  await state.editSession(store, data, 's1', s1.sets.map((s) => ({ ...s, weight: W1 })), day(4));
  assert.equal((await store.get('sessions', 's2')).bests.length, lifts(program.workouts[0]).length);
});

test('a session cannot be edited down to no sets, or edited after it is gone', async () => {
  const store = await fresh();
  await log(store, 's1', 0, 1, [10], W1);
  await assert.rejects(state.editSession(store, data, 's1', [], day(2)), /at least one set/);
  await state.deleteSession(store, data, 's1', day(2));
  await assert.rejects(state.editSession(store, data, 's1', [{ exerciseId: 'x', reps: 1, weight: 1 }], day(3)), /no longer/);
});

test('store: a deleted session stays deleted when an older copy arrives from another device', async () => {
  const a = createStore(memoryBackend());
  const b = createStore(memoryBackend());
  await a.put('sessions', { id: 's1', sets: [] }, day(1));
  await b.importMerge(await a.exportAll(day(1)));
  assert.ok(await b.get('sessions', 's1'));
  await a.remove('sessions', 's1', day(2));
  await b.importMerge(await a.exportAll(day(2)));
  assert.equal(await b.get('sessions', 's1'), null);
  await b.importMerge({ app: 'longhaul', version: 1, tables: { sessions: [{ id: 's1', sets: [], updatedAt: day(1) }] } });
  assert.equal(await b.get('sessions', 's1'), null);
  assert.equal(mergeRecords([{ id: 's1', updatedAt: day(2), deleted: true }], [{ id: 's1', updatedAt: day(1) }]).merged[0].deleted, true);
});
