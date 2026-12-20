import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextWeight, returnWeight, startingWeight, personalBest } from '../src/engine/progression.js';

const EQ = { handleLb: 7.5, platePairs: { '1.25': 2, '2.5': 2, '5': 2, '10': 2 }, maxLb: 45 };
const reps = (...r) => r.map((n) => ({ reps: n }));
const next = (weight, sets, effort) => nextWeight({ weight, repRange: [8, 12], sets, equipment: EQ, effort });

const withW = (w, ...r) => r.map((n) => ({ reps: n, weight: w }));

test('nextWeight: topping out raises with no answer and with About right', () => {
  const r = next(20, reps(12, 12, 12));
  assert.deepEqual([r.weight, r.change, r.reason], [22.5, 'up', 'Every set reached 12 reps.']);
  assert.equal(next(20, reps(12, 13, 12), 'right').change, 'up');
});

test('nextWeight: Hard never raises, even when topped out', () => {
  const r = next(20, reps(12, 12, 12), 'hard');
  assert.deepEqual([r.weight, r.change], [20, 'hold']);
});

test('nextWeight: one set short of the top holds with the Reach reason', () => {
  const r = next(20, reps(12, 11, 12));
  assert.deepEqual([r.weight, r.change, r.reason], [20, 'hold', 'Reach 12 reps on every set to go up.']);
});

test('nextWeight: a fixed rep count never raises without Easy', () => {
  const fixed = (sets, effort) => nextWeight({ weight: 20, repRange: [8, 8], sets, equipment: EQ, effort });
  const r = fixed(reps(8, 8, 8));
  assert.deepEqual([r.weight, r.change, r.reason], [20, 'hold', 'Tap Easy to go up.']);
  assert.equal(fixed(reps(8, 8, 8), 'right').change, 'hold');
  assert.equal(fixed(reps(8, 8, 8), 'easy').change, 'up');
});

test('nextWeight: sets at a lighter weight than the working weight are ignored for topping out', () => {
  const sets = [...withW(17.5, 12), ...withW(20, 12, 12)];
  assert.equal(next(20, sets).change, 'up');
  assert.equal(next(20, [...withW(17.5, 12, 12), ...withW(20, 12, 9)]).change, 'hold');
  assert.equal(next(20, [...withW(17.5, 12, 12), ...withW(20, 12)]).change, 'hold', 'only one set at 20');
});

test('nextWeight: fewer than 2 sets never tops out', () => {
  assert.equal(next(20, reps(12)).change, 'hold');
});

test('nextWeight: Easy goes up one step, whatever the reps', () => {
  assert.deepEqual(
    { ...next(20, reps(12, 12, 12), 'easy'), reason: undefined },
    { weight: 22.5, change: 'up', reason: undefined });
  assert.equal(next(20, reps(9, 10, 8), 'easy').weight, 22.5);
  assert.equal(next(45, reps(12), 'easy').change, 'hold');
});

test('nextWeight: About right stays even when two sets fell short', () => {
  assert.equal(next(20, reps(7, 7, 8), 'right').change, 'hold');
});

test('nextWeight: Hard or no answer goes down only when two or more sets fell short', () => {
  for (const effort of ['hard', undefined]) {
    assert.deepEqual([next(20, reps(7, 7, 8), effort).change, next(20, reps(7, 7, 8), effort).weight], ['down', 17.5]);
    assert.equal(next(20, reps(7, 8, 8), effort).change, 'hold');
  }
});

test('nextWeight: one set short of the top holds', () => {
  const r = next(20, reps(12, 11, 12));
  assert.equal(r.change, 'hold');
  assert.equal(r.weight, 20);
});

test('nextWeight: exactly two sets below the bottom goes down', () => {
  const r = next(20, reps(7, 7, 8));
  assert.equal(r.change, 'down');
  assert.equal(r.weight, 17.5);
});

test('nextWeight: one set below the bottom holds', () => {
  assert.equal(next(20, reps(7, 8, 8)).change, 'hold');
});

test('nextWeight: empty sets hold', () => {
  assert.deepEqual({ ...next(20, []), reason: undefined }, { weight: 20, change: 'hold', reason: undefined });
});

test('nextWeight: already at max or min holds', () => {
  const top = next(45, reps(12, 12, 12));
  assert.equal(top.change, 'hold');
  assert.equal(top.weight, 45);
  const bottom = next(7.5, reps(5, 5, 5));
  assert.equal(bottom.change, 'hold');
  assert.equal(bottom.weight, 7.5);
});

test('nextWeight: every result has a reason', () => {
  for (const r of [next(20, reps(12, 12)), next(20, reps(5, 5)), next(20, []), next(null, reps(12))]) {
    assert.equal(typeof r.reason, 'string');
    assert.ok(r.reason.length > 0);
  }
});

