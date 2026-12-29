import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { validateAll, loadData } from "../tools/validate-data.mjs";
import { expandWorkout, estimateSeconds } from "../src/engine/sequence.js";

const real = loadData(fileURLToPath(new URL("../data", import.meta.url)));

// Returns the problems for a mutated deep copy of the real data.
function broken(mutate) {
  const d = structuredClone(real);
  mutate(d);
  return validateAll(d.exercises, d.programs);
}
const prog = (d, id) => d.programs.find((p) => p.id === id);
const lift = (d, id, w = 0, b = 1) => prog(d, id).workouts[w].blocks[b];
const hasProblem = (problems, re) => assert.ok(problems.some((m) => re.test(m)), `no problem matching ${re} in:\n${problems.join("\n")}`);

test("real data validates clean", () => {
  assert.deepEqual(validateAll(real.exercises, real.programs), []);
});

test("real data has 100 exercises and 24 programs, and every live exercise is used", () => {
  assert.equal(real.exercises.length, 100);
  assert.equal(real.programs.length, 24);
  const ids = real.programs.map((p) => p.id);
  for (const id of ["busy-weeks-minimum", "carry-grip-core", "density-circuits", "full-body-foundation", "power-athleticism", "push-pull-strength", "single-leg-strength-balance", "slow-controlled", "strength-mobility-flow", "strong-back-loose-hips"]) assert.ok(ids.includes(id), `${id} missing`);
  const used = new Set(real.programs.flatMap((p) => p.workouts.flatMap((w) => w.blocks.flatMap((b) => b.items.map((i) => i.exerciseId)))));
  for (const e of real.exercises) {
    if (e.retired) assert.ok(!used.has(e.id), `retired ${e.id} is still used by a program`);
    else assert.ok(used.has(e.id), `${e.id} unused`);
  }
  assert.ok(real.exercises.some((e) => e.retired), "expected at least one retired exercise");
});

test("unknown exerciseId", () => {
  hasProblem(broken((d) => { lift(d, "full-body-foundation").items[0].exerciseId = "nope"; }), /unknown exerciseId 'nope'/);
});

test("non-compound before compound", () => {
  hasProblem(broken((d) => {
    const b = lift(d, "push-pull-strength", 3, 2); // single-leg RDL + curl
    b.items.reverse();
  }), /comes after a non-compound/);
});

test("missing warmup", () => {
  hasProblem(broken((d) => { prog(d, "full-body-foundation").workouts[0].blocks.shift(); }), /start with a warmup/);
});

test("missing cooldown", () => {
  hasProblem(broken((d) => { prog(d, "full-body-foundation").workouts[0].blocks.pop(); }), /end with a cooldown/);
});

test("push-pull workouts not alternating", () => {
  hasProblem(broken((d) => { prog(d, "push-pull-strength").workouts[1].focus = "push"; }), /must alternate/);
});

test("push workout with a pull compound", () => {
  hasProblem(broken((d) => { lift(d, "push-pull-strength", 0, 2).items[0].exerciseId = "one-arm-row"; }), /push workout has pull compound/);
});

test("full-body workout missing a pull", () => {
  hasProblem(broken((d) => {
    const b = lift(d, "full-body-foundation", 0, 2);
    b.items[1].exerciseId = "db-bench-press"; // replaces the row
  }), /needs a pull compound/);
});

test("barbell in equipment", () => {
  hasProblem(broken((d) => { d.exercises[11].equipment = ["barbell"]; }), /'barbell' not allowed/);
});

test("duplicate exercise id", () => {
  hasProblem(broken((d) => { d.exercises.push(structuredClone(d.exercises[0])); }), /duplicate id/);
});

test("bad rep range and bad id", () => {
  const p = broken((d) => {
    lift(d, "full-body-foundation").items[0].reps = [12, 8];
    d.exercises[0].id = "Bad_Id";
  });
  hasProblem(p, /lo < hi/);
  hasProblem(p, /kebab-case/);
});

test("small made-up data is checked too", () => {
  const ex = [{ id: "x", name: "X", pattern: "squat", compound: true, sides: 1, loadType: "bodyweight", equipment: [], intro: "i", tip: "t", cues: ["a", "b", "c", "d"], startHint: 10 }];
  hasProblem(validateAll(ex, []), /startHint must be null/);
});

