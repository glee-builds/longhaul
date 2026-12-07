// Turns a workout (blocks of items) into the flat list of steps the coach walks through.
// Pure: no clock, no DOM, no storage.

const endsLifting = (blocks, i) => !blocks[i + 1] || blocks[i + 1].type === 'cooldown';

export function expandWorkout(workout, exercisesById, { restScale = 1 } = {}) {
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
    steps.push({ kind: 'rest', blockIndex, blockType: block.type, seconds: Math.round(block.restSec * restScale) });
  };

  blocks.forEach((block, bi) => {
    const { type, items, rounds = 1 } = block;
    if (type === 'warmup' || type === 'cooldown') {
      items.forEach((item) => addItem(item, bi, type, 1, 1));
    } else if (type === 'pair') {
      for (let r = 1; r <= rounds; r++) {
        items.forEach((item) => addItem(item, bi, type, r, rounds));
        addRest(block, bi, r === rounds);
      }
    } else if (type === 'straight') {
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

  // Each rest names what comes after it.
  let after = null;
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s.kind === 'rest' && after) s.next = after;
    else if (s.exerciseId && (s.kind === 'work' || s.kind === 'hold')) after = { exerciseId: s.exerciseId, set: s.set };
  }

  const lastBlock = Math.max(blocks.length - 1, 0);
  steps.push({ kind: 'done', blockIndex: lastBlock, blockType: blocks[lastBlock]?.type });
  return steps;
}

export function estimateSeconds(steps, { secPerRep = 3.5, setupSec = 15, introSec = 12 } = {}) {
  let total = 0;
  for (const s of steps) {
    const sides = s.perSide ? 2 : 1;
    if (s.kind === 'intro') total += introSec;
    else if (s.kind === 'rest') total += s.seconds;
    else if (s.kind === 'work' || s.kind === 'hold') {
      if (s.blockType === 'emom' || s.blockType === 'rounds') total += s.seconds; // time-boxed
      else total += setupSec + (s.seconds != null ? s.seconds : s.reps[1] * secPerRep) * sides;
    }
  }
  return total;
}
