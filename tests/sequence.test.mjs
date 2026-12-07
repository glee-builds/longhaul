import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandWorkout, estimateSeconds } from '../src/engine/sequence.js';

const ex = (id, sides = 1) => [id, { id, sides }];
const exercises = Object.fromEntries([
  ex('catcow'), ex('bird', 2), ex('a'), ex('b'), ex('c'), ex('d'), ex('stretch', 2),
]);

const R = [8, 12];
const workout = {
  id: 'w',
  blocks: [
    { type: 'warmup', items: [{ exerciseId: 'catcow', seconds: 45 }, { exerciseId: 'bird', reps: [8, 8] }] },
    { type: 'pair', rounds: 2, restSec: 60, items: [{ exerciseId: 'a', reps: R, tempo: '3-1-1' }, { exerciseId: 'b', reps: R, loadFactor: 0.8 }] },
    { type: 'pair', rounds: 2, restSec: 60, items: [{ exerciseId: 'c', reps: R }, { exerciseId: 'd', reps: R }] },
    { type: 'cooldown', items: [{ exerciseId: 'stretch', seconds: 30 }] },
  ],
};

const label = (s) => `${s.kind}${s.exerciseId ? ':' + s.exerciseId : ''}${s.set ? s.set : ''}`;

test('two-pair workout: exact order of steps', () => {
  const steps = expandWorkout(workout, exercises);
  assert.deepEqual(steps.map(label), [
    'intro:catcow', 'hold:catcow1', 'intro:bird', 'work:bird1',
    'intro:a', 'work:a1', 'intro:b', 'work:b1', 'rest',
    'work:a2', 'work:b2', 'rest',
    'intro:c', 'work:c1', 'intro:d', 'work:d1', 'rest',
    'work:c2', 'work:d2',
    'intro:stretch', 'hold:stretch1', 'done',
  ]);
});

test('rest count: after every round except the last before the cooldown', () => {
  const steps = expandWorkout(workout, exercises);
  assert.equal(steps.filter((s) => s.kind === 'rest').length, 3);
  const beforeCooldown = steps[steps.findIndex((s) => s.blockType === 'cooldown') - 1];
  assert.notEqual(beforeCooldown.kind, 'rest');
});

test('rest steps name what comes next and respect restScale', () => {
  const steps = expandWorkout(workout, exercises, { restScale: 1.5 });
  const rests = steps.filter((s) => s.kind === 'rest');
  assert.deepEqual(rests.map((r) => r.seconds), [90, 90, 90]);
  assert.deepEqual(rests.map((r) => r.next), [
    { exerciseId: 'a', set: 2 },
    { exerciseId: 'c', set: 1 },
    { exerciseId: 'c', set: 2 },
  ]);
});

test('intro appears once per exercise, with first: true', () => {
  const steps = expandWorkout(workout, exercises);
  const intros = steps.filter((s) => s.kind === 'intro');
  assert.equal(intros.length, 7);
  assert.equal(new Set(intros.map((s) => s.exerciseId)).size, 7);
  assert.ok(intros.every((s) => s.first === true));
  const a1 = steps.find((s) => s.exerciseId === 'a' && s.kind === 'work');
  const a2 = steps.filter((s) => s.exerciseId === 'a' && s.kind === 'work')[1];
  assert.equal(a1.first, true);
  assert.equal(a2.first, undefined);
});

test('tempo, loadFactor, reps, set counts and perSide are carried through', () => {
  const steps = expandWorkout(workout, exercises);
  const a1 = steps.find((s) => s.kind === 'work' && s.exerciseId === 'a');
  assert.equal(a1.tempo, '3-1-1');
  assert.deepEqual(a1.reps, R);
  assert.equal(a1.sets, 2);
  assert.equal(a1.blockIndex, 1);
  assert.equal(a1.blockType, 'pair');
  assert.equal(steps.find((s) => s.kind === 'work' && s.exerciseId === 'b').loadFactor, 0.8);
  assert.equal(steps.find((s) => s.exerciseId === 'bird' && s.kind === 'work').perSide, true);
  assert.equal(a1.perSide, undefined);
});

test('timed items become hold steps with seconds', () => {
  const hold = expandWorkout(workout, exercises).find((s) => s.kind === 'hold' && s.exerciseId === 'stretch');
  assert.equal(hold.seconds, 30);
  assert.equal(hold.reps, undefined);
});

