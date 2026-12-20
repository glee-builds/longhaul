import { test } from 'node:test';
import assert from 'node:assert/strict';
import { programStatus, groupPrograms, liftIds, firstLiftId, programPictures, workoutCounts, byMonth } from '../src/engine/programs.js';
import { advance } from '../src/engine/schedule.js';

const workout = (id, ...lifts) => ({ id, name: id, blocks: [
  { type: 'warmup', items: [{ exerciseId: 'cat-cow' }] },
  { type: 'pair', items: lifts.map((exerciseId) => ({ exerciseId })) },
  { type: 'cooldown', items: [{ exerciseId: 'stretch' }] },
] });
const prog = (id, sessions = 4) => ({ id, sessions, workouts: [workout('a', 'squat', 'press', 'squat'), workout('b', 'row')] });
const enr = (programId, sessionsDone, extra = {}) => ({ id: programId, programId, sessionsDone, nextWorkoutIndex: sessionsDone, ...extra });

test('programStatus: each state, clamped counts, old records without completions', () => {
  const p = prog('p');
  assert.equal(programStatus(p, null).state, 'not-started');
  assert.equal(programStatus(p, enr('p', 0, { active: true })).state, 'current');
  assert.deepEqual(programStatus(p, enr('p', 2)), { state: 'in-progress', done: 2, total: 4, completions: 0, lastCompletedAt: null, active: false });
  const done = programStatus(p, enr('p', 6, { active: true }));
  assert.deepEqual([done.state, done.done, done.completions, done.active], ['completed', 4, 1, true]);
  assert.equal(programStatus(p, enr('p', 0, { completions: 2 })).state, 'completed');
  // Started again after a completion: in progress, and the completions still show.
  const again = programStatus(p, enr('p', 1, { completions: 2 }));
  assert.deepEqual([again.state, again.completions], ['in-progress', 2]);
});

test('groupPrograms: current, in progress, completed, the rest; each program once', () => {
  const ps = ['a', 'b', 'c', 'd', 'e'].map((id) => prog(id));
  const g = groupPrograms(ps, [enr('a', 1), enr('b', 2, { active: true }), enr('c', 4), enr('e', 0)]);
  const ids = (list) => list.map((x) => x.program.id);
  assert.deepEqual([ids(g.current), ids(g.inProgress), ids(g.completed), ids(g.other)], [['b'], ['a'], ['c'], ['d', 'e']]);
});

test('groupPrograms: several active programs all sit in current, paused ones in progress', () => {
  const ps = ['a', 'b', 'c', 'd'].map((id) => prog(id));
  const g = groupPrograms(ps, [enr('a', 1, { active: true }), enr('b', 2, { active: true }), enr('c', 3), enr('d', 0, { active: true })]);
  const ids = (list) => list.map((x) => x.program.id);
  assert.deepEqual([ids(g.current), ids(g.inProgress), ids(g.completed), ids(g.other)], [['a', 'b', 'd'], ['c'], [], []]);
});

test('liftIds and firstLiftId skip warm-up and cool-down, no repeats', () => {
  const p = prog('p');
  assert.deepEqual(liftIds(p.workouts[0]), ['squat', 'press']);
  assert.equal(firstLiftId(p), 'squat');
});

test('programPictures: first lift, then the next one with a picture that no earlier program took', () => {
  const p = (id, ...lifts) => ({ id, workouts: [workout('a', ...lifts)] });
  const pics = programPictures([p('x', 'squat', 'press'), p('y', 'squat', 'press', 'row'), p('z', 'squat')], (id) => id !== 'press');
  assert.deepEqual(pics, { x: 'squat', y: 'row', z: 'squat' });
});

test('programPictures: two lifts that share a picture file count as one', () => {
  const p = (id, ...lifts) => ({ id, workouts: [workout('a', ...lifts)] });
  const pics = programPictures([p('x', 'curl'), p('y', 'curl2', 'row')], () => true, (id) => (id === 'curl2' ? 'curl' : id));
  assert.deepEqual(pics, { x: 'curl', y: 'row' });
});

test('programPictures: a program with no pictures at all still gets its first move, and takes no picture file', () => {
  const p = (id, ...lifts) => ({ id, workouts: [workout('a', ...lifts)] });
  const has = (id) => id === 'row';
  const pics = programPictures([p('stretch', 'cobra', 'dog'), p('x', 'cobra', 'row')], has);
  assert.deepEqual(pics, { stretch: 'cobra', x: 'row' });
});

