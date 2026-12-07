import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore, memoryBackend, mergeRecords } from "../src/store.js";

const T1 = "2026-01-01T10:00:00.000Z";
const T2 = "2026-01-02T10:00:00.000Z";
const T3 = "2026-01-03T10:00:00.000Z";
const fresh = () => createStore(memoryBackend());
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const snapshot = async (store) => (await store.exportAll(T1)).tables;
const sorted = (tables) => Object.fromEntries(Object.entries(tables).map(([t, l]) => [t, [...l].sort(byId)]));

test("put without id generates one and sets updatedAt", async () => {
  const s = fresh();
  const rec = await s.put("sessions", { programId: "p", sets: [] }, T1);
  assert.equal(typeof rec.id, "string");
  assert.ok(rec.id.length > 0);
  assert.equal(rec.updatedAt, T1);
  assert.deepEqual(await s.get("sessions", rec.id), rec);
});

test("put preserves other fields and replaces updatedAt", async () => {
  const s = fresh();
  const rec = await s.put("sessions", { id: "s1", updatedAt: T1, programId: "p", sets: [{ reps: 8 }] }, T2);
  assert.deepEqual(rec, { id: "s1", updatedAt: T2, programId: "p", sets: [{ reps: 8 }] });
});

test("put rejects an unknown table and a bad now", async () => {
  const s = fresh();
  await assert.rejects(s.put("nope", { id: "x" }, T1));
  await assert.rejects(s.put("sessions", { id: "x" }, "not a date"));
});

test("stored records are copies, not shared objects", async () => {
  const s = fresh();
  const rec = await s.put("sessions", { id: "s1", sets: [] }, T1);
  rec.sets.push("changed");
  assert.deepEqual((await s.get("sessions", "s1")).sets, []);
});

test("remove hides the record from all() and get() but export keeps the tombstone", async () => {
  const s = fresh();
  await s.put("sessions", { id: "s1" }, T1);
  await s.put("sessions", { id: "s2" }, T1);
  await s.remove("sessions", "s1", T2);
  assert.deepEqual((await s.all("sessions")).map((r) => r.id), ["s2"]);
  assert.equal(await s.get("sessions", "s1"), null);
  const dump = await s.exportAll(T3);
  assert.equal(dump.app, "longhaul");
  assert.equal(dump.version, 1);
  assert.equal(dump.exportedAt, T3);
  assert.deepEqual(dump.tables.sessions.find((r) => r.id === "s1"), { id: "s1", updatedAt: T2, deleted: true });
});

test("round trip: export, import into a fresh store, same data", async () => {
  const a = fresh();
  await a.put("sessions", { id: "s1", sets: [{ reps: 10 }] }, T1);
  await a.put("exerciseStates", { id: "goblet-squat", weight: 20, lastDone: null }, T1);
  await a.put("enrollments", { id: "prog", nextWorkoutIndex: 1, active: true }, T2);
  await a.put("settings", { id: "settings", voice: "full" }, T2);
  await a.remove("sessions", "gone", T2);
  const b = fresh();
  const result = await b.importMerge(await a.exportAll(T3));
  assert.deepEqual(result, { added: 5, updated: 0, skipped: 0 });
  assert.deepEqual(sorted(await snapshot(b)), sorted(await snapshot(a)));
});

test("merging two diverged stores gives the same result both ways", async () => {
  const base = fresh();
  await base.put("sessions", { id: "shared", note: "base" }, T1);
  await base.put("sessions", { id: "edited-on-a", note: "base" }, T1);
  await base.put("sessions", { id: "edited-on-b", note: "base" }, T1);
  const baseDump = await base.exportAll(T1);

  const a = fresh(); await a.importMerge(baseDump);
  const b = fresh(); await b.importMerge(baseDump);
  await a.put("sessions", { id: "only-a" }, T2);
  await a.put("sessions", { id: "edited-on-a", note: "a" }, T2);
  await a.put("sessions", { id: "shared", note: "a" }, T2);
  await b.put("sessions", { id: "only-b" }, T2);
  await b.put("sessions", { id: "edited-on-b", note: "b" }, T2);
  await b.put("sessions", { id: "shared", note: "b" }, T3); // b's edit is newer
  await b.put("settings", { id: "settings", voice: "off" }, T2);

  const dumpA = await a.exportAll(T3);
  const dumpB = await b.exportAll(T3);
  await a.importMerge(dumpB);
  await b.importMerge(dumpA);

  const sa = sorted(await snapshot(a));
  assert.deepEqual(sa, sorted(await snapshot(b)));
  assert.deepEqual(sa.sessions.map((r) => r.id), ["edited-on-a", "edited-on-b", "only-a", "only-b", "shared"]);
  assert.equal(sa.sessions.find((r) => r.id === "shared").note, "b");
  assert.equal(sa.sessions.find((r) => r.id === "edited-on-a").note, "a");
  assert.equal(sa.settings[0].voice, "off");
});