test('final step is done; ends the list exactly once', () => {
  const steps = expandWorkout(workout, exercises);
  assert.equal(steps.at(-1).kind, 'done');
  assert.equal(steps.filter((s) => s.kind === 'done').length, 1);
});

test('straight block: set, rest, set; last rest skipped before cooldown', () => {
  const w = {
    blocks: [
      { type: 'straight', rounds: 3, restSec: 45, items: [{ exerciseId: 'a', reps: R }] },
      { type: 'cooldown', items: [{ exerciseId: 'catcow', seconds: 30 }] },
    ],
  };
  assert.deepEqual(expandWorkout(w, exercises).map(label), [
    'intro:a', 'work:a1', 'rest', 'work:a2', 'rest', 'work:a3',
    'intro:catcow', 'hold:catcow1', 'done',
  ]);
});

test('rest is kept between lifting blocks', () => {
  const w = { blocks: [
    { type: 'straight', rounds: 1, restSec: 30, items: [{ exerciseId: 'a', reps: R }] },
    { type: 'straight', rounds: 1, restSec: 30, items: [{ exerciseId: 'b', reps: R }] },
  ] };
  assert.deepEqual(expandWorkout(w, exercises).map((s) => s.kind), ['intro', 'work', 'rest', 'intro', 'work', 'done']);
});

test('emom: one 60-second step per minute, items cycling, no rests', () => {
  const w = { blocks: [{ type: 'emom', rounds: 5, items: [{ exerciseId: 'a', reps: [10, 10] }, { exerciseId: 'b', reps: [10, 10] }] }] };
  const steps = expandWorkout(w, exercises);
  const work = steps.filter((s) => s.kind === 'work');
  assert.deepEqual(work.map((s) => s.exerciseId), ['a', 'b', 'a', 'b', 'a']);
  assert.ok(work.every((s) => s.seconds === 60));
  assert.deepEqual(work.map((s) => s.set), [1, 2, 3, 4, 5]);
  assert.equal(steps.filter((s) => s.kind === 'intro').length, 2);
  assert.equal(steps.some((s) => s.kind === 'rest'), false);
});

test('rounds block: one timed step of rounds x 60 seconds listing all items', () => {
  const w = { blocks: [{ type: 'rounds', rounds: 8, items: [{ exerciseId: 'a', reps: [5, 5] }, { exerciseId: 'b', reps: [5, 5] }] }] };
  const steps = expandWorkout(w, exercises);
  assert.deepEqual(steps.map((s) => s.kind), ['work', 'done']);
  assert.equal(steps[0].seconds, 480);
  assert.deepEqual(steps[0].items.map((i) => i.exerciseId), ['a', 'b']);
});

test('unknown exercise throws', () => {
  assert.throws(() => expandWorkout({ blocks: [{ type: 'straight', rounds: 1, items: [{ exerciseId: 'nope', reps: R }] }] }, exercises), /nope/);
});

test('estimateSeconds: hand-computed fixture', () => {
  // intros: 7 x 12 = 84
  // catcow hold: 15 + 45 = 60
  // bird: 15 + 8 reps x 3.5 x 2 sides = 71
  // 8 lifting sets: 8 x (15 + 12 x 3.5) = 456
  // stretch hold: 15 + 30 x 2 sides = 75
  // rests: 3 x 60 = 180
  assert.equal(estimateSeconds(expandWorkout(workout, exercises)), 84 + 60 + 71 + 456 + 75 + 180);
});

test('estimateSeconds: custom options and time-boxed blocks', () => {
  const w = { blocks: [{ type: 'emom', rounds: 4, items: [{ exerciseId: 'a', reps: R }] }] };
  // 1 intro + 4 minutes
  assert.equal(estimateSeconds(expandWorkout(w, exercises), { introSec: 10 }), 10 + 240);
  const w2 = { blocks: [{ type: 'straight', rounds: 1, items: [{ exerciseId: 'a', reps: [10, 10] }] }] };
  assert.equal(estimateSeconds(expandWorkout(w2, exercises), { secPerRep: 2, setupSec: 5, introSec: 1 }), 1 + 5 + 20);
});