test('programPictures: the real programs that have pictures each get a different picture file', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = async (f) => JSON.parse(await readFile(new URL(`../data/${f}`, import.meta.url)));
  const { exercises } = await read('exercises.json');
  const byId = Object.fromEntries(exercises.map((e) => [e.id, e]));
  const programs = await Promise.all((await read('programs/index.json')).programs.map((id) => read(`programs/${id}.json`)));
  const pics = programPictures(programs, (id) => !!byId[id]?.images?.length, (id) => byId[id]?.images?.[0] ?? id);
  assert.equal(programs.length, 24);
  assert.ok(programs.every((p) => p.id in pics), 'every program has an entry');
  const files = programs.map((p) => byId[pics[p.id]]?.images?.[0]).filter(Boolean);
  assert.ok(files.length > 0);
  assert.equal(new Set(files).size, files.length);
});

test('workoutCounts: per workout count and newest date, this program only', () => {
  const p = prog('p');
  const s = (workoutId, date, extra = {}) => ({ id: date, programId: 'p', workoutId, date, ...extra });
  const counts = workoutCounts(p, [
    s('a', '2026-12-01T10:00:00Z'), s('a', '2026-12-05T10:00:00Z'), s('a', '2026-12-03T10:00:00Z'),
    s('b', '2026-12-04T10:00:00Z', { deleted: true }), { ...s('b', '2026-12-06T10:00:00Z'), programId: 'other' },
  ]);
  assert.deepEqual(counts, { a: { count: 3, last: '2026-12-05T10:00:00Z' }, b: { count: 0, last: null } });
});

test('byMonth: newest first, grouped by local month, deleted and undated left out', () => {
  const at = (y, m, d) => new Date(y, m, d, 12).toISOString();
  const g = byMonth([{ date: at(2026, 10, 3) }, { date: at(2026, 11, 1) }, { date: at(2026, 11, 7) }, { date: at(2026, 11, 2), deleted: true }, { date: null }]);
  assert.deepEqual(g.map((x) => [x.year, x.month, x.sessions.length]), [[2026, 11, 2], [2026, 10, 1]]);
  assert.equal(g[0].sessions[0].date, at(2026, 11, 7));
});

test('advance records a completion only when the last session is finished', () => {
  const p = prog('p', 3);
  const t = '2026-12-07T10:00:00.000Z';
  assert.equal(advance(p, enr('p', 1), t).completions, undefined);
  const last = advance(p, enr('p', 2, { completions: 1 }), t);
  assert.deepEqual([last.sessionsDone, last.completions, last.lastCompletedAt], [3, 2, t]);
  const extra = advance(p, last, '2026-12-08T10:00:00.000Z'); // kept going past the end
  assert.deepEqual([extra.completions, extra.lastCompletedAt], [2, t]);
});

import { readFileSync, readdirSync } from 'node:fs';
import { programKind, KINDS } from '../src/engine/programs.js';

test('programKind: pattern and focus rules', () => {
  const w = (focus) => ({ focus });
  assert.equal(programKind({ pattern: 'accessory', workouts: [w('full')] }), 'addon');
  assert.equal(programKind({ pattern: 'mobility', workouts: [w('mobility')] }), 'mobility');
  assert.equal(programKind({ pattern: 'mixed', workouts: [w('full')] }), 'mixed');
  assert.equal(programKind({ pattern: 'mixed', workouts: [w('conditioning'), w('conditioning'), w('full')] }), 'hiit');
  assert.equal(programKind({ pattern: 'push-pull', workouts: [w('push'), w('pull')] }), 'strength');
});

test('programKind: every real program gets a kind, every kind is used, HIIT programs are hiit', () => {
  const dir = new URL('../data/programs/', import.meta.url);
  const progs = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
  const kinds = Object.fromEntries(progs.map((p) => [p.id, programKind(p)]));
  for (const k of Object.values(kinds)) assert.ok(KINDS.includes(k));
  for (const k of KINDS) assert.ok(Object.values(kinds).includes(k), `no program of kind ${k}`);
  assert.equal(kinds['bodyweight-hiit'], 'hiit');
  assert.equal(kinds['dumbbell-hiit'], 'hiit');
});
