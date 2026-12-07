import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const sw = readFileSync(join(root, "sw.js"), "utf8");
const list = JSON.parse(sw.match(/const PRECACHE = (\[[\s\S]*?\n\]);/)[1].replace(/,\s*\]$/, "]"));

function walk(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
}
const onDisk = [
  ...["src", "styles", "data", "icons", "sounds", "drawings"].flatMap(walk),
  ...readdirSync(root).filter((f) => /\.(html|css|webmanifest)$/.test(f) || f === "version.json"),
].filter((f) => !f.endsWith(".DS_Store"));

// Voice clips are precached from sounds/voice/index.json, not the explicit list.
const VOICE_INDEX = "sounds/voice/index.json";
const DRAW_INDEX = "drawings/index.json"; // same for the line drawings
const isDrawing = (f) => f.startsWith("drawings/") && f !== DRAW_INDEX;
const isClip = (f) => f.startsWith("sounds/voice/") && f !== VOICE_INDEX;

// Written by a parallel change; they may not be on disk yet in this branch.
const EXPECTED_ABSENT_OK = ["src/state.js", "src/audio.js"];

test("every app file is in the precache list", () => {
  const missing = onDisk.filter((f) => !isClip(f) && !isDrawing(f) && !list.includes(f));
  assert.deepEqual(missing, [], `add to PRECACHE in sw.js: ${missing.join(", ")}`);
});

test("every precache entry exists (except the two expected files)", () => {
  const gone = list.filter((f) => f !== "./" && !EXPECTED_ABSENT_OK.includes(f) && !existsSync(join(root, f)));
  assert.deepEqual(gone, []);
  for (const f of EXPECTED_ABSENT_OK) assert.ok(list.includes(f), `${f} must be precached`);
  assert.equal(new Set(list).size, list.length, "duplicate entries");
});

test("sw VERSION matches version.json", () => {
  const v = JSON.parse(readFileSync(join(root, "version.json"), "utf8")).version;
  assert.equal(sw.match(/const VERSION = "([^"]+)"/)[1], v);
  assert.match(v, /^\d{4}-\d\d-\d\d-\d+$/);
});

test("sw does not skip waiting on its own", () => {
  const install = sw.slice(sw.indexOf('"install"'), sw.indexOf('"message"'));
  assert.ok(!install.includes("skipWaiting"));
});

test("voice clips on disk and in sounds/voice/index.json match exactly", () => {
  assert.ok(list.includes(VOICE_INDEX));
  assert.ok(sw.includes('"sounds/voice/"') && sw.includes("index.clips"), "sw precaches the clips in the index");
  const index = JSON.parse(readFileSync(join(root, VOICE_INDEX), "utf8"));
  const listed = Object.values(index.clips).map((c) => `sounds/voice/${c.file}`).sort();
  assert.deepEqual(onDisk.filter(isClip).sort(), listed);
  assert.ok(listed.length > 0);
  assert.ok(!list.some(isClip), "clips belong in the index, not PRECACHE");
});

test("drawings on disk and in drawings/index.json match exactly", () => {
  assert.ok(list.includes(DRAW_INDEX));
  assert.ok(sw.includes('"drawings/"') && sw.includes("pics.drawings"), "sw precaches the drawings in the index");
  const index = JSON.parse(readFileSync(join(root, DRAW_INDEX), "utf8"));
  assert.deepEqual(onDisk.filter(isDrawing).sort(), index.drawings.map((id) => `drawings/${id}.svg`).sort());
  const ids = new Set(JSON.parse(readFileSync(join(root, "data/exercises.json"), "utf8")).exercises.map((e) => e.id));
  for (const id of index.drawings) assert.ok(ids.has(id), `${id} is not an exercise`);
  for (const id of index.drawings) {
    const svg = readFileSync(join(root, `drawings/${id}.svg`), "utf8");
    assert.ok(!/<(script|image|text|linearGradient|radialGradient)|href=|http:\/\/(?!www\.w3\.org)/.test(svg), `${id}.svg has a forbidden element`);
  }
});
