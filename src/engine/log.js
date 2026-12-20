// The self-paced workout log: the plan as sections of sets to tick off, and the draft edits that tick them.
// Pure: no clock, no DOM, no storage. Every function that changes a draft returns a new one.

export const EFFORT_CHOICES = [["easy", "Easy"], ["right", "About right"], ["hard", "Hard"]];

const TITLES = { warmup: 'Warm-up', cooldown: 'Cool-down' };
const weighted = (ex) => ex?.loadType === 'pair' || ex?.loadType === 'single';

// One section per block: { blockIndex, type, title, minutes, restSec, entries }.
// Each entry has one slot id per planned set; a rounds block has none (rounds are counted instead).
export function logPlan(workout, exercisesById) {
  return workout.blocks.map((block, blockIndex) => {
    const { type, items, rounds } = block;
    const timed = type === 'emom' || type === 'rounds';
    let title = TITLES[type];
    if (type === 'pair' || type === 'straight') title = 'Lifts';
    else if (type === 'emom') title = `Every minute, ${rounds} min`;
    else if (type === 'rounds') title = `Rounds, ${rounds} min`;
    else if (!title) throw new Error(`Unknown block type: ${type}`);
    const warm = type === 'warmup' || type === 'cooldown';

    const entries = items.map((item, i) => {
      const ex = exercisesById[item.exerciseId];
      if (!ex) throw new Error(`Unknown exercise: ${item.exerciseId}`);
      let count = 0;
      if (warm) count = 1;
      else if (type === 'emom') {
        for (let m = 1; m <= rounds; m++) if ((m - 1) % items.length === i) count++;
      } else if (type !== 'rounds') count = rounds ?? 1;
      const reps = item.reps ?? null;
      const loadFactor = item.loadFactor ?? null;
      const isWeighted = weighted(ex);
      return {
        exerciseId: item.exerciseId,
        blockIndex,
        reps,
        seconds: item.seconds ?? null,
        perSide: ex.sides === 2,
        tempo: item.tempo ?? null,
        loadFactor,
        warm,
        weighted: isWeighted,
        asks: isWeighted && !!reps && loadFactor == null && !warm,
        slots: Array.from({ length: count }, (_, n) => `b${blockIndex}:${item.exerciseId}:${n + 1}`),
      };
    });
    return { blockIndex, type, title, minutes: timed ? rounds : null, restSec: block.restSec ?? 0, entries };
  });
}

// The reps set n (1-based) starts at: last time's reps for that set, capped at the top of the range.
export function startReps(reps, n, last = []) {
  if (!reps) return null;
  const prev = last[n - 1] ?? last[last.length - 1];
  return prev == null ? reps[0] : Math.min(prev, reps[1]);
}

export const currentWeight = (draft, exerciseId) =>
  draft.overrides?.[exerciseId] ?? draft.weights?.[exerciseId]?.weight ?? null;

// What a set row shows: what was logged, else what was typed in, else the starting value.
export function slotValues(entry, slot, draft, last = []) {
  const logged = draft.log?.[slot];
  const edited = draft.edits?.[slot];
  const n = entry.slots.indexOf(slot) + 1;
  const reps = entry.reps == null ? null : (logged?.reps ?? edited?.reps ?? startReps(entry.reps, n, last));
  const weight = !entry.weighted || entry.reps == null ? null
    : (logged?.weight ?? edited?.weight ?? currentWeight(draft, entry.exerciseId));
  return { reps, weight, done: !!logged };
}

// Ticks a set on, or off again (its numbers stay on the row).
export function toggleSlot(draft, entry, slot, last = []) {
  const { reps, weight, done } = slotValues(entry, slot, draft, last);
  const log = { ...draft.log };
  const edits = { ...draft.edits };
  if (done) {
    delete log[slot];
    edits[slot] = { reps, weight };
  } else {
    log[slot] = { reps, weight };
  }
  return { ...draft, log, edits };
}

// Changes reps and/or weight of a set. A new weight also carries to the later sets of that exercise.
export function editSlot(draft, entry, slot, patch) {
  const clean = { ...patch };
  if (clean.reps != null) clean.reps = Math.max(0, clean.reps);
  const where = draft.log?.[slot] ? 'log' : 'edits';
  const next = { ...draft, [where]: { ...draft[where], [slot]: { ...draft[where]?.[slot], ...clean } } };
  if (patch.weight !== undefined) next.overrides = { ...draft.overrides, [entry.exerciseId]: patch.weight };
  return next;
}

export const setRounds = (draft, blockIndex, n) => ({ ...draft, rounds: { ...draft.rounds, [blockIndex]: Math.max(0, n) } });

export const entryDone = (entry, draft) => entry.slots.length > 0 && entry.slots.every((s) => !!draft.log?.[s]);

export function progress(sections, draft) {
  let done = 0;
  let total = 0;
  for (const slot of sections.flatMap((s) => s.entries.flatMap((e) => e.slots))) {
    total++;
    if (draft.log?.[slot]) done++;
  }
  return { done, total };
}

// The sets to save when the workout ends, in plan order.
export function setsFromLog(sections, draft) {
  const sets = [];
  for (const section of sections) {
    const base = (entry) => ({
      exerciseId: entry.exerciseId,
      plannedReps: entry.reps?.[1] ?? null,
      plannedWeight: entry.weighted && entry.reps ? (draft.weights?.[entry.exerciseId]?.weight ?? null) : null,
    });
    const warm = (entry) => (entry.warm ? { warm: true } : {});
    for (const entry of section.entries) {
      for (const slot of entry.slots) {
        const hit = draft.log?.[slot];
        if (hit) sets.push({ exerciseId: entry.exerciseId, reps: hit.reps, weight: hit.weight, ...base(entry), ...warm(entry) });
      }
    }
    if (section.type === 'rounds') {
      for (let r = draft.rounds?.[section.blockIndex] ?? 0; r > 0; r--) {
        for (const entry of section.entries) {
          const weight = entry.weighted && entry.reps ? currentWeight(draft, entry.exerciseId) : null;
          sets.push({ exerciseId: entry.exerciseId, reps: entry.reps?.[1] ?? null, weight, ...base(entry), ...warm(entry) });
        }
      }
    }
  }
  return sets;
}

// Makes any draft usable by the log; an old player draft has its sets moved onto the plan's slots.
export function adoptDraft(draft, sections) {
  if (draft.log && typeof draft.log === 'object') {
    return { ...draft, edits: draft.edits ?? {}, overrides: draft.overrides ?? {}, rounds: draft.rounds ?? {} };
  }
  const free = {}; // exerciseId -> its slots in plan order
  for (const e of sections.flatMap((s) => s.entries)) (free[e.exerciseId] ??= []).push(...e.slots);
  const taken = {};
  const log = {};
  for (const set of draft.sets ?? []) {
    const k = taken[set.exerciseId] ?? 0;
    const slot = free[set.exerciseId]?.[k];
    if (slot === undefined) continue;
    taken[set.exerciseId] = k + 1;
    log[slot] = { reps: set.reps, weight: set.weight };
  }
  return { ...draft, log, edits: {}, overrides: draft.overrides ?? {}, rounds: {}, sets: [] };
}
