import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createStore, memoryBackend } from '../src/store.js';
import * as state from '../src/state.js';
import {
  EFFORT_CHOICES, suggestion, shortHint, logPlan, startReps, slotValues, currentWeight, toggleSlot, editSlot, setRounds,
  entryDone, progress, setsFromLog, adoptDraft,
} from '../src/engine/log.js';

const exercises = {
  cat: { id: 'cat', sides: 1, loadType: 'timed' },
  bird: { id: 'bird', sides: 2, loadType: 'bodyweight' },
  squat: { id: 'squat', sides: 1, loadType: 'pair' },
  press: { id: 'press', sides: 1, loadType: 'single' },
  row: { id: 'row', sides: 2, loadType: 'single' },
  plank: { id: 'plank', sides: 1, loadType: 'timed' },
  pushup: { id: 'pushup', sides: 1, loadType: 'bodyweight' },
};
const R = [8, 12];
const workout = {
  id: 'w',
  blocks: [
    { type: 'warmup', rounds: 1, restSec: 0, items: [{ exerciseId: 'cat', seconds: 45 }, { exerciseId: 'bird', reps: [8, 8] }] },
    { type: 'pair', rounds: 3, restSec: 60, items: [{ exerciseId: 'squat', reps: R, tempo: '3-1-1' }, { exerciseId: 'row', reps: R, loadFactor: 0.8 }] },
    { type: 'straight', rounds: 2, restSec: 90, items: [{ exerciseId: 'press', reps: R }] },
    { type: 'emom', rounds: 10, restSec: 0, items: [{ exerciseId: 'squat', reps: [6, 6] }, { exerciseId: 'press', reps: [6, 6] }, { exerciseId: 'pushup', reps: [6, 6] }] },
    { type: 'rounds', rounds: 8, restSec: 60, items: [{ exerciseId: 'squat', reps: [8, 8] }, { exerciseId: 'plank', seconds: 30 }] },
    { type: 'cooldown', rounds: 1, restSec: 0, items: [{ exerciseId: 'cat', seconds: 30 }] },
  ],
};
const sections = logPlan(workout, exercises);
const entry = (b, id) => sections[b].entries.find((e) => e.exerciseId === id);
const draft0 = { id: 'd', weights: { squat: { weight: 20 }, press: { weight: 15 } }, effort: {}, sets: [] };
const fresh = () => adoptDraft(draft0, sections);

test('logPlan titles: Stretches for all-mobility blocks, Moves with nothing weighted, Lifts otherwise', () => {
  const ex = { ...exercises, dog: { id: 'dog', pattern: 'mobility', sides: 1, loadType: 'timed' }, twist: { id: 'twist', pattern: 'mobility', sides: 2, loadType: 'timed' },
    plank2: { id: 'plank2', pattern: 'core', sides: 1, loadType: 'timed' }, burpee: { id: 'burpee', pattern: 'power', sides: 1, loadType: 'bodyweight' } };
  const blk = (type, ...ids) => ({ type, rounds: 2, restSec: 0, items: ids.map((exerciseId) => ({ exerciseId, seconds: 30 })) });
  const titles = logPlan({ id: 'w', blocks: [blk('pair', 'dog', 'twist'), blk('straight', 'dog'), blk('pair', 'burpee', 'plank2'), blk('straight', 'dog', 'burpee'), blk('pair', 'dog', 'squat')] }, ex).map((s) => s.title);
  assert.deepEqual(titles, ['Stretches', 'Stretches', 'Moves', 'Moves', 'Lifts']);
});

test('logPlan: restSec 0 is kept, so the screen shows no rest note', () => {
  assert.equal(sections[0].restSec, 0);
  assert.equal(sections[1].restSec, 60);
});

test('EFFORT_CHOICES', () => {
  assert.deepEqual(EFFORT_CHOICES.map((c) => c[0]), ['easy', 'right', 'hard']);
});

test('logPlan: titles, minutes, rest', () => {
  assert.deepEqual(sections.map((s) => s.title), ['Warm-up', 'Lifts', 'Lifts', 'Every minute, 10 min', 'Rounds, 8 min', 'Cool-down']);
  assert.deepEqual(sections.map((s) => s.minutes), [null, null, null, 10, 8, null]);
  assert.deepEqual(sections.map((s) => s.restSec), [0, 60, 90, 0, 60, 0]);
  assert.equal(sections[3].blockIndex, 3);
});

