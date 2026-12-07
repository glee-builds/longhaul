import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createStore, memoryBackend } from '../src/store.js';
import * as state from '../src/state.js';
import {
  loggable, nextIndex, backIndex, setsBefore, remaining, duration, holdPhase, dueCues,
  applyWeightOverride, weightOf, setFor, backDraft, SWITCH_SEC,
  tempoWords, safeSpeak, timerToDraft, timerFromDraft, skipDraft, whereText, restAfter, startReps,
} from '../src/screens/play.js';
import { expandWorkout } from '../src/engine/sequence.js';
import { CLIP_TEXT, clipsFor } from '../src/audio.js';
import { describeSets, describeChange, nextText } from '../src/screens/summary.js';

const dir = new URL('../data/', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, dir)));
const exercises = read('exercises.json').exercises;
const programs = readdirSync(new URL('programs/', dir)).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => read(`programs/${f}`));
const byId = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
const data = { exercises, exercisesById: byId(exercises), programs, programsById: byId(programs), lines: read('lines.json').lines };
const fakeStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const NOW = '2026-01-05T10:00:00.000Z';

async function setup() {
  const store = createStore(memoryBackend());
  const storage = fakeStorage();
  await state.join(store, data, 'full-body-foundation', NOW);
  const plan = await state.planWorkout(store, data, NOW);
  return { store, storage, plan, draft: state.startDraft(plan, NOW, storage) };
}

// Fires every cue of a timed step by ticking each 0.25 s, the way the screen does.
function fireAll(step, total = duration(step)) {
  const fired = new Set();
  const log = [];
  for (let e = 0; e <= total + 0.001; e += 0.25) {
    for (const c of dueCues(step, e, fired, total)) { fired.add(c.id); log.push({ id: c.id, at: c.at, e, stale: c.stale }); }
  }
  return log;
}

test('walk a whole real workout: every step once, one set per work/hold step', async () => {
  const { store, storage, plan, draft: d0 } = await setup();
  const steps = plan.steps;
  let draft = d0;
  const visited = [];
  while (steps[draft.stepIndex].kind !== 'done') {
    const i = draft.stepIndex;
    visited.push(i);
    const step = steps[i];
    const next = nextIndex(steps, i);
    draft = loggable(step) ? state.logSet({ ...draft, stepIndex: next }, setFor(step, draft), storage) : state.saveDraft({ ...draft, stepIndex: next }, storage);
  }
  assert.deepEqual(visited, steps.slice(0, -1).map((_, i) => i));
  assert.equal(draft.sets.length, steps.filter(loggable).length);
  assert.equal(state.loadDraft(storage).sets.length, draft.sets.length, 'saved after every step');
  const { session, changes } = await state.finishSession(store, data, draft, NOW, storage);
  assert.equal(session.sets.length, draft.sets.length);
  assert.ok(changes.length > 0);
});

test('back returns to the previous work/hold step and undoes its set', async () => {
  const { plan, draft: d0 } = await setup();
  const steps = plan.steps;
  let draft = d0;
  // Walk to the first rest.
  while (steps[draft.stepIndex].kind !== 'rest') {
    const step = steps[draft.stepIndex];
    draft = { ...draft, stepIndex: nextIndex(steps, draft.stepIndex), sets: loggable(step) ? [...draft.sets, setFor(step, draft)] : draft.sets };
  }
  const before = draft.sets.length;
  const back = backDraft(steps, draft);
  assert.ok(loggable(steps[back.stepIndex]));
  assert.equal(back.stepIndex, backIndex(steps, draft.stepIndex));
  assert.equal(back.sets.length, before - 1);
  assert.equal(back.sets.length, setsBefore(steps, back.stepIndex));
  assert.equal(backIndex(steps, 0), -1);
  assert.equal(backDraft(steps, { ...draft, stepIndex: 0 }).stepIndex, 0);
});

test('weight override carries to later sets; planned weight stays', async () => {
  const { plan, draft: d0 } = await setup();
  const step = plan.steps.find((s) => s.kind === 'work' && plan.weights[s.exerciseId]?.weight != null);
  const planned = weightOf(d0, step.exerciseId);
  const d1 = applyWeightOverride(d0, step.exerciseId, planned + 2.5);
  assert.equal(weightOf(d1, step.exerciseId), planned + 2.5);
  const set = setFor(step, d1);
  assert.equal(set.weight, planned + 2.5);
  assert.equal(set.plannedWeight, planned);
  assert.equal(set.reps, step.reps[1]);
});

test('remaining uses timestamps and never goes negative', () => {
  assert.equal(remaining(10_000, 4_000), 6);
  assert.equal(remaining(10_000, 20_000), 0);
});

