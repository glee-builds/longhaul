// The self-paced workout log: the plan as sections of sets to tick off, and the draft edits that tick them.
// Pure: no clock, no DOM, no storage. Every function that changes a draft returns a new one.

export const EFFORT_CHOICES = [["easy", "Easy"], ["right", "About right"], ["hard", "Hard"]];

const TITLES = { warmup: 'Warm-up', cooldown: 'Cool-down' };
const weighted = (ex) => ex?.loadType === 'pair' || ex?.loadType === 'single';

// What a block of exercises is called: "Stretches" when every move is mobility, "Moves" when none is weighted, else "Lifts".
export function liftsTitle(items, exercisesById) {
  const exs = items.map((it) => exercisesById[it.exerciseId]);
  if (exs.length > 0 && exs.every((ex) => ex?.pattern === 'mobility')) return 'Stretches';
  return exs.some(weighted) ? 'Lifts' : 'Moves';
}

// One section per block: { blockIndex, type, title, minutes, restSec, entries }.
// Each entry has one slot id per planned set; a rounds block has none (rounds are counted instead).
// swaps: draft.swaps, { "<blockIndex>:<originalExerciseId>": newExerciseId }; an entry uses the new lift's id (and slot ids),
// and keeps originalId so its swap and set count stay findable. A swap to an unknown exercise is ignored.
export function logPlan(workout, exercisesById, swaps = {}) {
  return workout.blocks.map((block, blockIndex) => {
    const { type, items, rounds } = block;
    const timed = type === 'emom' || type === 'rounds';
    let title = TITLES[type];
    if (type === 'pair' || type === 'straight') title = liftsTitle(items, exercisesById);
    else if (type === 'emom') title = `Every minute, ${rounds} min`;
    else if (type === 'rounds') title = `Rounds, ${rounds} min`;
    else if (!title) throw new Error(`Unknown block type: ${type}`);
    const warm = type === 'warmup' || type === 'cooldown';

    const entries = items.map((item, i) => {
      const originalId = item.exerciseId;
      const swapped = swaps?.[`${blockIndex}:${originalId}`];
      const exerciseId = swapped && exercisesById[swapped] ? swapped : originalId;
      const ex = exercisesById[exerciseId];
      if (!ex) throw new Error(`Unknown exercise: ${originalId}`);
      let count = 0;
      if (warm) count = 1;
      else if (type === 'emom') {
        for (let m = 1; m <= rounds; m++) if ((m - 1) % items.length === i) count++;
      } else if (type !== 'rounds') count = rounds ?? 1;
      const reps = item.reps ?? null;
      const loadFactor = item.loadFactor ?? null;
      const isWeighted = weighted(ex);
      return {
        exerciseId,
        originalId,
        blockIndex,
        reps,
        seconds: item.seconds ?? null,
        perSide: ex.sides === 2,
        tempo: item.tempo ?? null,
        loadFactor,
        warm,
        weighted: isWeighted,
        asks: isWeighted && !!reps && loadFactor == null && !warm,
        slots: Array.from({ length: count }, (_, n) => `b${blockIndex}:${exerciseId}:${n + 1}`),
        plannedCount: count,
        // Sets can be added or dropped on straight and pair lifts; emom sets are tied to the minutes, rounds have none.
        adjustable: count > 0 && !warm && type !== 'emom' && type !== 'rounds',
      };
    });
    return { blockIndex, type, title, minutes: timed ? rounds : null, restSec: block.restSec ?? 0, entries };
  });
}

// The block that gets the ramp-up note: the first pair or straight block with a loaded lift done for 6 reps or more.
// Fast, light power moves (3 to 5 reps) and bodyweight blocks need none. null when the workout has no such block.
export function rampUpBlock(sections) {
  const heavy = (e) => e.asks && e.reps[1] >= 6;
  return sections.find((s) => (s.type === 'pair' || s.type === 'straight') && s.entries.some(heavy))?.blockIndex ?? null;
}

// A superset: a pair of lifts done back to back with a short rest (30 s or less) after the two.
// Works on a log section (entries) or a raw program block (items).
export const SUPERSET_REST = 30;
export const isSuperset = (b) => b.type === 'pair' && (b.entries ?? b.items).length >= 2 && b.restSec > 0 && b.restSec <= SUPERSET_REST;