test('logPlan: slot counts per block type', () => {
  assert.deepEqual(sections[0].entries.map((e) => e.slots.length), [1, 1]);
  assert.deepEqual(sections[1].entries.map((e) => e.slots.length), [3, 3]);
  assert.deepEqual(sections[2].entries.map((e) => e.slots.length), [2]);
  assert.deepEqual(sections[3].entries.map((e) => e.slots.length), [4, 3, 3]);
  assert.deepEqual(sections[4].entries.map((e) => e.slots), [[], []]);
  assert.deepEqual(sections[5].entries[0].slots, ['b5:cat:1']);
  assert.deepEqual(entry(1, 'squat').slots, ['b1:squat:1', 'b1:squat:2', 'b1:squat:3']);
});

test('logPlan: entry fields', () => {
  const sq = entry(1, 'squat');
  assert.deepEqual([sq.reps, sq.seconds, sq.tempo, sq.loadFactor, sq.perSide, sq.warm, sq.weighted], [R, null, '3-1-1', null, false, false, true]);
  const bird = entry(0, 'bird');
  assert.deepEqual([bird.perSide, bird.warm, bird.weighted], [true, true, false]);
  const hold = entry(0, 'cat');
  assert.deepEqual([hold.reps, hold.seconds], [null, 45]);
  assert.equal(entry(1, 'row').loadFactor, 0.8);
});

test('logPlan: asks only for weighted lifts with reps, no loadFactor, not warm', () => {
  assert.equal(entry(1, 'squat').asks, true);
  assert.equal(entry(1, 'row').asks, false); // loadFactor
  assert.equal(entry(0, 'bird').asks, false); // not weighted
  assert.equal(entry(0, 'cat').asks, false);
  const w = { id: 'x', blocks: [{ type: 'warmup', items: [{ exerciseId: 'squat', reps: [5, 5] }] }, { type: 'straight', items: [{ exerciseId: 'plank', seconds: 30 }] }] };
  const s = logPlan(w, exercises);
  assert.equal(s[0].entries[0].asks, false); // warm
  assert.equal(s[1].entries[0].slots.length, 1); // rounds missing: 1 slot
  assert.equal(s[1].restSec, 0);
});

test('logPlan: unknown exercise and block type throw', () => {
  assert.throws(() => logPlan({ blocks: [{ type: 'straight', rounds: 1, items: [{ exerciseId: 'nope', reps: R }] }] }, exercises), /Unknown exercise: nope/);
  assert.throws(() => logPlan({ blocks: [{ type: 'weird', rounds: 1, items: [] }] }, exercises), /Unknown block type: weird/);
});

test('startReps: history, cap, heavier weight, and none', () => {
  const L = [{ reps: 10, weight: 20 }, { reps: 9, weight: 20 }];
  assert.equal(startReps(R, 1), 8);
  assert.equal(startReps(R, 2, []), 8);
  assert.equal(startReps(R, 1, L, 20), 10);
  assert.equal(startReps(R, 2, L, 20), 9);
  assert.equal(startReps(R, 3, L, 20), 9); // past the history: the last set
  assert.equal(startReps(R, 1, [{ reps: 20, weight: 20 }], 20), 12); // capped
  assert.equal(startReps(R, 1, L, 17.5), 10); // lighter than last time: history holds
  assert.equal(startReps(R, 1, L, 22.5), 8); // heavier than last time: the bottom of the range
  assert.equal(startReps(R, 1, [{ reps: 10, weight: null }], 22.5), 10); // no weight on record
  assert.equal(startReps(R, 1, L, null), 10);
  assert.equal(startReps(null, 1, [{ reps: 5, weight: 20 }]), null);
});

test('currentWeight: override, then plan, then null', () => {
  assert.equal(currentWeight({ weights: { a: { weight: 10 } }, overrides: { a: 12 } }, 'a'), 12);
  assert.equal(currentWeight({ weights: { a: { weight: 10 } } }, 'a'), 10);
  assert.equal(currentWeight({ weights: { a: { weight: null } } }, 'a'), null);
  assert.equal(currentWeight({}, 'a'), null);
});

