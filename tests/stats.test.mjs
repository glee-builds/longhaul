import { test } from "node:test";
import assert from "node:assert/strict";
import { weekRings, monthGrid, exerciseHistory, liftLog, allTime, records, workoutDays, dayKey } from "../src/engine/stats.js";

const at = (y, m, d, hh = 12, mm = 0) => new Date(y, m - 1, d, hh, mm).toISOString();
const set = (exerciseId, reps, weight, extra = {}) => ({ exerciseId, reps, weight, ...extra });

test("weekRings: Monday start, deleted and warm ignored", () => {
  // Wed 2026-12-09; week is Mon 7 to Sun 13. Sun 6 at 23:30 belongs to the previous week.
  const sessions = [
    { id: "a", date: at(2026, 12, 7, 0, 5), startedAt: at(2026, 12, 7, 0, 0), sets: [set("x", 10, 20), set("w", null, null, { warm: true })] },
    { id: "b", date: at(2026, 12, 6, 23, 30), startedAt: at(2026, 12, 6, 23, 0), sets: [set("x", 10, 20)] },
    { id: "c", date: at(2026, 12, 8), startedAt: at(2026, 12, 8), sets: [set("x", 10, 20), set("x", 10, 20)], deleted: true },
    { id: "d", date: at(2026, 12, 9), startedAt: at(2026, 12, 9), sets: [set("x", 8, 20), set("x", 8, 20)] },
  ];
  assert.deepEqual(weekRings(sessions, at(2026, 12, 9)), { sessions: 2, sessionGoal: 3, sets: 3, setGoal: 36 });
});

test("monthGrid: a month starting on Sunday has six leading blanks", () => {
  const g = monthGrid(2026, 1); // Feb 1 2026 is a Sunday; 28 days
  assert.equal(g.length, 5);
  assert.deepEqual(g[0].slice(0, 6), Array(6).fill(null));
  assert.deepEqual(g[0][6], { day: 1, key: "2026-02-01" });
  assert.deepEqual(g[4][5], { day: 28, key: "2026-02-28" }); // index 6 + 27 = 33
  assert.equal(g[4][6], null);
  assert.ok(g.every((w) => w.length === 7));
});

test("monthGrid: Monday start has no lead; December 2026 starts Tuesday", () => {
  assert.equal(monthGrid(2025, 11)[0][0].day, 1); // Dec 1 2025 is a Monday
  const dec = monthGrid(2026, 11);
  assert.equal(dec[0][0], null);
  assert.equal(dec[0][1].day, 1);
});

test("workoutDays uses the local day, so 23:30 stays put; deleted ignored", () => {
  const s = [{ date: at(2026, 12, 3, 23, 30) }, { date: at(2026, 12, 4), deleted: true }];
  assert.deepEqual([...workoutDays(s)], ["2026-12-03"]);
  assert.equal(dayKey(at(2026, 12, 3, 23, 30)), "2026-12-03");
});

test("exerciseHistory: oldest first, most-used weight, warm and deleted ignored", () => {
  const sessions = [
    { date: at(2026, 12, 5), sets: [set("sq", 10, 25), set("sq", 10, 25), set("sq", 8, 30), set("other", 5, 99)] },
    { date: at(2026, 12, 1), sets: [set("sq", 10, 20), set("sq", 10, 25)] }, // tie -> heavier
    { date: at(2026, 12, 3), sets: [set("sq", 10, 99)], deleted: true },
    { date: at(2026, 12, 4), sets: [set("sq", null, null, { warm: true })] },
  ];
  const h = exerciseHistory(sessions, "sq");
  assert.deepEqual(h.map((x) => x.weight), [25, 25]);
  assert.equal(h[0].date, at(2026, 12, 1));
  assert.equal(h[1].sets.length, 3);
});

test("allTime: counts live sessions, lifting sets, minutes", () => {
  const sessions = [
    { date: at(2026, 12, 1, 10, 30), startedAt: at(2026, 12, 1, 10, 0), sets: [set("x", 8, 5), set("w", null, null, { warm: true })] },
    { date: at(2026, 12, 2, 10, 20), startedAt: at(2026, 12, 2, 10, 0), sets: [set("x", 8, 5)], deleted: true },
    { date: at(2026, 12, 3, 23, 30), startedAt: at(2026, 12, 3, 23, 0), sets: [set("x", 8, 5), set("x", 8, 5)] },
  ];
  assert.deepEqual(allTime(sessions), { workouts: 2, sets: 3, minutes: 60 });
});

