// Turns a workout (blocks of items) into the flat list of steps the coach walks through.
// Pure: no clock, no DOM, no storage.

const endsLifting = (blocks, i) => !blocks[i + 1] || blocks[i + 1].type === 'cooldown';
const isLift = (s) => (s.kind === 'work' || s.kind === 'hold') && !!s.exerciseId;
const weighted = (ex) => ex?.loadType === 'pair' || ex?.loadType === 'single';

export const PLATE_SEC = 20; // extra rest (before restScale) when the plates must change
export const EFFORT_SEC = 8; // an effort step moves on by itself after this long

// The load on the dumbbells just before step i, or null before any. Lifts with no load leave the dumbbells as they are.
export function loadBefore(steps, i, loadOf) {
  for (let j = i - 1; j >= 0; j--) {
    const load = isLift(steps[j]) ? loadOf(steps[j].exerciseId) : null;
    if (load != null) return load;
  }
  return null;
}

// The plate change the lift that step i leads into needs (step i itself when it is a lift): { from, to } or null.
export function plateChangeAt(steps, i, loadOf) {
  let t = i;
  while (t < steps.length && !isLift(steps[t])) t++;
  if (t >= steps.length) return null;
  const to = loadOf(steps[t].exerciseId);
  const from = loadBefore(steps, t, loadOf);
  return to != null && from != null && to !== from ? { from, to } : null;
}

// liftOrder: "alternate" (pairs alternate their two lifts) or "one" (all sets of one lift, then the other).
// loadOf(exerciseId): load per dumbbell, or null for no dumbbell; a rest before a plate change gets PLATE_SEC more.
// effort: ask "How was it?" after the last set of each weighted lift (false only for drafts started before it existed).
export function expandWorkout(workout, exercisesById, { restScale = 1, liftOrder = 'alternate', loadOf = () => null, effort = true } = {}) {
  const steps = [];
  const seen = new Set();
  const { blocks } = workout;

  // Pushes an intro (first time only) and then the work/hold step for one item.
  const addItem = (item, blockIndex, blockType, set, sets, boxed = false) => {
    const ex = exercisesById[item.exerciseId];
    if (!ex) throw new Error(`Unknown exercise: ${item.exerciseId}`);
    const base = { blockIndex, blockType, exerciseId: item.exerciseId };
    const first = !seen.has(item.exerciseId);
    if (first) {
      seen.add(item.exerciseId);
      steps.push({ kind: 'intro', ...base, first: true });
    }
    const step = { kind: item.seconds != null && !boxed ? 'hold' : 'work', ...base, set, sets };
    if (boxed) step.seconds = 60; // emom minute: the clock is the limit
    else if (item.seconds != null) step.seconds = item.seconds;
    if (item.reps) step.reps = item.reps;
    if (item.tempo) step.tempo = item.tempo;
    if (item.loadFactor != null) step.loadFactor = item.loadFactor;
    if (ex.sides === 2 && !boxed) step.perSide = true;
    if (first) step.first = true;
    steps.push(step);
  };

  const addRest = (block, blockIndex, lastRound) => {
    if (!block.restSec) return;
    if (lastRound && endsLifting(blocks, blockIndex)) return; // straight into the cooldown / done
    steps.push({ kind: 'rest', blockIndex, blockType: block.type, seconds: block.restSec }); // scaled at the end
  };

  blocks.forEach((block, bi) => {
    const { type, items, rounds = 1 } = block;
    if (type === 'warmup' || type === 'cooldown') {
      items.forEach((item) => addItem(item, bi, type, 1, 1));
    } else if (type === 'pair' && liftOrder !== 'one') {
      for (let r = 1; r <= rounds; r++) {
        items.forEach((item) => addItem(item, bi, type, r, rounds));
        addRest(block, bi, r === rounds);
      }
    } else if (type === 'straight' || type === 'pair') {
      items.forEach((item, i) => {
        for (let r = 1; r <= rounds; r++) {
          addItem(item, bi, type, r, rounds);
          addRest(block, bi, r === rounds && i === items.length - 1);
        }
      });
    } else if (type === 'emom') {
      for (let m = 1; m <= rounds; m++) addItem(items[(m - 1) % items.length], bi, type, m, rounds, true);
    } else if (type === 'rounds') {
      steps.push({ kind: 'work', blockIndex: bi, blockType: type, seconds: rounds * 60, items: items.map((it) => ({ ...it })) });
    } else {
      throw new Error(`Unknown block type: ${type}`);
    }
  });

  const lastBlock = Math.max(blocks.length - 1, 0);
  steps.push({ kind: 'done', blockIndex: lastBlock, blockType: blocks[lastBlock]?.type });

  // "How was it?" goes on the rest after a weighted lift's last set, or on its own step when its block ends with no rest.
  if (effort) {
    const last = new Map(); // exerciseId -> index of its last set that counts toward progression
    steps.forEach((s, i) => {
      if (isLift(s) && s.reps && s.loadFactor == null && s.blockType !== 'warmup' && s.blockType !== 'cooldown'
        && weighted(exercisesById[s.exerciseId])) last.set(s.exerciseId, i);
    });
    const at = new Map(); // step index -> exerciseIds asked there
    for (const [id, i] of last) {
      let j = i + 1;
      while (steps[j].kind !== 'rest' && steps[j].kind !== 'done' && steps[j].blockIndex === steps[i].blockIndex) j++;
      if (!at.has(j)) at.set(j, []);
      at.get(j).push(id);
    }
    for (const j of [...at.keys()].sort((a, b) => b - a)) {
      if (steps[j].kind === 'rest') steps[j].ask = at.get(j);
      else steps.splice(j, 0, { kind: 'effort', blockIndex: steps[j - 1].blockIndex, blockType: steps[j - 1].blockType, ask: at.get(j) });
    }
  }

  // Each rest names what comes after it.
  let after = null;
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s.kind === 'rest' && after) s.next = after;
    else if (isLift(s)) after = { exerciseId: s.exerciseId, set: s.set };
  }

  steps.forEach((s, i) => {
    if (s.kind === 'rest') s.seconds = Math.round((s.seconds + (plateChangeAt(steps, i, loadOf) ? PLATE_SEC : 0)) * restScale);
  });
  return steps;
}

export function estimateSeconds(steps, { secPerRep = 3.5, setupSec = 15, introSec = 12 } = {}) {
  let total = 0;
  for (const s of steps) {
    const sides = s.perSide ? 2 : 1;
    if (s.kind === 'intro') total += introSec;
    else if (s.kind === 'effort') total += EFFORT_SEC;
    else if (s.kind === 'rest') total += s.seconds;
    else if (s.kind === 'work' || s.kind === 'hold') {
      if (s.blockType === 'emom' || s.blockType === 'rounds') total += s.seconds; // time-boxed
      else total += setupSec + (s.seconds != null ? s.seconds : s.reps[1] * secPerRep) * sides;
    }
  }
  return total;
}