test('slotValues: defaults, holds, bodyweight, logged and edited win', () => {
  const sq = entry(1, 'squat');
  const d = fresh();
  assert.deepEqual(slotValues(sq, sq.slots[0], d), { reps: 8, weight: 20, done: false });
  assert.deepEqual(slotValues(sq, sq.slots[1], d, [10, 9, 8].map((r) => ({ reps: r, weight: 20 }))), { reps: 9, weight: 20, done: false });
  assert.deepEqual(slotValues(entry(0, 'cat'), 'b0:cat:1', d), { reps: null, weight: null, done: false });
  assert.deepEqual(slotValues(entry(0, 'bird'), 'b0:bird:1', d), { reps: 8, weight: null, done: false });
  const e = { ...d, edits: { [sq.slots[0]]: { reps: 5 } } };
  assert.equal(slotValues(sq, sq.slots[0], e).reps, 5);
  const l = { ...e, log: { [sq.slots[0]]: { reps: 7, weight: 25 } } };
  assert.deepEqual(slotValues(sq, sq.slots[0], l), { reps: 7, weight: 25, done: true });
});

test('toggleSlot: on logs the row values, off restores the row; no mutation', () => {
  const L10 = [{ reps: 10, weight: 20 }];
  const sq = entry(1, 'squat');
  const d = fresh();
  const frozen = JSON.stringify(d);
  const on = toggleSlot(d, sq, sq.slots[0], L10);
  assert.equal(JSON.stringify(d), frozen);
  assert.deepEqual(on.log[sq.slots[0]], { reps: 10, weight: 20 });
  assert.equal(slotValues(sq, sq.slots[0], on, L10).done, true);
  const off = toggleSlot(on, sq, sq.slots[0], L10);
  assert.equal(off.log[sq.slots[0]], undefined);
  assert.deepEqual(slotValues(sq, sq.slots[0], off, L10), { reps: 10, weight: 20, done: false });
  assert.deepEqual(off.edits[sq.slots[0]], { reps: 10, weight: 20 });
});

test('editSlot: edits an unlogged row, a logged row, floors reps at 0', () => {
  const sq = entry(1, 'squat');
  const [s1] = sq.slots;
  const d = fresh();
  const a = editSlot(d, sq, s1, { reps: -3 });
  assert.equal(a.edits[s1].reps, 0);
  assert.equal(a.log[s1], undefined);
  const on = toggleSlot(d, sq, s1);
  const b = editSlot(on, sq, s1, { reps: 11 });
  assert.equal(b.log[s1].reps, 11);
  assert.equal(b.log[s1].weight, 20);
  assert.equal(on.log[s1].reps, 8); // input untouched
});

test('editSlot: weight carries to later sets but never rewrites a logged set', () => {
  const sq = entry(1, 'squat');
  const [s1, s2, s3] = sq.slots;
  let d = toggleSlot(fresh(), sq, s1); // logged at 20
  d = editSlot(d, sq, s2, { weight: 25 });
  assert.equal(d.overrides.squat, 25);
  assert.equal(slotValues(sq, s1, d).weight, 20);
  assert.equal(slotValues(sq, s2, d).weight, 25);
  assert.equal(slotValues(sq, s3, d).weight, 25);
  d = editSlot(d, sq, s3, { weight: 30 });
  assert.equal(slotValues(sq, s2, d).weight, 25); // s2 keeps its own edit
  assert.equal(slotValues(sq, s3, d).weight, 30);
});

test('setRounds: sets and floors at 0', () => {
  const d = setRounds(setRounds(fresh(), 4, 3), 4, 4);
  assert.equal(d.rounds[4], 4);
  assert.equal(setRounds(d, 4, -1).rounds[4], 0);
});

test('entryDone and progress', () => {
  const sq = entry(1, 'squat');
  let d = fresh();
  assert.deepEqual(progress(sections, d), { done: 0, total: 2 + 6 + 2 + 10 + 1 });
  assert.equal(entryDone(sq, d), false);
  for (const s of sq.slots) d = toggleSlot(d, sq, s);
  assert.equal(entryDone(sq, d), true);
  assert.deepEqual(progress(sections, d), { done: 3, total: 21 });
  assert.equal(entryDone(entry(4, 'squat'), d), false); // no slots
});