test("a delete wins over an older edit and loses to a newer one", async () => {
  const deleter = fresh();
  await deleter.put("sessions", { id: "s1", note: "orig" }, T1);
  await deleter.remove("sessions", "s1", T2);
  const tomb = await deleter.exportAll(T3);

  const olderEdit = fresh();
  await olderEdit.put("sessions", { id: "s1", note: "edit" }, T1);
  assert.deepEqual(await olderEdit.importMerge(tomb), { added: 0, updated: 1, skipped: 0 });
  assert.deepEqual(await olderEdit.all("sessions"), []);

  const newerEdit = fresh();
  await newerEdit.put("sessions", { id: "s1", note: "edit" }, T3);
  assert.deepEqual(await newerEdit.importMerge(tomb), { added: 0, updated: 0, skipped: 1 });
  assert.equal((await newerEdit.get("sessions", "s1")).note, "edit");

  // the newer edit travels back and revives the record on the deleting device
  await deleter.importMerge(await newerEdit.exportAll(T3));
  assert.equal((await deleter.get("sessions", "s1")).note, "edit");
});

test("importing the same dump twice changes nothing the second time", async () => {
  const a = fresh();
  await a.put("sessions", { id: "s1" }, T1);
  await a.remove("sessions", "s2", T2);
  const dump = await a.exportAll(T3);
  const b = fresh();
  await b.put("sessions", { id: "local" }, T1);
  await b.importMerge(dump);
  const after1 = await snapshot(b);
  assert.deepEqual(await b.importMerge(dump), { added: 0, updated: 0, skipped: 2 });
  assert.deepEqual(await snapshot(b), after1);
});

test("equal updatedAt keeps the existing record, compared as times not strings", async () => {
  const s = fresh();
  await s.put("sessions", { id: "s1", note: "local" }, T1);
  const same = { app: "longhaul", version: 1, tables: { sessions: [{ id: "s1", updatedAt: "2026-01-01T10:00:00Z", note: "incoming" }] } };
  assert.deepEqual(await s.importMerge(same), { added: 0, updated: 0, skipped: 1 });
  assert.equal((await s.get("sessions", "s1")).note, "local");
  // a later time written with an offset still wins even though it sorts lower as a string
  const later = { app: "longhaul", version: 1, tables: { sessions: [{ id: "s1", updatedAt: "2026-01-01T06:00:01-04:00", note: "later" }] } };
  assert.deepEqual(await s.importMerge(later), { added: 0, updated: 1, skipped: 0 });
  assert.equal((await s.get("sessions", "s1")).note, "later");
});

test("import never drops local records missing from the dump", async () => {
  const s = fresh();
  await s.put("sessions", { id: "keep" }, T1);
  await s.importMerge({ app: "longhaul", version: 1, tables: { sessions: [] } });
  assert.equal((await s.all("sessions")).length, 1);
});

test("unknown tables in a dump are ignored", async () => {
  const s = fresh();
  const res = await s.importMerge({ app: "longhaul", version: 1, tables: { futureThing: "not even a list", sessions: [{ id: "s1", updatedAt: T1 }] } });
  assert.deepEqual(res, { added: 1, updated: 0, skipped: 0 });
});

const good = () => ({ app: "longhaul", version: 1, tables: { sessions: [{ id: "new", updatedAt: T2 }, { id: "s1", updatedAt: T3, note: "x" }] } });
const withBadRecord = (rec) => { const d = good(); d.tables.sessions.push(rec); return d; };
const malformed = {
  "not an object": () => null,
  "wrong app": () => ({ ...good(), app: "other" }),
  "wrong version": () => ({ ...good(), version: 2 }),
  "tables missing": () => ({ app: "longhaul", version: 1 }),
  "tables is an array": () => ({ app: "longhaul", version: 1, tables: [] }),
  "table not an array": () => ({ ...good(), tables: { ...good().tables, settings: { id: "settings" } } }),
  "record not an object": () => withBadRecord("x"),
  "record missing id": () => withBadRecord({ updatedAt: T1 }),
  "record with numeric id": () => withBadRecord({ id: 5, updatedAt: T1 }),
  "record with bad date": () => withBadRecord({ id: "bad", updatedAt: "yesterday" }),
  "record missing date": () => withBadRecord({ id: "bad" }),
};
for (const [name, make] of Object.entries(malformed)) {
  test(`malformed dump (${name}) throws and changes nothing`, async () => {
    const s = fresh();
    await s.put("sessions", { id: "s1", note: "local" }, T1);
    const before = await snapshot(s);
    await assert.rejects(s.importMerge(make()), (err) => err instanceof Error && err.message.length > 0);
    assert.deepEqual(await snapshot(s), before);
  });
}

test("mergeRecords is pure and counts correctly", () => {
  const local = [{ id: "a", updatedAt: T1 }, { id: "b", updatedAt: T2 }];
  const incoming = [{ id: "a", updatedAt: T2 }, { id: "b", updatedAt: T1 }, { id: "c", updatedAt: T1 }];
  const localCopy = structuredClone(local);
  const incomingCopy = structuredClone(incoming);
  const r = mergeRecords(local, incoming);
  assert.deepEqual(local, localCopy);
  assert.deepEqual(incoming, incomingCopy);
  assert.deepEqual([r.added, r.updated, r.skipped], [1, 1, 1]);
  assert.deepEqual(r.merged.sort(byId), [{ id: "a", updatedAt: T2 }, { id: "b", updatedAt: T2 }, { id: "c", updatedAt: T1 }]);
});

test("importing src/store.js in Node does not touch indexedDB", async () => {
  assert.equal(globalThis.indexedDB, undefined);
  const { indexedDbBackend } = await import("../src/store.js");
  await assert.rejects(indexedDbBackend().getAll("sessions"), /can't save data/);
});
