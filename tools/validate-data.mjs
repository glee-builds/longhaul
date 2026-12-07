// Checks data/exercises.json, data/programs/*.json and data/lines.json.
// Usage: node tools/validate-data.mjs   (prints problems, exits 1 if any)
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, dirname } from "node:path";

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PATTERNS = ["squat", "hinge", "push", "pull", "carry", "core", "mobility", "power"];
const LOAD_TYPES = ["pair", "single", "bodyweight", "timed"];
const EQUIPMENT = ["dumbbell", "bench"];
const PROGRAM_PATTERNS = ["full-body", "push-pull", "rotating-emphasis", "heavy-light"];
const FOCUSES = ["full", "push", "pull", "legs", "heavy", "light"];
const BLOCK_TYPES = ["warmup", "pair", "straight", "emom", "rounds", "cooldown"];
const LIFT_BLOCKS = ["pair", "straight", "emom", "rounds"];
// intro and tip are filled from the exercise itself, the rest from the live workout.
const PLACEHOLDERS = ["name", "weight", "reps", "set", "sets", "seconds", "intro", "tip"];
const REQUIRED_LINES = [
  "exercise-intro-full", "exercise-intro-single", "exercise-intro-per-side",
  "exercise-intro-bodyweight", "exercise-intro-timed", "set-short", "rest-next",
  "halfway", "workout-start", "workout-done", "eased-back", "weight-up", "weight-down",
];

const isStr = (v) => typeof v === "string" && v.trim() !== "";
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isInt = (v) => Number.isInteger(v);

function checkExercises(exercises, p) {
  const seen = new Set();
  if (!Array.isArray(exercises)) return p.push("exercises.json: 'exercises' must be an array");
  for (const e of exercises) {
    const w = `exercise '${e?.id}'`;
    if (!isStr(e.id) || !KEBAB.test(e.id)) p.push(`${w}: id must be kebab-case`);
    if (seen.has(e.id)) p.push(`${w}: duplicate id`);
    seen.add(e.id);
    for (const f of ["name", "intro", "tip"]) if (!isStr(e[f])) p.push(`${w}: missing ${f}`);
    if (!PATTERNS.includes(e.pattern)) p.push(`${w}: bad pattern '${e.pattern}'`);
    if (typeof e.compound !== "boolean") p.push(`${w}: compound must be true or false`);
    if (![1, 2].includes(e.sides)) p.push(`${w}: sides must be 1 or 2`);
    if (!LOAD_TYPES.includes(e.loadType)) p.push(`${w}: bad loadType '${e.loadType}'`);
    if (!Array.isArray(e.equipment)) p.push(`${w}: equipment must be an array`);
    else for (const q of e.equipment) if (!EQUIPMENT.includes(q)) p.push(`${w}: equipment '${q}' not allowed (dumbbell and bench only)`);
    if (!Array.isArray(e.cues) || e.cues.length !== 4 || !e.cues.every(isStr)) p.push(`${w}: cues must be 4 non-empty strings`);
    const unloaded = e.loadType === "bodyweight" || e.loadType === "timed";
    if (unloaded ? e.startHint !== null : !(isNum(e.startHint) && e.startHint > 0)) {
      p.push(`${w}: startHint must be ${unloaded ? "null" : "a positive number"}`);
    }
    if (e.compound === true && ["mobility", "core"].includes(e.pattern)) p.push(`${w}: ${e.pattern} moves cannot be compound`);
  }
}