test('setsFromLog: order, shape, warm sets, holds, rounds blocks', () => {
  const sq = entry(1, 'squat');
  const cat = entry(0, 'cat');
  const bird = entry(0, 'bird');
  const cool = entry(5, 'cat');
  let d = fresh();
  d = toggleSlot(d, sq, sq.slots[1]);
  d = toggleSlot(d, sq, sq.slots[0]);
  d = toggleSlot(d, cool, cool.slots[0]);
  d = toggleSlot(d, bird, bird.slots[0]);
  d = toggleSlot(d, cat, cat.slots[0]);
  d = setRounds(d, 4, 2);
  const sets = setsFromLog(sections, d);
  assert.deepEqual(sets.map((s) => s.exerciseId), ['cat', 'bird', 'squat', 'squat', 'squat', 'plank', 'squat', 'plank', 'cat']);
  assert.deepEqual(sets[0], { exerciseId: 'cat', reps: null, weight: null, plannedReps: null, plannedWeight: null, warm: true });
  assert.deepEqual(sets[1], { exerciseId: 'bird', reps: 8, weight: null, plannedReps: 8, plannedWeight: null, warm: true });
  assert.deepEqual(sets[2], { exerciseId: 'squat', reps: 8, weight: 20, plannedReps: 12, plannedWeight: 20 });
  assert.equal(sets[2].warm, undefined);
  assert.deepEqual(sets[4], { exerciseId: 'squat', reps: 8, weight: 20, plannedReps: 8, plannedWeight: 20 }); // a round
  assert.deepEqual(sets[5], { exerciseId: 'plank', reps: null, weight: null, plannedReps: null, plannedWeight: null });
  assert.equal(sets[8].warm, true);
  assert.deepEqual(setsFromLog(sections, fresh()), []);
});

test('setsFromLog: rounds use the carried weight override', () => {
  let d = setRounds(fresh(), 4, 1);
  d = editSlot(d, entry(1, 'squat'), 'b1:squat:1', { weight: 27.5 });
  assert.equal(setsFromLog(sections, d)[0].weight, 27.5);
  assert.equal(setsFromLog(sections, d)[0].plannedWeight, 20);
});

test('adoptDraft: a log draft keeps its log and gets defaults', () => {
  const d = { id: 'x', log: { a: { reps: 1, weight: null } } };
  const a = adoptDraft(d, sections);
  assert.deepEqual(a.log, d.log);
  assert.deepEqual([a.edits, a.overrides, a.rounds], [{}, {}, {}]);
  assert.equal(d.edits, undefined);
});

test('adoptDraft: an old player draft maps its sets onto slots in plan order', () => {
  const old = {
    id: 'o', stepIndex: 9, overrides: { squat: 22 },
    sets: [
      { exerciseId: 'cat', reps: null, weight: null, warm: true },
      { exerciseId: 'squat', reps: 10, weight: 20 },
      { exerciseId: 'squat', reps: 9, weight: 20 },
      { exerciseId: 'squat', reps: 8, weight: 20 },
      { exerciseId: 'squat', reps: 7, weight: 20 }, // 4th goes to the emom block
      { exerciseId: 'cat', reps: null, weight: null }, // cooldown
      { exerciseId: 'cat', reps: null, weight: null }, // no free slot
      { exerciseId: 'ghost', reps: 1, weight: null },
    ],
  };
  const frozen = JSON.stringify(old);
  const a = adoptDraft(old, sections);
  assert.equal(JSON.stringify(old), frozen);
  assert.deepEqual(a.sets, []);
  assert.deepEqual(a.edits, {});
  assert.deepEqual(a.rounds, {});
  assert.deepEqual(a.overrides, { squat: 22 });
  assert.deepEqual(Object.keys(a.log), ['b0:cat:1', 'b1:squat:1', 'b1:squat:2', 'b1:squat:3', 'b3:squat:1', 'b5:cat:1']);
  assert.deepEqual(a.log['b1:squat:2'], { reps: 9, weight: 20 });
  assert.equal(a.stepIndex, 9);
});

// ---- real data ----

const dir = new URL('../data/', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, dir)));
const realExercises = read('exercises.json').exercises;
const realById = Object.fromEntries(realExercises.map((x) => [x.id, x]));
const realPrograms = readdirSync(new URL('programs/', dir))
  .filter((f) => f.endsWith('.json') && f !== 'index.json')
  .map((f) => read(`programs/${f}`));

test('every real workout plans without throwing and with unique slot ids', () => {
  let count = 0;
  for (const p of realPrograms) {
    for (const w of p.workouts) {
      const plan = logPlan(w, realById);
      const slots = plan.flatMap((s) => s.entries.flatMap((e) => e.slots));
      assert.equal(new Set(slots).size, slots.length, `${p.id}/${w.id}`);
      count++;
    }
  }
  assert.ok(count > 0);
});

// ---- with state.js ----

