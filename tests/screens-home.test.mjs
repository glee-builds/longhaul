import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekLine } from '../src/screens/today.js';
import { patternWords, levelLabel, repsText } from '../src/screens/programs.js';
import { setsText, weightText } from '../src/screens/preview.js';

test('weekLine wording', () => {
  assert.match(weekLine({ sessions: 0, sets: 0, daysSinceLast: null }), /first workout/);
  assert.equal(weekLine({ sessions: 2, sets: 24, daysSinceLast: 3 }), '2 sessions this week · 24 sets · last workout 3 days ago');
  assert.equal(weekLine({ sessions: 1, sets: 10, daysSinceLast: 0 }), '1 session this week · 10 sets · last workout today');
  assert.equal(weekLine({ sessions: 0, sets: 0, daysSinceLast: 1 }), 'No sessions yet this week · last workout yesterday');
});

test('program words', () => {
  assert.equal(patternWords('heavy-light'), 'Heavy day, then a lighter day');
  assert.equal(levelLabel(3), 'Demanding');
  assert.equal(repsText([8, 8]), '8');
  assert.equal(repsText([8, 12]), '8 to 12');
});

test('preview words', () => {
  assert.equal(weightText({ loadType: 'pair' }, 20), '20 lb each hand');
  assert.equal(weightText({ loadType: 'single' }, 15), '15 lb');
  assert.equal(weightText({ loadType: 'bodyweight' }, null), 'bodyweight');
  assert.equal(weightText({ loadType: 'timed' }, null), null);
  assert.equal(setsText({ rounds: 3 }, { reps: [8, 12] }, { sides: 2 }), '3 sets of 8 to 12 reps, each side');
  assert.equal(setsText({ rounds: 1 }, { seconds: 45 }, { sides: 1 }), '45 s');
});

test('timed blocks read as minutes, not sets', () => {
  assert.equal(setsText({ type: 'emom', rounds: 10 }, { reps: [6, 6] }, { sides: 1 }), '6 reps, one set a minute, 10 min');
  assert.equal(setsText({ type: 'rounds', rounds: 10 }, { reps: [8, 8] }, { sides: 1 }), '8 reps, as many rounds as you can, 10 min');
});
