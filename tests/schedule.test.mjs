import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextWorkout, advance, isComplete, weekSummary } from '../src/engine/schedule.js';

const program = { id: 'p', sessions: 4, workouts: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
const enr = (nextWorkoutIndex, sessionsDone) => ({ id: 'p', updatedAt: 't0', nextWorkoutIndex, sessionsDone, startedAt: 't0', active: true });

test('nextWorkout: picks by index and wraps around', () => {
  assert.equal(nextWorkout(program, enr(0, 0)).workout.id, 'a');
  assert.equal(nextWorkout(program, enr(2, 2)).workout.id, 'c');
  const wrapped = nextWorkout(program, enr(3, 3));
  assert.equal(wrapped.workout.id, 'a');
  assert.equal(wrapped.index, 0);
  assert.equal(nextWorkout(program, enr(7, 1)).index, 1);
});

test('nextWorkout: sessionNumber and isLast', () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((n) => nextWorkout(program, enr(n, n)).isLast),
    [false, false, false, true],
  );
  assert.equal(nextWorkout(program, enr(0, 0)).sessionNumber, 1);
});

test('advance: returns a new object and leaves the input alone', () => {
  const before = enr(1, 1);
  const after = advance(program, before, '2026-12-07T10:00:00.000Z');
  assert.notEqual(after, before);
  assert.deepEqual(before, enr(1, 1));
  assert.equal(after.nextWorkoutIndex, 2);
  assert.equal(after.sessionsDone, 2);
  assert.equal(after.updatedAt, '2026-12-07T10:00:00.000Z');
  assert.equal(after.id, 'p');
  assert.equal(after.active, true);
});

test('isComplete: boundary at sessionsDone === sessions', () => {
  assert.equal(isComplete(program, enr(0, 3)), false);
  assert.equal(isComplete(program, enr(0, 4)), true);
  assert.equal(isComplete(program, enr(0, 5)), true);
});

// Local-time dates: 2026-12-06 is a Sunday, 2026-12-07 a Monday.
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).toISOString();
const sess = (date, n = 3, extra = {}) => ({ id: date, date, sets: Array.from({ length: n }, () => ({})), ...extra });

test('weekSummary: no sessions gives null daysSinceLast', () => {
  assert.deepEqual(weekSummary([], at(2026, 12, 6)), { sessions: 0, sets: 0, daysSinceLast: null });
});

test('weekSummary: Sunday belongs to the week that started the previous Monday', () => {
  const sessions = [sess(at(2026, 11, 30, 8), 4), sess(at(2026, 12, 6, 23), 5)];
  assert.deepEqual(weekSummary(sessions, at(2026, 12, 6, 23)), { sessions: 2, sets: 9, daysSinceLast: 0 });
});

test('weekSummary: Monday starts a new week, last week no longer counts', () => {
  const sessions = [sess(at(2026, 11, 30, 8), 4), sess(at(2026, 12, 6, 23), 5)];
  assert.deepEqual(weekSummary(sessions, at(2026, 12, 7, 0)), { sessions: 0, sets: 0, daysSinceLast: 1 });
  const withNew = [...sessions, sess(at(2026, 12, 7, 6), 2)];
  assert.deepEqual(weekSummary(withNew, at(2026, 12, 9)), { sessions: 1, sets: 2, daysSinceLast: 2 });
});

test('weekSummary: ignores deleted records, including for daysSinceLast', () => {
  const sessions = [sess(at(2026, 12, 7, 8), 3), sess(at(2026, 12, 8, 8), 6, { deleted: true })];
  assert.deepEqual(weekSummary(sessions, at(2026, 12, 9)), { sessions: 1, sets: 3, daysSinceLast: 2 });
  assert.equal(weekSummary([sess(at(2026, 12, 8), 6, { deleted: true })], at(2026, 12, 9)).daysSinceLast, null);
});

test('weekSummary: daysSinceLast uses the most recent session across all time', () => {
  const sessions = [sess(at(2026, 10, 1), 3), sess(at(2026, 10, 20), 3)];
  assert.deepEqual(weekSummary(sessions, at(2026, 12, 9)), { sessions: 0, sets: 0, daysSinceLast: 50 });
});

test('warm-up and cool-down moves are not counted as sets', async () => {
  const { countSets } = await import('../src/engine/schedule.js');
  assert.equal(countSets({ sets: [{ warm: true }, {}, {}, { warm: true }] }), 2);
  assert.equal(countSets({}), 0);
});
