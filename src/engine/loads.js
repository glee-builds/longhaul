// Dumbbell loads: which per-dumbbell weights the handle and plates can make.
// Weights are lb per dumbbell. Math runs in hundredths of a pound (integers) so 1.25 lb plates never drift.

const toCents = (lb) => Math.round(lb * 100);
const toLb = (cents) => cents / 100;

// Map of total (cents) -> plates per side (lb, largest first) for every makeable load.
function builds(equipment) {
  const { handleLb, platePairs = {}, maxLb = Infinity } = equipment;
  const max = toCents(maxLb);
  const sizes = Object.entries(platePairs)
    .map(([lb, pairs]) => [toCents(Number(lb)), pairs])
    .sort((a, b) => b[0] - a[0]);
  const out = new Map();
  // Largest sizes and counts are tried first, so the first build found for a load uses the most big plates.
  const walk = (i, total, plates) => {
    if (total > max) return;
    if (i === sizes.length) {
      if (!out.has(total)) out.set(total, plates.map(toLb));
      return;
    }
    const [size, pairs] = sizes[i];
    for (let k = pairs; k >= 0; k--) walk(i + 1, total + 2 * size * k, [...plates, ...Array(k).fill(size)]);
  };
  walk(0, toCents(handleLb), []);
  return out;
}

export function makeableLoads(equipment) {
  return [...builds(equipment).keys()].sort((a, b) => a - b).map(toLb);
}

// filter().pop() instead of findLast: older iPad Safari lacks findLast.
export function snapDown(weight, equipment) {
  const loads = makeableLoads(equipment);
  return loads.filter((l) => toCents(l) <= toCents(weight)).pop() ?? loads[0];
}

// Ties go to the lighter load.
export function snapNearest(weight, equipment) {
  const w = toCents(weight);
  return makeableLoads(equipment).reduce((best, l) =>
    Math.abs(toCents(l) - w) < Math.abs(toCents(best) - w) ? l : best);
}

export function stepUp(weight, equipment) {
  return makeableLoads(equipment).find((l) => toCents(l) > toCents(weight)) ?? weight;
}

export function stepDown(weight, equipment) {
  return makeableLoads(equipment).filter((l) => toCents(l) < toCents(weight)).pop() ?? weight;
}

export function platesFor(weight, equipment) {
  return builds(equipment).get(toCents(weight)) ?? null;
}

// What to do to each end of each dumbbell to go from one per-dumbbell load to another, or null when nothing changes.
// Assumes the plates on now are the usual build for that load (the one platesFor shows).
// shortcut: uses the usual builds, not the fewest plate moves; upgrade if swaps feel wasteful.
export function plateChange(from, to, equipment) {
  if (from == null || to == null || toCents(from) === toCents(to)) return null;
  const a = platesFor(from, equipment);
  const b = platesFor(to, equipment);
  if (!a || !b) return `Set each dumbbell to ${toLb(toCents(to))} lb`;
  const off = [...a];
  const on = [];
  for (const p of b) {
    const k = off.indexOf(p);
    if (k >= 0) off.splice(k, 1); else on.push(p);
  }
  const list = (ps) => ps.map((p) => String(toLb(toCents(p)))).join(' + ');
  if (!off.length) return `Add ${list(on)} to each end`;
  if (!on.length) return `Take ${list(off)} off each end`;
  return `Take ${list(off)} off each end, then add ${list(on)}`;
}