function checkProgram(prog, byId, p) {
  const pw = `program '${prog?.id}'`;
  if (!isStr(prog.id) || !KEBAB.test(prog.id)) p.push(`${pw}: id must be kebab-case`);
  for (const f of ["name", "summary"]) if (!isStr(prog[f])) p.push(`${pw}: missing ${f}`);
  if (!PROGRAM_PATTERNS.includes(prog.pattern)) p.push(`${pw}: bad pattern '${prog.pattern}'`);
  if (![1, 2, 3].includes(prog.level)) p.push(`${pw}: level must be 1, 2 or 3`);
  if (!(isInt(prog.sessions) && prog.sessions > 0)) p.push(`${pw}: sessions must be a positive integer`);
  if (!Array.isArray(prog.workouts) || prog.workouts.length === 0) return p.push(`${pw}: workouts must be a non-empty array`);

  const wIds = new Set();
  prog.workouts.forEach((wk, wi) => {
    const w = `${pw} workout '${wk?.id}'`;
    if (!isStr(wk.id) || !KEBAB.test(wk.id)) p.push(`${w}: id must be kebab-case`);
    if (wIds.has(wk.id)) p.push(`${w}: duplicate id`);
    wIds.add(wk.id);
    if (!isStr(wk.name)) p.push(`${w}: missing name`);
    if (!FOCUSES.includes(wk.focus)) p.push(`${w}: bad focus '${wk.focus}'`);
    const blocks = wk.blocks;
    if (!Array.isArray(blocks) || blocks.length < 3) return p.push(`${w}: needs warmup, lifting and cooldown blocks`);
    if (blocks[0].type !== "warmup") p.push(`${w}: must start with a warmup block`);
    if (blocks.at(-1).type !== "cooldown") p.push(`${w}: must end with a cooldown block`);

    const compounds = [];
    let sawIsolation = false;
    for (const [bi, b] of blocks.entries()) {
      const bw = `${w} block ${bi}`;
      if (!BLOCK_TYPES.includes(b.type)) p.push(`${bw}: bad type '${b.type}'`);
      if (!(isNum(b.rounds) && b.rounds > 0)) p.push(`${bw}: rounds must be a positive number`);
      if (!(isNum(b.restSec) && b.restSec >= 0)) p.push(`${bw}: restSec must be 0 or more`);
      if (!Array.isArray(b.items) || b.items.length === 0) { p.push(`${bw}: items must be a non-empty array`); continue; }
      for (const item of b.items) {
        const ex = byId.get(item.exerciseId);
        if (!ex) { p.push(`${bw}: unknown exerciseId '${item.exerciseId}'`); continue; }
        const hasReps = item.reps !== undefined, hasSecs = item.seconds !== undefined;
        if (hasReps === hasSecs) p.push(`${bw} '${item.exerciseId}': give reps or seconds, not both or neither`);
        if (hasReps) {
          const r = item.reps;
          if (!(Array.isArray(r) && r.length === 2 && isInt(r[0]) && isInt(r[1]) && r[0] > 0)) p.push(`${bw} '${item.exerciseId}': reps must be [lo, hi]`);
          else if (b.type === "pair" || b.type === "straight") { if (!(r[0] < r[1])) p.push(`${bw} '${item.exerciseId}': rep range needs lo < hi`); }
        }
        if (hasSecs && !(isNum(item.seconds) && item.seconds > 0)) p.push(`${bw} '${item.exerciseId}': seconds must be positive`);
        if (!LIFT_BLOCKS.includes(b.type)) continue;
        if (ex.compound) {
          if (sawIsolation) p.push(`${w}: compound '${ex.id}' comes after a non-compound lift`);
          compounds.push(ex);
        } else sawIsolation = true;
      }
    }

    const has = (pat) => compounds.some((c) => c.pattern === pat);
    if (prog.pattern === "full-body") {
      for (const pat of ["squat", "hinge", "push", "pull"]) if (!has(pat)) p.push(`${w}: full-body workout needs a ${pat} compound`);
    }
    if (prog.pattern === "push-pull") {
      const want = wi % 2 === 0 ? "push" : "pull";
      if (wk.focus !== want) p.push(`${w}: push-pull workouts must alternate push, pull (position ${wi + 1} should be ${want}, got '${wk.focus}')`);
      const banned = wk.focus === "push" ? ["hinge", "pull"] : wk.focus === "pull" ? ["squat", "push"] : [];
      for (const c of compounds) if (banned.includes(c.pattern)) p.push(`${w}: ${wk.focus} workout has ${c.pattern} compound '${c.id}'`);
    }
  });
}

function checkLines(lines, p) {
  const map = lines?.lines;
  if (!map || typeof map !== "object") return p.push("lines.json: missing 'lines' object");
  for (const id of REQUIRED_LINES) if (!(id in map)) p.push(`lines.json: missing line '${id}'`);
  for (const [id, t] of Object.entries(map)) {
    if (!isStr(t)) { p.push(`line '${id}': must be a non-empty string`); continue; }
    for (const m of t.matchAll(/\{([^}]*)\}/g)) if (!PLACEHOLDERS.includes(m[1])) p.push(`line '${id}': unknown placeholder {${m[1]}}`);
  }
}

export function validateAll(exercises, programs, lines) {
  const p = [];
  checkExercises(exercises, p);
  const byId = new Map((Array.isArray(exercises) ? exercises : []).map((e) => [e.id, e]));
  const progIds = new Set();
  for (const prog of programs) {
    if (progIds.has(prog.id)) p.push(`program '${prog.id}': duplicate id`);
    progIds.add(prog.id);
    checkProgram(prog, byId, p);
  }
  checkLines(lines, p);
  return p;
}

export function loadData(root) {
  const read = (f) => JSON.parse(readFileSync(join(root, f), "utf8"));
  const dir = join(root, "programs");
  const programs = readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "index.json").sort().map((f) => read(`programs/${f}`));
  return { exercises: read("exercises.json").exercises, programs, lines: read("lines.json") };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
  const { exercises, programs, lines } = loadData(root);
  const problems = validateAll(exercises, programs, lines);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log(`OK: ${exercises.length} exercises, ${programs.length} programs`);
}