test('nextWeight: bodyweight/timed (weight null) holds with null', () => {
  const r = next(null, reps(12, 12, 12));
  assert.equal(r.weight, null);
  assert.equal(r.change, 'hold');
});

test('returnWeight: 13 days unchanged, 14 days eased and snapped down', () => {
  const lastDone = '2026-11-01T18:00:00.000Z';
  assert.deepEqual(returnWeight({ weight: 30, lastDone, now: '2026-11-14T18:00:00.000Z', equipment: EQ }), { weight: 30, eased: false });
  // 30 * 0.9 = 27 -> 25
  assert.deepEqual(returnWeight({ weight: 30, lastDone, now: '2026-11-15T18:00:00.000Z', equipment: EQ }), { weight: 25, eased: true });
  assert.deepEqual(returnWeight({ weight: 30, lastDone, now: new Date('2027-02-01T00:00:00Z'), equipment: EQ }), { weight: 25, eased: true });
});

test('returnWeight: null lastDone, null weight, and already at the lightest', () => {
  const now = '2026-12-06T18:00:00.000Z';
  assert.deepEqual(returnWeight({ weight: 30, lastDone: null, now, equipment: EQ }), { weight: 30, eased: false });
  assert.deepEqual(returnWeight({ weight: null, lastDone: '2026-01-01T00:00:00.000Z', now, equipment: EQ }), { weight: null, eased: false });
  assert.deepEqual(returnWeight({ weight: 7.5, lastDone: '2026-01-01T00:00:00.000Z', now, equipment: EQ }), { weight: 7.5, eased: false });
});

const squat = { id: 'goblet-squat', pattern: 'squat', loadType: 'single', startHint: 21 };

test('startingWeight: history first', () => {
  assert.deepEqual(
    startingWeight({ exercise: squat, exerciseState: { weight: 30 }, similarStates: [{ weight: 40 }], equipment: EQ }),
    { weight: 30, source: 'history' });
});

test('startingWeight: similar = median x 0.8, snapped down', () => {
  // median of 20, 30, 40 is 30 -> 24 -> 22.5
  assert.deepEqual(
    startingWeight({ exercise: squat, exerciseState: null, similarStates: [{ weight: 40 }, { weight: 20 }, { weight: 30 }], equipment: EQ }),
    { weight: 22.5, source: 'similar' });
  // even count: median of 20 and 30 is 25 -> 20
  assert.deepEqual(
    startingWeight({ exercise: squat, exerciseState: { weight: null }, similarStates: [{ weight: 20 }, { weight: 30 }], equipment: EQ }),
    { weight: 20, source: 'similar' });
});

test('startingWeight: hint snapped down, then ask', () => {
  assert.deepEqual(startingWeight({ exercise: squat, exerciseState: null, similarStates: [], equipment: EQ }), { weight: 20, source: 'hint' });
  assert.deepEqual(
    startingWeight({ exercise: { ...squat, startHint: null }, exerciseState: null, similarStates: [], equipment: EQ }),
    { weight: null, source: 'ask' });
});

test('startingWeight: bodyweight and timed have no weight', () => {
  for (const loadType of ['bodyweight', 'timed']) {
    const r = startingWeight({ exercise: { id: 'x', loadType, startHint: null }, exerciseState: { weight: 20 }, similarStates: [], equipment: EQ });
    assert.equal(r.weight, null);
  }
});

const session = (date, sets, extra = {}) => ({ id: date, date, sets, ...extra });
const set = (weight, r, exerciseId = 'goblet-squat') => ({ exerciseId, weight, reps: r });

test('personalBest: heaviest for 8+ reps', () => {
  const sessions = [
    session('2026-11-01T18:00:00.000Z', [set(30, 8), set(35, 7), set(40, 10, 'other')]),
    session('2026-11-03T18:00:00.000Z', [set(25, 12)]),
  ];
  assert.deepEqual(personalBest(sessions, 'goblet-squat'), { weight: 30, reps: 8, date: '2026-11-01T18:00:00.000Z' });
});

test('personalBest: ties go to most reps, then earliest', () => {
  const sessions = [
    session('2026-11-05T18:00:00.000Z', [set(30, 10)]),
    session('2026-11-03T18:00:00.000Z', [set(30, 10)]),
    session('2026-11-01T18:00:00.000Z', [set(30, 9)]),
  ];
  assert.deepEqual(personalBest(sessions, 'goblet-squat'), { weight: 30, reps: 10, date: '2026-11-03T18:00:00.000Z' });
});

test('personalBest: null when nothing qualifies; ignores deleted sessions and null weights', () => {
  assert.equal(personalBest([], 'goblet-squat'), null);
  assert.equal(personalBest([session('2026-11-01T18:00:00.000Z', [set(30, 7), set(null, 12)])], 'goblet-squat'), null);
  assert.equal(personalBest([session('2026-11-01T18:00:00.000Z', [set(30, 10)], { deleted: true })], 'goblet-squat'), null);
});