test('integration: logged sets are what finishSession saves', async () => {
  const program = {
    id: 'p', sessions: 1, workouts: [{
      id: 'a',
      blocks: [
        { type: 'warmup', rounds: 1, items: [{ exerciseId: 'cat', seconds: 30 }] },
        { type: 'straight', rounds: 3, restSec: 60, items: [{ exerciseId: 'squat', reps: [8, 12] }] },
      ],
    }],
  };
  const list = [exercises.cat, exercises.squat];
  const data = { exercises: list, exercisesById: exercises, programs: [program], programsById: { p: program } };
  const secs = logPlan(program.workouts[0], exercises);
  const sq = secs[1].entries[0];
  let draft = {
    id: 'sess-1', startedAt: '2026-01-01T10:00:00.000Z', programId: 'p', workoutId: 'a',
    weights: { squat: { weight: 20 } }, effort: { squat: 'right' }, sets: [],
  };
  draft = adoptDraft(draft, secs);
  draft = toggleSlot(draft, secs[0].entries[0], 'b0:cat:1');
  draft = toggleSlot(draft, sq, sq.slots[0]);
  draft = editSlot(toggleSlot(draft, sq, sq.slots[1]), sq, sq.slots[1], { reps: 12 });
  const sets = setsFromLog(secs, draft);
  assert.equal(sets.length, 3);

  const store = createStore(memoryBackend());
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const { session } = await state.finishSession(store, data, { ...draft, sets }, '2026-01-01T11:00:00.000Z', storage);
  assert.deepEqual(session.sets, sets);
  assert.deepEqual(session.sets.map((s) => s.reps), [null, 8, 12]);
  assert.equal((await store.get('sessions', 'sess-1')).sets.length, 3);
});

test('slotValues: a heavier weight than last time starts at the bottom of the range', () => {
  const sq = entry(1, 'squat');
  const d = { ...fresh(), overrides: { squat: 25 } };
  assert.equal(slotValues(sq, sq.slots[0], d, [{ reps: 12, weight: 20 }]).reps, 8);
});

test('suggestion: null cases and each reason', () => {
  const e = { weighted: true, reps: [8, 12], loadFactor: null };
  const p = (o) => ({ weight: 20, source: 'history', eased: false, ...o });
  assert.equal(suggestion({ ...e, weighted: false }, p(), null), null);
  assert.equal(suggestion({ ...e, reps: null }, p(), null), null);
  assert.equal(suggestion(e, p({ weight: null }), null), null);
  assert.equal(suggestion(e, undefined, null), null);
  assert.equal(suggestion(e, p(), null).headline, 'Suggested: 20 lb');
  assert.equal(suggestion(e, p({ weight: 22.5 }), null).headline, 'Suggested: 22.5 lb');
  assert.equal(suggestion(e, p({ eased: true }), null).reason, 'A little lighter after time away.');
  assert.equal(suggestion({ ...e, loadFactor: 0.8 }, p(), null).reason, 'A lighter day on purpose.');
  const ch = (change, from, to) => ({ from, to, change, reason: 'Why.' });
  assert.equal(suggestion(e, p({ weight: 22.5 }), ch('up', 20, 22.5)).reason, 'Up from 20 lb. Why.');
  assert.equal(suggestion(e, p({ weight: 17.5 }), ch('down', 20, 17.5)).reason, 'Down from 20 lb. Why.');
  assert.equal(suggestion(e, p(), ch('hold', 20, 20)).reason, 'Same as last time. Why.');
  assert.equal(suggestion(e, p(), ch('up', 17.5, 20.5)).reason, 'Your working weight.', 'change does not match');
  assert.equal(suggestion(e, p(), null).reason, 'Your working weight.');
  assert.equal(suggestion(e, p({ source: 'similar' }), null).reason, 'A cautious start, based on your similar lifts.');
  for (const source of ['hint', 'ask', 'none']) {
    assert.equal(suggestion(e, p({ source }), null).reason, 'A starting point. Change it if it feels off.');
  }
});

test('shortHint: offers the next unlogged set after a short one', () => {
  const sq = entry(1, 'squat');
  const [s1, s2] = sq.slots;
  const base = fresh();
  assert.equal(shortHint(sq, base), null, 'nothing logged');
  assert.deepEqual(shortHint(sq, { ...base, log: { [s1]: { reps: 6, weight: 20 } } }), { slot: s2, reps: 6, weight: 20 });
  assert.equal(shortHint(sq, { ...base, log: { [s1]: { reps: 8, weight: 20 } } }), null, 'at the bottom is not short');
  const all = Object.fromEntries(sq.slots.map((s) => [s, { reps: 5, weight: 20 }]));
  assert.equal(shortHint(sq, { ...base, log: all }), null, 'no later unlogged set');
  assert.equal(shortHint(entry(0, 'cat'), base), null);
});
