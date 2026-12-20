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
  ...["src", "styles", "data", "icons"].flatMap(walk),
  ...readdirSync(root).filter((f) => /\.(html|css|webmanifest)$/.test(f) || f === "version.json"),
].filter((f) => !f.endsWith(".DS_Store"));

test("every app file is in the precache list", () => {
  const missing = onDisk.filter((f) => !list.includes(f));
  assert.deepEqual(missing, [], `add to PRECACHE in sw.js: ${missing.join(", ")}`);
});

test("every precache entry exists", () => {
  const gone = list.filter((f) => f !== "./" && !existsSync(join(root, f)));
  assert.deepEqual(gone, []);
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

test("exercise pictures on disk match the ones listed in data/exercises.json", () => {
  const { exercises } = JSON.parse(readFileSync(join(root, "data/exercises.json"), "utf8"));
  const listed = [...new Set(exercises.flatMap((e) => e.images ?? []))].sort();
  assert.deepEqual(readdirSync(join(root, "images/exercises")).filter((f) => f.endsWith(".webp")).sort(), listed);
  assert.ok(sw.includes('"images/exercises/"') && sw.includes("e.images"), "sw precaches the listed pictures");
});