export const MAX_EXTRA_SETS = 3;
export const entryKey = (entry) => `${entry.blockIndex}:${entry.originalId}`;

// The sets an entry shows once the lifter has added or dropped some: at least 1, at most planned + 3.
export function setCountOf(entry, draft) {
  if (!entry.adjustable) return entry.slots.length;
  const n = draft.setCount?.[entryKey(entry)];
  return Number.isInteger(n) ? Math.min(entry.plannedCount + MAX_EXTRA_SETS, Math.max(1, n)) : entry.plannedCount;
}

// The planned sections with the draft's added and dropped sets applied. Slot ids of added sets continue the scheme.
export function withSetCounts(sections, draft) {
  return sections.map((section) => ({
    ...section,
    entries: section.entries.map((entry) => {
      const n = setCountOf(entry, draft);
      if (n === entry.slots.length) return entry;
      const slots = Array.from({ length: n }, (_, i) => entry.slots[i] ?? `b${entry.blockIndex}:${entry.exerciseId}:${i + 1}`);
      return { ...entry, slots };
    }),
  }));
}

// Everything the screen and the save need: the plan with the draft's swaps and set counts applied.
export const buildSections = (workout, exercisesById, draft) => withSetCounts(logPlan(workout, exercisesById, draft?.swaps), draft ?? {});

// Adds (delta 1) or drops (delta -1) the last set. A dropped set's logged and typed values go with it.
export function changeSetCount(draft, entry, delta) {
  if (!entry.adjustable) return draft;
  const have = entry.slots.length;
  const n = Math.min(entry.plannedCount + MAX_EXTRA_SETS, Math.max(1, have + delta));
  if (n === have) return draft;
  const next = { ...draft, setCount: { ...draft.setCount, [entryKey(entry)]: n } };
  if (n < have) {
    next.log = { ...draft.log };
    next.edits = { ...draft.edits };
    for (const slot of entry.slots.slice(n)) { delete next.log[slot]; delete next.edits[slot]; }
  }
  return next;
}

// "Same as last time": every set not yet ticked takes last session's reps and weight for its set number
// (the last set it had, when last time had fewer). Nothing is ticked. last: [{ reps, weight }].
export function fillFromLast(draft, entry, last = []) {
  if (entry.reps == null || !last.length) return draft;
  const edits = { ...draft.edits };
  let carried = null; // the weight the card then shows: the first filled set's
  entry.slots.forEach((slot, i) => {
    if (draft.log?.[slot]) return;
    const prev = last[i] ?? last[last.length - 1];
    if (prev.reps == null) return;
    const patch = { ...edits[slot], reps: prev.reps };
    if (entry.weighted && prev.weight != null) { patch.weight = prev.weight; carried ??= prev.weight; }
    edits[slot] = patch;
  });
  const next = { ...draft, edits };
  if (carried != null) next.overrides = { ...draft.overrides, [entry.exerciseId]: carried };
  return next;
}

// True when the button would change something: there is history, an open set, and an open set differs from it.
export function canFillFromLast(draft, entry, last = []) {
  if (entry.reps == null || !last.length) return false;
  const filled = fillFromLast(draft, entry, last);
  return entry.slots.some((slot) => {
    if (draft.log?.[slot]) return false;
    const a = slotValues(entry, slot, draft, last);
    const b = slotValues(entry, slot, filled, last);
    return a.reps !== b.reps || a.weight !== b.weight;
  });
}