test("records: heaviest first, weighted only, deleted ignored", () => {
  const ex = [{ id: "a", loadType: "pair" }, { id: "b", loadType: "single" }, { id: "c", loadType: "bodyweight" }, { id: "d", loadType: "pair" }];
  const sessions = [
    { date: at(2026, 12, 1), sets: [set("a", 10, 20), set("b", 8, 35), set("c", 20, null), set("d", 8, 50)] },
    { date: at(2026, 12, 2), sets: [set("d", 8, 60)], deleted: true },
  ];
  assert.deepEqual(records(sessions, ex).map((r) => [r.exerciseId, r.weight]), [["d", 50], ["b", 35], ["a", 20]]);
});

test("liftLog: newest first, best set per session, warm-ups and deleted out", () => {
  const sessions = [
    { id: "a", date: at(2026, 12, 1), sets: [set("sq", 10, 20), set("sq", 12, 20), set("sq", 8, 25)] },
    { id: "b", date: at(2026, 12, 5), sets: [set("sq", 10, 25), set("sq", 12, 25), set("sq", 5, 99, { warm: true }), set("x", 1, 1)] },
    { id: "c", date: at(2026, 12, 3), sets: [set("sq", 10, 99)], deleted: true },
  ];
  const l = liftLog(sessions, "sq");
  assert.deepEqual(l.sessions.map((r) => r.sessionId), ["b", "a"]);
  assert.equal(l.sessions[0].sets.length, 2);
  assert.equal(l.sessions[0].best, 1); // tie on weight: more reps
  assert.equal(l.sessions[1].best, 2); // heaviest
  assert.deepEqual(l.record, { weight: 25, reps: 12, date: at(2026, 12, 5), sessionId: "b", index: 1 });
  assert.equal(l.recordSession, 0);
});

test("liftLog: bodyweight best is most reps; timed holds still list", () => {
  const l = liftLog([{ id: "a", date: at(2026, 12, 1), sets: [set("pu", 8, null), set("pu", 15, null), set("pu", 12, null)] }], "pu");
  assert.equal(l.sessions[0].best, 1);
  assert.deepEqual([l.record.weight, l.record.reps], [null, 15]);
  const t = liftLog([{ id: "a", date: at(2026, 12, 1), sets: [set("pl", null, null), set("pl", null, null)] }], "pl");
  assert.equal(t.sessions[0].sets.length, 2);
  assert.equal(t.sessions[0].best, 0);
});

test("liftLog: empty history", () => {
  assert.deepEqual(liftLog([], "sq"), { sessions: [], record: null, recordSession: -1 });
  assert.equal(liftLog([{ id: "a", date: at(2026, 12, 1), sets: [set("sq", 5, 5, { warm: true })] }], "sq").record, null);
});

test("muscleSets: this week only, one count per set, warm and deleted ignored", async () => {
  const { muscleSets, MUSCLES } = await import("../src/engine/stats.js");
  const byId = { bench: { muscle: "chest" }, curl: { muscle: "biceps" }, jack: { muscle: null } };
  const set = (exerciseId, warm) => ({ exerciseId, reps: 10, weight: 10, ...(warm ? { warm: true } : {}) });
  const sessions = [
    { date: new Date(2026, 11, 8, 9).toISOString(), sets: [set("bench"), set("bench"), set("curl"), set("bench", true), set("jack"), set("gone")] },
    { date: new Date(2026, 11, 6, 9).toISOString(), sets: [set("bench")] }, // the week before
    { date: new Date(2026, 11, 9, 9).toISOString(), deleted: true, sets: [set("curl")] },
  ];
  const out = muscleSets(sessions, byId, new Date(2026, 11, 9, 12));
  assert.equal(out.length, MUSCLES.length);
  assert.deepEqual(out.filter((m) => m.sets).map((m) => [m.id, m.sets]), [["chest", 2], ["biceps", 1]]);
});
