import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fillLine, introLine, createAudio, clipsFor, CLIP_TEXT, audioOn } from '../src/audio.js';
import { DEFAULT_SETTINGS } from '../src/state.js';
import { makeableLoads } from '../src/engine/loads.js';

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

// ---- recorded clips ----

const { clips } = read('../sounds/voice/index.json');
const weights = makeableLoads(DEFAULT_SETTINGS.equipment);
const allExist = (ids, what) => {
  assert.ok(Array.isArray(ids) && ids.length, `${what}: ${ids}`);
  for (const id of ids) assert.ok(clips[id], `${what}: no clip ${id}`);
};

test('every exercise intro, at every makeable weight, resolves to recorded clips', () => {
  assert.ok(weights.length > 5);
  for (const ex of exercises) {
    for (const weight of weights) {
      const { lineId, values } = introLine(ex, { weight, reps: 10, seconds: 45 });
      for (const short of [false, true]) {
        const ids = clipsFor(lineId, values, { exercise: ex, short });
        allExist(ids, `${ex.id} ${weight} short=${short}`);
        assert.equal(ids[0], `ex-${ex.id}-name`);
        assert.equal(ids.includes(`ex-${ex.id}-tip`), !short);
        const weighted = ex.loadType === 'pair' || ex.loadType === 'single';
        assert.equal(ids.some((id) => id.startsWith('w-')), weighted, ex.id);
      }
      if (ex.loadType !== 'pair' && ex.loadType !== 'single') break; // weight does not matter
    }
  }
});

test('intro clips follow load type and sides', () => {
  const find = (lt, sides) => exercises.find((e) => e.loadType === lt && e.sides === sides);
  const ids = (ex) => clipsFor(introLine(ex, { weight: 20, reps: 10, seconds: 45 }).lineId,
    { weight: 20, reps: 10, seconds: 45 }, { exercise: ex });
  assert.deepEqual(ids(find('pair', 1)).slice(2, 4), ['w-20-each', 'r-10']);
  assert.deepEqual(ids(find('pair', 2)).slice(2, 4), ['w-20-each', 'r-10-side']);
  assert.deepEqual(ids(find('single', 2)).slice(2, 4), ['w-20', 'r-10-side']);
  assert.equal(ids(find('bodyweight', 1))[2], 'r-10');
  assert.equal(ids(find('timed', 2))[2], 's-45-side');
});

test('set-short, rest-next and the fixed lines resolve to recorded clips', () => {
  for (const ex of exercises) {
    allExist(clipsFor('rest-next', { name: ex.name }, { exercise: ex }), ex.id);
    for (let sets = 1; sets <= 6; sets++) {
      for (let set = 1; set <= sets; set++) {
        for (const weight of weights.slice(0, 3)) {
          allExist(clipsFor('set-short', { set, sets, reps: 12, weight, seconds: 30 }, { exercise: ex }), ex.id);
        }
      }
    }
  }
  assert.deepEqual(clipsFor('set-short', { set: 2, sets: 3, reps: 12, weight: 20 }), ['set-2-of-3', 'r-12', 'w-20']);
  for (const id of ['halfway', 'workout-start', 'workout-done', ...Object.keys(CLIP_TEXT).filter((k) => k !== 'rest-next' && k !== 'slow-tempo')]) {
    assert.deepEqual(clipsFor(id, {}), [id]);
    allExist([id], id);
  }
  // slow-tempo is recorded later: until then say() falls back to the built-in voice.
  for (const [id, text] of Object.entries(CLIP_TEXT)) if (clips[id] || id !== 'slow-tempo') assert.equal(clips[id].text, text);
  for (const id of ['halfway', 'workout-start']) assert.equal(clips[id].text, lines[id]);
});

test('odd weights map to their clips and say the fraction in words', () => {
  assert.deepEqual(clipsFor('set-short', { set: 1, sets: 3, reps: 8, weight: 21.25 }), ['set-1-of-3', 'r-8', 'w-21_25']);
  const pair = exercises.find((e) => e.loadType === 'pair');
  assert.ok(clipsFor('exercise-intro-full', { weight: 43.75, reps: 8 }, { exercise: pair }).includes('w-43_75-each'));
  assert.equal(clips['w-21_25'].text, '21 and a quarter pounds.');
  assert.equal(clips['w-43_75-each'].text, '43 and three quarters pounds in each hand.');
  assert.equal(clips['w-22_5'].text, '22 and a half pounds.');
  for (const { text } of Object.values(clips)) assert.doesNotMatch(text, /\d\.\d/, text);
});

test('a value with no clip returns null so the caller falls back to speech', () => {
  const pair = exercises.find((e) => e.loadType === 'pair');
  assert.equal(clipsFor('exercise-intro-full', { weight: 21.3, reps: 8 }, { exercise: pair }), null);
  assert.equal(clipsFor('exercise-intro-full', { weight: 62.5, reps: 8 }, { exercise: pair }), null);
  assert.equal(clipsFor('set-short', { set: 1, sets: 3, reps: 31 }), null);
  assert.equal(clipsFor('set-short', { set: 4, sets: 3, reps: 5 }), null);
  assert.equal(clipsFor('exercise-intro-full', { weight: 20, reps: 8 }), null); // no exercise
  assert.equal(clipsFor('rest-next', { name: 'Nothing like this' }), null);
  assert.equal(clipsFor('weight-up', { weight: 20, name: 'Row' }), null);
  // A missing value is left out, like the spoken template.
  assert.deepEqual(clipsFor('set-short', { set: 1, sets: 2, reps: 5 }), ['set-1-of-2', 'r-5']);
});

test('bodyweight and timed set lines use clips with no weight', () => {
  assert.deepEqual(clipsFor('set-short-body', { set: 2, sets: 3, reps: 12 }, { exercise: { id: 'x', loadType: 'bodyweight' } }), ['set-2-of-3', 'r-12']);
  assert.deepEqual(clipsFor('set-short-timed', { set: 1, sets: 2, seconds: 30 }, { exercise: { id: 'x', loadType: 'timed', sides: 2 } }), ['set-1-of-2', 's-30-side']);
});

test('minute-by-minute sets name the exercise, reps and weight from clips', () => {
  assert.deepEqual(clipsFor('emom-next', { reps: 6, weight: 12.5 }, { exercise: { id: 'x', loadType: 'pair', sides: 1 } }), ['ex-x-name', 'r-6', 'w-12_5-each']);
});

test('audio choices: each part can be turned off, and old voice settings still apply', () => {
  const ex = { id: 'goblet-squat', loadType: 'single', sides: 1 };
  const v = { weight: 20, reps: 8 };
  assert.deepEqual(clipsFor('exercise-intro-single', v, { exercise: ex, explain: false }),
    ['ex-goblet-squat-name', 'w-20', 'r-8', 'ex-goblet-squat-tip']);
  assert.deepEqual(clipsFor('exercise-intro-single', v, { exercise: ex, short: true }), ['ex-goblet-squat-name', 'w-20', 'r-8']);
  assert.equal(audioOn({ voice: 'full' }, 'tips'), true);
  assert.equal(audioOn({ voice: 'full', say: { tips: false } }, 'tips'), false);
  assert.equal(audioOn({ voice: 'short' }, 'explain'), false);
  assert.equal(audioOn({ voice: 'short' }, 'sets'), true);
  assert.equal(audioOn({ voice: 'off' }, 'announce'), false);
  assert.equal(audioOn({ voice: 'off' }, 'ticks'), true);
});
