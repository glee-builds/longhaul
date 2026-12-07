import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeableLoads, snapDown, snapNearest, stepUp, stepDown, platesFor, plateChange } from '../src/engine/loads.js';

test('plateChange: what to do to each end, in plain words', () => {
  const EQ = { handleLb: 7.5, platePairs: { '1.25': 2, '2.5': 2, '5': 2, '10': 2 }, maxLb: 45 };
  assert.equal(plateChange(12.5, 17.5, EQ), 'Take 2.5 off each end, then add 5');
  assert.equal(plateChange(7.5, 12.5, EQ), 'Add 2.5 to each end');
  assert.equal(plateChange(17.5, 7.5, EQ), 'Take 5 off each end');
  assert.equal(plateChange(7.5, 27.5, EQ), 'Add 10 to each end');
  assert.equal(plateChange(20, 22.5, EQ), 'Take 1.25 off each end, then add 2.5');
  assert.equal(plateChange(7.5, 22.5, EQ), 'Add 5 + 2.5 to each end');
  // Nothing to do when the load is the same, or one side is unknown.
  assert.equal(plateChange(17.5, 17.5, EQ), null);
  assert.equal(plateChange(null, 17.5, EQ), null);
  assert.equal(plateChange(17.5, null, EQ), null);
  // A load the plates cannot make: say the target instead.
  assert.equal(plateChange(17.5, 18, EQ), 'Set each dumbbell to 18 lb');
});

const EQ = { handleLb: 7.5, platePairs: { '1.25': 2, '2.5': 2, '5': 2, '10': 2 }, maxLb: 45 };
// Only 5s and 10s, one pair each: big gaps.
const AWKWARD = { handleLb: 5, platePairs: { '10': 1, '5': 1 }, maxLb: 100 };

const range = (from, to, step) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);

test('makeable table for the example equipment: 7.5 to 45 in 2.5 steps', () => {
  assert.deepEqual(makeableLoads(EQ), range(7.5, 45, 2.5));
});

test('makeable table for an awkward set', () => {
  assert.deepEqual(makeableLoads(AWKWARD), [5, 15, 25, 35]);
});

test('handle alone, no plates', () => {
  assert.deepEqual(makeableLoads({ handleLb: 7.5, platePairs: {}, maxLb: 45 }), [7.5]);
});

test('maxLb caps loads and duplicates collapse', () => {
  // 2.5 pair and two 1.25 pairs both make +5: listed once.
  assert.deepEqual(makeableLoads({ handleLb: 5, platePairs: { '1.25': 2, '2.5': 1 }, maxLb: 10 }), [5, 7.5, 10]);
});

test('1.25 lb plates never give float drift', () => {
  const eq = { handleLb: 2.2, platePairs: { '1.25': 3, '0.6': 2 }, maxLb: 100 };
  for (const l of makeableLoads(eq)) assert.equal(l, Math.round(l * 100) / 100);
  assert.ok(makeableLoads(eq).includes(5.9)); // 2.2 + 2*1.25 + 2*0.6
});

test('snapDown', () => {
  assert.equal(snapDown(17.4, EQ), 15);
  assert.equal(snapDown(17.5, EQ), 17.5);
  assert.equal(snapDown(17.499999, EQ), 17.5); // float noise rounds to the cent
  assert.equal(snapDown(3, EQ), 7.5); // below the handle -> smallest
  assert.equal(snapDown(99, EQ), 45);
  assert.equal(snapDown(24, AWKWARD), 15);
});

test('snapNearest, ties go lighter', () => {
  assert.equal(snapNearest(16.5, EQ), 17.5);
  assert.equal(snapNearest(16, EQ), 15);
  assert.equal(snapNearest(16.25, EQ), 15); // exact tie
  assert.equal(snapNearest(20, AWKWARD), 15); // exact tie
  assert.equal(snapNearest(1, EQ), 7.5);
  assert.equal(snapNearest(60, EQ), 45);
  assert.equal(snapNearest(21, AWKWARD), 25);
});

test('stepUp and stepDown at both ends', () => {
  assert.equal(stepUp(7.5, EQ), 10);
  assert.equal(stepUp(42.5, EQ), 45);
  assert.equal(stepUp(45, EQ), 45);
  assert.equal(stepDown(45, EQ), 42.5);
  assert.equal(stepDown(10, EQ), 7.5);
  assert.equal(stepDown(7.5, EQ), 7.5);
  assert.equal(stepUp(16, EQ), 17.5); // from an unmakeable weight
  assert.equal(stepDown(16, EQ), 15);
  assert.equal(stepUp(15, AWKWARD), 25);
  assert.equal(stepDown(35, AWKWARD), 25);
});

test('platesFor round-trips every makeable load', () => {
  for (const eq of [EQ, AWKWARD]) {
    for (const load of makeableLoads(eq)) {
      const plates = platesFor(load, eq);
      assert.ok(plates, `no plates for ${load}`);
      assert.deepEqual(plates, [...plates].sort((a, b) => b - a), 'largest first');
      const total = Math.round((eq.handleLb + 2 * plates.reduce((s, p) => s + p, 0)) * 100) / 100;
      assert.equal(total, load);
      for (const [size, pairs] of Object.entries(eq.platePairs)) {
        assert.ok(plates.filter((p) => p === Number(size)).length <= pairs, 'uses only available pairs');
      }
    }
  }
});

test('platesFor examples and unmakeable loads', () => {
  assert.deepEqual(platesFor(7.5, EQ), []);
  assert.deepEqual(platesFor(45, EQ), [10, 5, 2.5, 1.25]);
  assert.deepEqual(platesFor(27.5, EQ), [10]);
  assert.equal(platesFor(16, EQ), null);
  assert.equal(platesFor(47.5, EQ), null); // over maxLb
  assert.equal(platesFor(10, AWKWARD), null);
});