// Exercises that can stand in for this entry's lift, best first, at most `limit`.
// exercises: the whole list. A swapped entry also offers its original first ({ original: true }), even if retired.
const NAME_NOISE = new Set(['dumbbell', 'single', 'arm', 'leg', 'one', 'the', 'and', 'bodyweight', 'seated', 'incline', 'half', 'kneeling', 'reverse', 'weighted', 'alternating']);
export function swapCandidates(entry, sections, exercises, limit = 6) {
  const byId = Object.fromEntries(exercises.map((e) => [e.id, e]));
  const cur = byId[entry.exerciseId];
  if (!cur || entry.warm || !entry.slots.length || entry.reps == null || cur.loadType === 'timed') return [];
  const used = new Set(sections.flatMap((s) => s.entries.map((e) => e.exerciseId)));
  const out = [];
  if (entry.originalId !== entry.exerciseId && byId[entry.originalId]) out.push({ exercise: byId[entry.originalId], original: true });
  const kind = (ex) => (weighted(ex) ? 'weighted' : ex.loadType === 'bodyweight' ? 'bodyweight' : 'other');
  // Closest first: a move that shares a name word with the current one (curl for curl, row for row), then the same load type.
  const words = (ex) => new Set((ex.name ?? ex.id).toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && !NAME_NOISE.has(w)));
  const mine = words(cur);
  const rank = (ex) => ([...words(ex)].some((w) => mine.has(w)) ? 0 : 2) + (ex.loadType === cur.loadType ? 0 : 1);
  const rest = exercises
    .filter((ex) => ex.pattern === cur.pattern && !ex.retired && !used.has(ex.id) && ex.pattern !== 'mobility' && kind(ex) === kind(cur) && !!ex.compound === !!cur.compound && ex.id !== entry.originalId)
    .sort((a, b) => rank(a) - rank(b) || (a.name ?? a.id).localeCompare(b.name ?? b.id));
  // A lift with a target muscle swaps only for lifts that train the same one, when there are any.
  const same = cur.muscle ? rest.filter((ex) => ex.muscle === cur.muscle) : [];
  for (const ex of same.length ? same : rest) out.push({ exercise: ex, original: false });
  return out.slice(0, limit);
}

// Puts newId in this entry's place for today. The old lift's ticked and typed sets are dropped.
// planned: the weight plan for newId ({ weight, source, ... }), kept only when the draft has none yet.
export function swapExercise(draft, entry, newId, planned = null) {
  const key = entryKey(entry);
  const swaps = { ...draft.swaps };
  if (newId === entry.originalId) delete swaps[key]; else swaps[key] = newId;
  const log = { ...draft.log };
  const edits = { ...draft.edits };
  for (const slot of entry.slots) { delete log[slot]; delete edits[slot]; }
  const weights = { ...draft.weights };
  if (planned && !weights[newId]) weights[newId] = planned;
  return { ...draft, swaps, log, edits, weights };
}

// The reps a set starts at with nothing to go on: 10 when the range allows it, else the bottom of the range.
export const DEFAULT_REPS = 10;
export const defaultReps = (reps) => (reps[0] <= DEFAULT_REPS && DEFAULT_REPS <= reps[1] ? DEFAULT_REPS : reps[0]);

// The reps set n (1-based) starts at. last: [{ reps, weight }] per set from last time.
// Last time's reps for that set (or the last one logged), capped at the top of the range, but only when
// today's weight is not heavier than that set's weight; then the bottom of the range. With no history, defaultReps.
export function startReps(reps, n, last = [], weight = null) {
  if (!reps) return null;
  const prev = last[n - 1] ?? last[last.length - 1];
  if (prev == null || prev.reps == null) return defaultReps(reps);
  if (prev.weight != null && weight != null && weight > prev.weight) return reps[0];
  return Math.min(prev.reps, reps[1]);
}

export const currentWeight = (draft, exerciseId) =>
  draft.overrides?.[exerciseId] ?? draft.weights?.[exerciseId]?.weight ?? null;

// What a set row shows: what was logged, else what was typed in, else the starting value.
export function slotValues(entry, slot, draft, last = []) {
  const logged = draft.log?.[slot];
  const edited = draft.edits?.[slot];
  const n = entry.slots.indexOf(slot) + 1;
  const weight = !entry.weighted || entry.reps == null ? null
    : (logged?.weight ?? edited?.weight ?? currentWeight(draft, entry.exerciseId));
  const reps = entry.reps == null ? null : (logged?.reps ?? edited?.reps ?? startReps(entry.reps, n, last, weight));
  return { reps, weight, done: !!logged };
}

const fmt = (lb) => String(Math.round(lb * 100) / 100);