// A tiny valid mobility program over made-up exercises, for the new program kinds.
const mk = (id, pattern, compound = false) => ({ id, name: id, pattern, muscle: pattern === "mobility" ? null : pattern === "core" ? "core" : "quads", compound, sides: 1, loadType: "timed", equipment: [], intro: "i", tip: "t", cues: ["a", "b", "c", "d"], startHint: null, images: [] });
const tiny = (pattern, focus, ids) => {
  const block = (type, rounds = 1) => ({ type, rounds, restSec: 0, items: ids.map((exerciseId) => ({ exerciseId, seconds: 30 })) });
  return { id: "p", name: "P", summary: "s", pattern, level: 1, sessions: 3, workouts: [{ id: "w", name: "W", focus, blocks: [block("warmup"), block("pair", 2), block("cooldown")] }] };
};
const tinyEx = [mk("stretch", "mobility"), mk("plank", "core"), mk("squat", "squat", true)];

test("mobility and mixed are program kinds; mobility and conditioning are focuses", () => {
  assert.deepEqual(validateAll(tinyEx, [tiny("mobility", "mobility", ["stretch", "plank"])]), []);
  assert.deepEqual(validateAll(tinyEx, [tiny("mixed", "conditioning", ["squat", "stretch"])]), []);
});

test("mixed programs have no compound-lift requirements", () => {
  assert.deepEqual(validateAll(tinyEx, [tiny("mixed", "full", ["stretch"])]), []);
});

test("mobility program with a non-mobility exercise", () => {
  hasProblem(validateAll(tinyEx, [tiny("mobility", "mobility", ["stretch", "squat"])]), /mobility program has non-mobility exercise 'squat'/);
});

test("unknown program kind and focus are still rejected", () => {
  const p = validateAll(tinyEx, [tiny("yoga", "stretchy", ["stretch"])]);
  hasProblem(p, /bad pattern 'yoga'/);
  hasProblem(p, /bad focus 'stretchy'/);
});

// The big lifts: several joints, both sides at once, the heaviest loads, steady footing. Grouped so two lifts from one group are never
// forced into the same pair (two presses back to back would spoil the second).
const bigGroup = {
  "goblet-squat": "legs", "db-deadlift": "legs", "db-romanian-deadlift": "legs", "bodyweight-squat": "legs",
  "db-bench-press": "press", "incline-db-press": "press", "db-floor-press": "press", "seated-shoulder-press": "press", "arnold-press": "press", "push-up": "press",
  "bent-over-row": "pull",
};
const power = new Set(["db-jump-squat", "push-press", "db-snatch", "db-swing", "thruster", "burpee", "squat-jump"]);
const working = (w) => w.blocks.filter((b) => b.type !== "warmup" && b.type !== "cooldown");

test("a workout that has a big lift opens with one", () => {
  for (const p of real.programs) for (const w of p.workouts) {
    const ids = working(w).flatMap((b) => b.items.map((i) => i.exerciseId));
    if (!ids.some((id) => bigGroup[id])) continue;
    assert.ok(bigGroup[ids[0]] || power.has(ids[0]), `${p.id} / ${w.id} opens with ${ids[0]}`);
  }
});

test("the first pair is two big lifts when the workout has two that do not compete", () => {
  for (const p of real.programs) for (const w of p.workouts) {
    const pairs = working(w).filter((b) => b.type === "pair");
    if (!pairs.length) continue;
    const groups = new Set(pairs.flatMap((b) => b.items.map((i) => bigGroup[i.exerciseId])).filter(Boolean));
    if (groups.size < 2) continue;
    const first = pairs[0].items.map((i) => i.exerciseId);
    assert.ok(first.every((id) => bigGroup[id]), `${p.id} / ${w.id} first pair is ${first.join(" + ")}`);
  }
});

test("no workout is estimated at more than 45 minutes", () => {
  const byId = Object.fromEntries(real.exercises.map((e) => [e.id, e]));
  for (const p of real.programs) for (const w of p.workouts) {
    const min = Math.round(estimateSeconds(expandWorkout(w, byId)) / 60);
    assert.ok(min <= 45, `${p.id} / ${w.id} is about ${min} minutes`);
  }
});

test("every lift has a target muscle from the list, and a bad one is reported", () => {
  const { exercises } = real;
  for (const e of exercises) if (["push", "pull", "squat", "hinge", "core"].includes(e.pattern)) assert.ok(e.muscle, e.id);
  hasProblem(validateAll([{ ...mk("x", "squat"), muscle: "legs" }], []), /bad muscle 'legs'/);
  hasProblem(validateAll([{ ...mk("x", "squat"), muscle: null }], []), /needs a muscle/);
});