test('rest cues: rest-next at 10 s left, countdown 3 s before zero, each once', () => {
  const log = fireAll({ kind: 'rest', seconds: 75 });
  assert.deepEqual(log.map((c) => [c.id, c.at]), [['rest-next', 65], ['countdown', 72]]);
  assert.deepEqual(fireAll({ kind: 'rest', seconds: 12 }).map((c) => c.id), ['countdown'], 'short rest: no rest-next');
  // Extended by +15 s: rest-next moves with the end.
  assert.deepEqual(fireAll({ kind: 'rest', seconds: 75 }, 90).map((c) => c.at), [80, 87]);
});

test('hold cues: ticks every 10 s, halfway for 30 s or more, countdown at the end', () => {
  const log = fireAll({ kind: 'hold', seconds: 60 });
  assert.deepEqual(log.map((c) => c.id), ['tick-0-10', 'tick-0-20', 'halfway-0', 'tick-0-40', 'tick-0-50', 'countdown-0']);
  assert.equal(log.find((c) => c.id === 'halfway-0').at, 30);
  assert.equal(log.at(-1).at, 57);
  assert.ok(!fireAll({ kind: 'hold', seconds: 20 }).some((c) => c.id.startsWith('halfway')));
});

test('per-side hold: side one, switch cue, side two', () => {
  const step = { kind: 'hold', seconds: 30, perSide: true };
  assert.equal(duration(step), 60 + SWITCH_SEC);
  const ids = fireAll(step).map((c) => c.id);
  assert.deepEqual(ids, ['tick-0-10', 'halfway-0', 'tick-0-20', 'countdown-0', 'switch', 'tick-1-10', 'halfway-1', 'tick-1-20', 'countdown-1']);
  assert.deepEqual(holdPhase(step, 5), { side: 1, left: 25 });
  assert.deepEqual(holdPhase(step, 31), { side: 0, left: 4 });
  assert.deepEqual(holdPhase(step, 40), { side: 2, left: 25 });
});

test('cues missed while hidden come back marked stale, not replayed', () => {
  const step = { kind: 'rest', seconds: 75 };
  const due = dueCues(step, 75, new Set(), 75);
  assert.deepEqual(due.map((c) => c.id), ['rest-next', 'countdown']);
  assert.ok(due.every((c) => c.stale));
});

test('lifter-paced work steps have no duration; rounds boxes do', () => {
  assert.equal(duration({ kind: 'work', exerciseId: 'x', reps: [8, 12] }), null);
  assert.equal(duration({ kind: 'work', seconds: 300, items: [] }), 300);
  assert.equal(loggable({ kind: 'work', seconds: 300, items: [] }), false);
});

test('summary wording', () => {
  assert.equal(describeSets([{ reps: 12, weight: 20 }, { reps: 12, weight: 20 }, { reps: 11, weight: 20 }]), '12, 12, 11 reps at 20 lb');
  assert.equal(describeSets([{ reps: 12, weight: 20 }, { reps: 10, weight: 22.5 }]), '12 reps at 20 lb; 10 reps at 22.5 lb');
  assert.equal(describeSets([{ reps: 8, weight: null }]), '8 reps');
  assert.equal(describeSets([{ reps: null, weight: null }], 45), '45 s');
  assert.equal(describeChange({ change: 'up', to: 22.5 }, 'Goblet squat'), 'Goblet squat: go up to 22.5 lb');
  assert.equal(describeChange({ change: 'hold', to: 20 }, 'Goblet squat'), 'Goblet squat: stay at 20 lb');
  assert.equal(nextText({ change: 'down', to: 17.5 }), 'Go down to 17.5 lb');
});

test('startReps: last time for this set number, never above the top; no history starts at the bottom', () => {
  const step = { reps: [8, 12], set: 2 };
  assert.equal(startReps(step, []), 8);
  assert.equal(startReps(step, [11, 9, 8]), 9);
  assert.equal(startReps({ ...step, set: 3 }, [11, 9]), 9, 'fewer sets last time: the last one logged');
  assert.equal(startReps(step, [15, 15]), 12, 'a wider range last time is capped at this top');
  assert.equal(startReps(step, [6, 5]), 5, 'below the bottom stays honest');
});

test('tempoWords spells out the tempo; a malformed value gives null', () => {
  assert.equal(tempoWords('3-1-1'), 'Slow: 3 seconds down, 1 second pause, 1 second up');
  assert.equal(tempoWords('4-0-2'), 'Slow: 4 seconds down, no pause, 2 seconds up');
  for (const bad of ['3-1', 'fast', '', null, undefined, '3-1-x', '3-1-1-1']) assert.equal(tempoWords(bad), null);
});

