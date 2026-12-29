import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createStore, memoryBackend } from '../src/store.js';
import * as state from '../src/state.js';
import {
  EFFORT_CHOICES, suggestion, shortHint, logPlan, startReps, slotValues, currentWeight, toggleSlot, editSlot, setRounds,
  entryDone, progress, setsFromLog, adoptDraft,
  buildSections, sectionDone, firstOpenBlock, nextOpenBlock, chipList, activeChipKey, allTicked, changeSetCount, fillFromLast, canFillFromLast, swapCandidates, swapExercise, setCountOf, MAX_EXTRA_SETS, rampUpBlock, isSuperset,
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
  assert.equal(startReps(R, 1), 10); // no history: 10 when the range holds it
  assert.equal(startReps(R, 2, []), 10);
  assert.equal(startReps([3, 5], 1), 3); // 10 is outside the range: the bottom
  assert.equal(startReps([20, 30], 1), 20);
  assert.equal(startReps([8, 10], 1), 10);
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
  assert.deepEqual(slotValues(sq, sq.slots[0], d), { reps: 10, weight: 20, done: false });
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
  assert.equal(on.log[s1].reps, 10); // input untouched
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
  assert.deepEqual(sets[2], { exerciseId: 'squat', reps: 10, weight: 20, plannedReps: 12, plannedWeight: 20 });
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
  assert.deepEqual(session.sets.map((s) => s.reps), [null, 10, 12]);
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

// ---- same as last time, add or drop a set, swap ----

const LAST = [{ reps: 12, weight: 25 }, { reps: 10, weight: 25 }];

test('fillFromLast: open sets take last time per set number, the last set is reused, ticked sets stay', () => {
  const e = entry(1, 'squat'); // 3 sets
  let d = toggleSlot(fresh(), e, e.slots[0], LAST); // set 1 ticked at its own values
  const logged = d.log[e.slots[0]];
  d = fillFromLast(d, e, LAST);
  assert.deepEqual(d.log[e.slots[0]], logged);
  assert.equal(d.log[e.slots[1]], undefined); // nothing ticked
  assert.deepEqual(slotValues(e, e.slots[1], d, LAST), { reps: 10, weight: 25, done: false });
  assert.deepEqual(slotValues(e, e.slots[2], d, LAST), { reps: 10, weight: 25, done: false });
  assert.equal(currentWeight(d, 'squat'), 25);
});

test('fillFromLast: bodyweight fills reps only; timed and no history change nothing', () => {
  const d0 = fresh();
  const pu = entry(3, 'pushup');
  const d = fillFromLast(d0, pu, [{ reps: 9, weight: null }]);
  assert.equal(slotValues(pu, pu.slots[0], d, []).reps, 9);
  assert.equal(slotValues(pu, pu.slots[0], d, []).weight, null);
  assert.equal(fillFromLast(d0, entry(0, 'cat'), LAST), d0);
  assert.equal(fillFromLast(d0, entry(1, 'squat'), []), d0);
});

test('canFillFromLast: hidden with no history, with every set ticked, and when the open sets already match', () => {
  const e = entry(1, 'squat');
  const d = fresh();
  assert.equal(canFillFromLast(d, e, []), false);
  assert.equal(canFillFromLast(d, e, LAST), true);
  assert.equal(canFillFromLast(fillFromLast(d, e, LAST), e, LAST), false);
  let all = d;
  for (const slot of e.slots) all = toggleSlot(all, e, slot, LAST);
  assert.equal(canFillFromLast(all, e, LAST), false);
});

test('changeSetCount: add up to planned + 3, drop down to 1, new slots continue the id scheme', () => {
  let d = fresh();
  let secs = buildSections(workout, exercises, d);
  let e = secs[2].entries[0]; // press, 2 planned
  assert.deepEqual([e.adjustable, e.plannedCount], [true, 2]);
  for (let i = 0; i < 5; i++) { d = changeSetCount(d, e, 1); secs = buildSections(workout, exercises, d); e = secs[2].entries[0]; }
  assert.deepEqual(e.slots, ['b2:press:1', 'b2:press:2', 'b2:press:3', 'b2:press:4', 'b2:press:5']);
  assert.equal(changeSetCount(d, e, 1), d);
  for (let i = 0; i < 6; i++) { d = changeSetCount(d, e, -1); secs = buildSections(workout, exercises, d); e = secs[2].entries[0]; }
  assert.deepEqual(e.slots, ['b2:press:1']);
  assert.equal(changeSetCount(d, e, -1), d);
});

test('changeSetCount: warm-up, emom and rounds entries cannot change', () => {
  const secs = buildSections(workout, exercises, fresh());
  for (const e of [secs[0].entries[0], secs[3].entries[0], secs[4].entries[0], secs[5].entries[0]]) {
    assert.equal(e.adjustable, false);
    const d = fresh();
    assert.equal(changeSetCount(d, e, 1), d);
  }
});

test('added and dropped sets agree in progress, entryDone, setsFromLog and survive adoptDraft', () => {
  let d = fresh();
  let e = buildSections(workout, exercises, d)[2].entries[0];
  d = changeSetCount(d, e, 1); // 3 sets
  let secs = buildSections(workout, exercises, d);
  e = secs[2].entries[0];
  const base = progress(secs, d).total;
  assert.equal(base, progress(sections, d).total + 1);
  for (const slot of e.slots) d = toggleSlot(d, e, slot);
  assert.equal(entryDone(e, d), true);
  assert.equal(setsFromLog(secs, d).filter((x) => x.exerciseId === 'press' && !x.warm).length, 3 + 0);
  // dropping the ticked last set removes its logged values too
  d = changeSetCount(d, e, -1);
  secs = buildSections(workout, exercises, d);
  e = secs[2].entries[0];
  assert.equal(d.log['b2:press:3'], undefined);
  assert.equal(entryDone(e, d), true);
  assert.equal(setsFromLog(secs, d).filter((x) => x.exerciseId === 'press' && !x.warm).length, 2);
  // survives a reload
  const again = adoptDraft(JSON.parse(JSON.stringify(d)), secs);
  assert.deepEqual(buildSections(workout, exercises, again)[2].entries[0].slots, e.slots);
  assert.equal(setCountOf(entry(2, 'press'), { setCount: { '2:press': 99 } }), 2 + MAX_EXTRA_SETS);
});

const catalog = [
  { id: 'sq', name: 'Squat', pattern: 'squat', compound: true, loadType: 'pair' },
  { id: 'sq2', name: 'Goblet squat', pattern: 'squat', compound: true, loadType: 'single' },
  { id: 'sq3', name: 'Split squat', pattern: 'squat', compound: true, loadType: 'pair' },
  { id: 'sq4', name: 'Step-up', pattern: 'squat', compound: false, loadType: 'pair' },
  { id: 'sq5', name: 'Old squat', pattern: 'squat', compound: true, loadType: 'pair', retired: true },
  { id: 'sq6', name: 'Air squat', pattern: 'squat', compound: true, loadType: 'bodyweight' },
  { id: 'sq7', name: 'Used squat', pattern: 'squat', compound: true, loadType: 'pair' },
  { id: 'pl', name: 'Press', pattern: 'push', compound: true, loadType: 'pair' },
  { id: 'mob', name: 'Hip opener', pattern: 'mobility', compound: false, loadType: 'timed' },
  { id: 'plank', name: 'Plank', pattern: 'core', compound: false, loadType: 'timed' },
];
const cw = { id: 'cw', blocks: [
  { type: 'straight', rounds: 3, restSec: 60, items: [{ exerciseId: 'sq', reps: R }] },
  { type: 'straight', rounds: 3, restSec: 60, items: [{ exerciseId: 'sq7', reps: R }] },
  { type: 'straight', rounds: 2, restSec: 0, items: [{ exerciseId: 'plank', seconds: 30 }] },
] };
const cById = Object.fromEntries(catalog.map((x) => [x.id, x]));

test('swapCandidates: same pattern, kind and compound, not retired or used, same loadType first, at most 6', () => {
  const secs = buildSections(cw, cById, {});
  const names = swapCandidates(secs[0].entries[0], secs, catalog).map((c) => c.exercise.id);
  assert.deepEqual(names, ['sq3', 'sq2']); // same loadType first; the non-compound step-up is never offered
  assert.equal(swapCandidates(secs[0].entries[0], secs, catalog, 1).length, 1);
});

test('swapCandidates: none for timed stretches, warm-ups or a lift with nothing to swap to', () => {
  const secs = buildSections(cw, cById, {});
  assert.deepEqual(swapCandidates(secs[2].entries[0], secs, catalog), []);
  const lone = [catalog[0]];
  assert.deepEqual(swapCandidates(secs[0].entries[0], secs, lone), []);
});

test('swapExercise: slot ids and name use the new lift, ticked sets are cleared, the original is offered back', () => {
  let d = { id: 'd', weights: { sq: { weight: 20 } }, effort: {}, sets: [] };
  d = adoptDraft(d, buildSections(cw, cById, d));
  let secs = buildSections(cw, cById, d);
  let e = secs[0].entries[0];
  d = toggleSlot(d, e, e.slots[0]);
  assert.equal(progress(secs, d).done, 1);
  d = swapExercise(d, e, 'sq3', { weight: 15 });
  secs = buildSections(cw, cById, d);
  e = secs[0].entries[0];
  assert.deepEqual([e.exerciseId, e.originalId, e.slots[0]], ['sq3', 'sq', 'b0:sq3:1']);
  assert.equal(progress(secs, d).done, 0);
  assert.equal(d.weights.sq3.weight, 15);
  const back = swapCandidates(e, secs, catalog);
  assert.deepEqual([back[0].exercise.id, back[0].original], ['sq', true]);
  d = swapExercise(d, e, 'sq');
  assert.deepEqual(d.swaps, {});
  assert.equal(buildSections(cw, cById, d)[0].entries[0].exerciseId, 'sq');
  // a swap to an unknown exercise is ignored
  assert.equal(buildSections(cw, cById, { swaps: { '0:sq': 'gone' } })[0].entries[0].exerciseId, 'sq');
});

test('jump chips: one for the warm-up, one per lift or move between, one for the cool-down', () => {
  const chips = chipList(sections, fresh(), exercises);
  assert.deepEqual(chips.map((c) => c.key), ['0', '1-0', '1-1', '2-0', '3-0', '3-1', '3-2', '4-0', '4-1', '5']);
  assert.equal(chips[0].label, 'Warm-up');
  assert.equal(chips.at(-1).label, 'Cool-down');
  assert.ok(chips.every((c) => !c.done));
});

test('chips turn done when their sets are ticked; the warm-up chip needs the whole warm-up', () => {
  let d = fresh();
  for (const slot of entry(1, 'squat').slots) d = toggleSlot(d, entry(1, 'squat'), slot);
  let chips = chipList(sections, d, exercises);
  assert.equal(chips.find((c) => c.key === '1-0').done, true);
  assert.equal(chips.find((c) => c.key === '1-1').done, false);
  d = toggleSlot(d, entry(0, 'cat'), entry(0, 'cat').slots[0]);
  assert.equal(chipList(sections, d, exercises)[0].done, false);
  d = toggleSlot(d, entry(0, 'bird'), entry(0, 'bird').slots[0]);
  assert.equal(chipList(sections, d, exercises)[0].done, true);
});

test('which block opens: the first with work left, then the next after one finishes', () => {
  let d = fresh();
  assert.equal(firstOpenBlock(sections, d), 0);
  for (const e of sections[0].entries) d = toggleSlot(d, e, e.slots[0]);
  assert.equal(sectionDone(sections[0], d), true);
  assert.equal(firstOpenBlock(sections, d), 1);
  assert.equal(nextOpenBlock(sections, d, sections[0]), 1);
  assert.equal(nextOpenBlock(sections, d, sections[5]), null);
  d = setRounds(d, 4, 1);
  assert.equal(sectionDone(sections[4], d), true);
});

test('activeChipKey keeps the wanted chip only while its block is open', () => {
  const chips = chipList(sections, fresh(), exercises);
  assert.equal(activeChipKey(chips, 1, '1-1'), '1-1');
  assert.equal(activeChipKey(chips, 2, '1-1'), '2-0');
  assert.equal(activeChipKey(chips, 1, null), '1-0');
  assert.equal(activeChipKey(chips, null, '1-1'), null);
});

test('allTicked is true only when every set is ticked', () => {
  let d = fresh();
  assert.equal(allTicked(sections, d), false);
  for (const s of sections) for (const e of s.entries) for (const slot of e.slots) if (!d.log?.[slot]) d = toggleSlot(d, e, slot);
  assert.equal(allTicked(sections, d), true);
});

test('rampUpBlock: the first loaded lift block of 6 reps or more; power moves and bodyweight blocks are skipped', () => {
  assert.equal(rampUpBlock(sections), 1); // the pair after the warm-up: its squat asks for a weight
  const b = (type, id, reps) => ({ type, rounds: 3, restSec: 60, items: [{ exerciseId: id, reps }] });
  const plan = (...blocks) => logPlan({ id: 'w', blocks }, exercises);
  assert.equal(rampUpBlock(plan(b('straight', 'squat', [3, 5]), b('straight', 'pushup', [8, 12]), b('straight', 'press', [6, 8]))), 2);
  assert.equal(rampUpBlock(plan(b('straight', 'pushup', [8, 12]))), null);
});

test('isSuperset: a pair with a rest of 30 s or less, on a section or a raw block', () => {
  const it = [{ exerciseId: 'squat', reps: R }, { exerciseId: 'press', reps: R }];
  assert.equal(isSuperset({ type: 'pair', restSec: 30, items: it }), true);
  assert.equal(isSuperset({ type: 'pair', restSec: 60, items: it }), false);
  assert.equal(isSuperset({ type: 'pair', restSec: 0, items: it }), false);
  assert.equal(isSuperset({ type: 'straight', restSec: 30, items: it.slice(0, 1) }), false);
  assert.equal(isSuperset(logPlan({ id: 'w', blocks: [{ type: 'pair', rounds: 2, restSec: 30, items: it }] }, exercises)[0]), true);
});

test('swapCandidates: a lift with a target muscle swaps only within that muscle when it can', () => {
  const ex = (id, muscle) => ({ id, name: id, pattern: 'push', muscle, compound: false, loadType: 'pair' });
  const list = [ex('ext', 'triceps'), ex('kick', 'triceps'), ex('raise', 'shoulders'), ex('fly', 'chest')];
  const byId = Object.fromEntries(list.map((x) => [x.id, x]));
  const w = (id) => ({ id: 'w', blocks: [{ type: 'straight', rounds: 3, restSec: 60, items: [{ exerciseId: id, reps: [10, 12] }] }] });
  let secs = buildSections(w('ext'), byId, {});
  assert.deepEqual(swapCandidates(secs[0].entries[0], secs, list).map((c) => c.exercise.id), ['kick']);
  secs = buildSections(w('fly'), byId, {}); // nothing else trains chest: fall back to the pattern
  assert.deepEqual(swapCandidates(secs[0].entries[0], secs, list).map((c) => c.exercise.id), ['ext', 'kick', 'raise']);
});
