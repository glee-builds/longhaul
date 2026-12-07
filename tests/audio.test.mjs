import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fillLine, introLine, createAudio } from '../src/audio.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const { exercises } = read('../data/exercises.json');
const { lines } = read('../data/lines.json');

test('fillLine fills placeholders and formats weights', () => {
  assert.equal(fillLine('{name}: {weight} pounds.', { name: 'Row', weight: 22.5 }), 'Row: 22.5 pounds.');
  assert.equal(fillLine('{weight} pounds.', { weight: 20 }), '20 pounds.');
  assert.equal(fillLine('{weight} pounds.', { weight: 20.0 }), '20 pounds.');
  assert.equal(fillLine('{weight}', { weight: 12.25 }), '12.25');
});

test('fillLine drops a missing value and tidies spaces and punctuation', () => {
  assert.equal(fillLine(lines['rest-next'], {}), 'Rest. Next up.');
  assert.equal(fillLine('{name}. {intro} {reps} reps. {tip}', { name: 'Squat', reps: 10 }), 'Squat. 10 reps.');
  assert.equal(fillLine('Go {tip} .', {}), 'Go.');
  assert.equal(fillLine('{name}. Hello', {}), 'Hello');
  assert.equal(fillLine('A  {x}  B', {}), 'A B');
});

test('importing audio.js in Node is safe and createAudio builds without a browser', () => {
  const audio = createAudio({ getSettings: () => ({}), lines });
  assert.equal(typeof audio.say, 'function');
});

const expected = (ex) => {
  const each = ex.sides === 2;
  if (ex.loadType === 'timed') return each ? 'exercise-intro-timed-per-side' : 'exercise-intro-timed';
  if (ex.loadType === 'bodyweight') return each ? 'exercise-intro-bodyweight-per-side' : 'exercise-intro-bodyweight';
  if (ex.loadType === 'single') return each ? 'exercise-intro-per-side' : 'exercise-intro-single';
  return 'exercise-intro-full';
};

test('introLine covers every loadType/sides combination in the data', () => {
  const combos = new Map(exercises.map((e) => [`${e.loadType}/${e.sides}`, e]));
  assert.ok(combos.size >= 7, [...combos.keys()].join());
  for (const [combo, ex] of combos) {
    const { lineId, values } = introLine(ex, { weight: 17.5, reps: 10, seconds: 45 });
    assert.equal(lineId, expected(ex), combo);
    const text = fillLine(lines[lineId], values);
    assert.ok(text.startsWith(`${ex.name}.`), text);
    assert.ok(!text.includes('{'), text);
    if (ex.loadType === 'timed') assert.match(text, /45 seconds/);
    else assert.match(text, /10 reps/);
    if (ex.loadType === 'pair' || ex.loadType === 'single') assert.match(text, /17\.5 pounds/);
    else assert.doesNotMatch(text, /pounds/);
    if (ex.sides === 2) assert.match(text, /on each side/i, combo);
    else assert.doesNotMatch(text, /on each side/i, combo);
  }
});

test('a pair worked one side at a time says the reps are on each side', () => {
  const ex = exercises.find((e) => e.loadType === 'pair' && e.sides === 2);
  const { lineId, values } = introLine(ex, { weight: 20, reps: 10 });
  assert.equal(lineId, 'exercise-intro-full');
  const text = fillLine(lines[lineId], values);
  assert.match(text, /20 pounds in each hand\. 10 reps\. On each side\./);
});