test('slow-tempo is a fixed clip', () => {
  assert.equal(CLIP_TEXT['slow-tempo'], 'Lower slowly for three seconds, and pause at the bottom.');
  assert.deepEqual(clipsFor('slow-tempo', {}), ['slow-tempo']);
});

test('expandWorkout carries tempo onto the step', () => {
  const w = { id: 'w', blocks: [{ type: 'straight', rounds: 1, restSec: 0, items: [{ exerciseId: exercises[0].id, reps: [8, 8], tempo: '3-1-1' }] }] };
  assert.equal(expandWorkout(w, data.exercisesById).find((s) => s.kind === 'work').tempo, '3-1-1');
});

test('a timer saved in the draft resumes from the remaining time (fake clock)', () => {
  let now = 1_000_000;
  const t = { endsAt: now + 60_000, total: 60, left: null };
  const draft = { stepIndex: 4, timer: timerToDraft(4, t) };
  now += 25_000; // page closed for 25 s
  const r = timerFromDraft(JSON.parse(JSON.stringify(draft)), 4);
  assert.equal(remaining(r.endsAt, now), 35);
  now += 60_000; // reopened long after the end
  assert.equal(remaining(r.endsAt, now), 0);
  assert.deepEqual(dueCues({ kind: 'rest', seconds: 60 }, 60 - remaining(r.endsAt, now) + 60, new Set(), 60).filter((c) => !c.stale), [], 'missed cues stay quiet');
});

test('a paused timer keeps its remaining time while the page is closed', () => {
  const draft = { stepIndex: 2, timer: timerToDraft(2, { endsAt: 5, total: 90, left: 41 }) };
  assert.deepEqual(timerFromDraft(draft, 2), { endsAt: null, total: 90, left: 41 });
});

test('old drafts without a timer, or a timer for another step, load fine', () => {
  assert.equal(timerFromDraft({ stepIndex: 1, sets: [] }, 1), null);
  assert.equal(timerFromDraft({ stepIndex: 1, timer: timerToDraft(0, { endsAt: 1, total: 5 }) }, 1), null);
  assert.equal(timerFromDraft(null, 0), null);
  assert.equal(timerFromDraft({ timer: { step: 0, total: 5 } }, 0), null);
});

test('safeSpeak swallows a throw and a rejection', async () => {
  const unknown = safeSpeak(() => { throw new Error('Unknown line: x'); });
  const rejects = safeSpeak(() => Promise.reject(new Error('nope')));
  const ok = safeSpeak((a) => Promise.resolve(a));
  await unknown('x'); await rejects('x');
  assert.equal(await ok(7), 7);
});

test('Skip passes a set without logging it, and Back past it stays exact', async () => {
  const { plan, draft: d0 } = await setup();
  const steps = plan.steps;
  const doStep = (draft) => (loggable(steps[draft.stepIndex])
    ? { ...draft, stepIndex: nextIndex(steps, draft.stepIndex), sets: [...draft.sets, setFor(steps[draft.stepIndex], draft)] }
    : { ...draft, stepIndex: nextIndex(steps, draft.stepIndex) });
  let draft = d0;
  while (!loggable(steps[draft.stepIndex])) draft = skipDraft(steps, draft); // skipping intros logs nothing, marks nothing
  assert.equal(draft.skipped, undefined);
  const first = draft.stepIndex;
  draft = skipDraft(steps, draft); // skip the first set
  assert.deepEqual([draft.sets.length, draft.skipped], [0, [first]]);
  while (!loggable(steps[draft.stepIndex])) draft = doStep(draft);
  const second = draft.stepIndex;
  draft = doStep(draft); // log the second
  assert.equal(draft.sets.length, 1);
  const back1 = backDraft(steps, draft);
  assert.deepEqual([back1.stepIndex, back1.sets.length, back1.skipped], [second, 0, [first]]);
  const back2 = backDraft(steps, back1);
  assert.deepEqual([back2.stepIndex, back2.sets.length, back2.skipped], [first, 0, []]);
  assert.equal(setsBefore(steps, second, [first]), setsBefore(steps, second) - 1);
});

test('whereText counts steps without the done step and rounds the minutes', () => {
  const steps = [{}, {}, {}, { kind: 'done' }];
  assert.equal(whereText(steps, 0, 18 * 60 + 10), 'Step 1 of 3 · about 18 min left');
  assert.equal(whereText(steps, 2, 20), 'Step 3 of 3 · almost done');
});

test('restAfter reads the rest that follows a set, or null', () => {
  const steps = [{ kind: 'work' }, { kind: 'work' }, { kind: 'rest', seconds: 75 }, { kind: 'done' }];
  assert.equal(restAfter(steps, 1), 75);
  assert.equal(restAfter(steps, 0), null); // first half of a pair goes straight on
  assert.equal(restAfter(steps, 3), null);
});