// The weight to suggest for a lift and why, or null when there is nothing to suggest.
// planned: draft.weights[exerciseId]; change: state.lastChange(...) or null.
export function suggestion(entry, planned, change, last = []) {
  if (!entry.weighted || !entry.reps || planned?.weight == null) return null;
  const headline = `Suggested: ${fmt(planned.weight)} lb`;
  let reason;
  if (planned.eased) reason = 'A little lighter after time away.';
  else if (entry.loadFactor != null) reason = 'A lighter day on purpose.';
  else if (planned.source === 'history' && change && change.to === planned.weight) {
    if (change.change === 'up') reason = `Up from ${fmt(change.from)} lb. ${change.reason}`;
    else if (change.change === 'down') reason = `Down from ${fmt(change.from)} lb. ${change.reason}`;
    else reason = `Same as last time. ${change.reason}`;
  } else if (planned.source === 'history') reason = 'Your working weight.';
  else if (planned.source === 'similar') reason = 'A cautious start, based on your similar lifts.';
  else reason = 'A starting point. Change it if it feels off.';
  return { headline, reason };
}

// After a set that fell short of the bottom of the range with sets still to do: the next set to offer
// a lighter weight for, { slot, reps, weight } (reps and weight of the short set), or null.
export function shortHint(entry, draft) {
  if (!entry.weighted || !entry.reps) return null;
  let lastLogged = -1;
  entry.slots.forEach((s, i) => { if (draft.log?.[s]) lastLogged = i; });
  if (lastLogged < 0) return null;
  const hit = draft.log[entry.slots[lastLogged]];
  if (hit.reps == null || hit.reps >= entry.reps[0]) return null;
  const next = entry.slots.slice(lastLogged + 1).find((s) => !draft.log?.[s]);
  return next ? { slot: next, reps: hit.reps, weight: hit.weight } : null;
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
    return { ...draft, edits: draft.edits ?? {}, overrides: draft.overrides ?? {}, rounds: draft.rounds ?? {}, swaps: draft.swaps ?? {}, setCount: draft.setCount ?? {} };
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
  return { ...draft, log, edits: {}, overrides: draft.overrides ?? {}, rounds: {}, swaps: draft.swaps ?? {}, setCount: draft.setCount ?? {}, sets: [] };
}

// ---- jumping around the page: which block is open, and the chips that open one ----

// A block is done when all its sets are ticked; a rounds block when at least one round is counted.
export const sectionDone = (section, draft) =>
  section.type === 'rounds' ? (draft.rounds?.[section.blockIndex] ?? 0) > 0 : section.entries.every((e) => entryDone(e, draft));

// The block to open first: the first one with something left to do, else null (everything is done).
export function firstOpenBlock(sections, draft) {
  return sections.find((s) => !sectionDone(s, draft))?.blockIndex ?? null;
}

// The block to open once `section` has just been finished: the next unfinished one after it, else null.
export function nextOpenBlock(sections, draft, section) {
  return sections.find((s) => s.blockIndex > section.blockIndex && !sectionDone(s, draft))?.blockIndex ?? null;
}

// The jump chips: one for the whole warm-up, one for the whole cool-down, one per lift or move in the blocks between.
// { key, blockIndex, entryIndex, label, done }. entryIndex is 0 for a whole-section chip.
export function chipList(sections, draft, exercisesById = {}) {
  const chips = [];
  for (const s of sections) {
    if (s.type === 'warmup' || s.type === 'cooldown') {
      chips.push({ key: `${s.blockIndex}`, blockIndex: s.blockIndex, entryIndex: 0, label: s.title, done: sectionDone(s, draft) });
      continue;
    }
    s.entries.forEach((e, i) => chips.push({
      key: `${s.blockIndex}-${i}`, blockIndex: s.blockIndex, entryIndex: i,
      label: exercisesById[e.exerciseId]?.name ?? e.exerciseId,
      done: e.slots.length > 0 ? entryDone(e, draft) : sectionDone(s, draft),
    }));
  }
  return chips;
}

// The chip to mark as current: the wanted one if it lies in the open block, else that block's first chip, else none.
export function activeChipKey(chips, openBlock, wanted = null) {
  if (openBlock == null) return null;
  const inBlock = chips.filter((c) => c.blockIndex === openBlock);
  return (inBlock.find((c) => c.key === wanted) ?? inBlock[0])?.key ?? null;
}

// Every set ticked: time to offer "Finish workout" in the strip.
export const allTicked = (sections, draft) => {
  const { done, total } = progress(sections, draft);
  return total > 0 && done >= total;
};
