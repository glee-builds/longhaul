import test from "node:test";
import assert from "node:assert/strict";
import { validateEquipment, describeLoads, backupFileName, lastBackupText, importResultSentence, startingWeightsSentence, syncStatusText } from "../src/screens/settings.js";
import { totalLine, minutesTaken, newestFirst } from "../src/screens/progress.js";

const good = { handleLb: 7.5, platePairs: { "1.25": 2, "2.5": 2, "5": 2, "10": 2 }, maxLb: 45 };

test("validateEquipment accepts good values and returns numbers", () => {
  const r = validateEquipment({ ...good, handleLb: "10", maxLb: "50" });
  assert.equal(r.ok, true);
  assert.equal(r.equipment.handleLb, 10);
  assert.equal(r.equipment.maxLb, 50);
});

test("validateEquipment rejects bad handle, max and plate counts", () => {
  for (const bad of [
    { ...good, handleLb: "" }, { ...good, handleLb: 0 }, { ...good, handleLb: "abc" },
    { ...good, maxLb: -1 }, { ...good, maxLb: 5 },
    { ...good, platePairs: { ...good.platePairs, "5": 7 } },
    { ...good, platePairs: { ...good.platePairs, "5": 1.5 } },
    { ...good, platePairs: { ...good.platePairs, "5": -1 } },
  ]) {
    const r = validateEquipment(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.ok(r.error.length > 10);
  }
});

test("describeLoads", () => {
  assert.equal(describeLoads([7.5, 10, 12.5]), "7.5, 10, 12.5 lb");
  assert.equal(describeLoads([1, 2, 3, 4, 5, 6, 7, 8, 9, 45]), "1, 2, 3 ... 45 lb");
  assert.equal(describeLoads([]), "none");
});

test("backupFileName uses the local date", () => {
  assert.equal(backupFileName(new Date(2026, 0, 5, 23, 59)), "longhaul-backup-2026-01-05.json");
});

test("lastBackupText", () => {
  const now = "2026-12-06T12:00:00Z";
  assert.equal(lastBackupText(null, now), "Last backup: never");
  assert.equal(lastBackupText("junk", now), "Last backup: never");
  assert.equal(lastBackupText("2026-12-06T08:00:00Z", now), "Last backup: today");
  assert.equal(lastBackupText("2026-12-05T08:00:00Z", now), "Last backup: yesterday");
  assert.equal(lastBackupText("2026-12-01T12:00:00Z", now), "Last backup: 5 days ago");
});

test("result sentences", () => {
  assert.equal(importResultSentence({ added: 12, updated: 3 }), "Added 12, updated 3. Nothing was deleted.");
  assert.equal(startingWeightsSentence({ set: [1], kept: [], unknown: [1, 2] }), "Set 1 starting weight. Kept 0 you have already trained. 2 not recognised.");
});

test("progress helpers", () => {
  assert.equal(totalLine([{ sets: [1, 2] }, { sets: [1] }]), "2 workouts · 3 sets");
  assert.equal(totalLine([{ sets: [1] }]), "1 workout · 1 set");
  assert.equal(minutesTaken({ startedAt: "2026-01-01T10:00:00Z", date: "2026-01-01T10:42:20Z" }), 42);
  assert.equal(minutesTaken({ date: "2026-01-01T10:00:00Z" }), null);
  assert.deepEqual(newestFirst([{ id: "a", date: "2026-01-01" }, { id: "b", date: "2026-02-01" }]).map((s) => s.id), ["b", "a"]);
});

test("syncStatusText", () => {
  assert.equal(syncStatusText({ lastSync: null, error: null }), "Not synced yet.");
  assert.match(syncStatusText({ lastSync: "2026-12-06T12:00:00Z", error: null }), /^Last synced: /);
  assert.equal(syncStatusText({ lastSync: "2026-12-06T12:00:00Z", error: "Could not reach the sync server." }), "Last sync failed. Could not reach the sync server.");
});

test("healthShortcutUrl opens the named shortcut with whole minutes", async () => {
  const { healthShortcutUrl, HEALTH_SHORTCUT } = await import("../src/screens/summary.js");
  assert.equal(HEALTH_SHORTCUT, "Long Haul Health");
  assert.equal(healthShortcutUrl(38), "shortcuts://run-shortcut?name=Long%20Haul%20Health&input=text&text=38");
  assert.equal(healthShortcutUrl(37.6), "shortcuts://run-shortcut?name=Long%20Haul%20Health&input=text&text=38");
  assert.equal(healthShortcutUrl(0), "shortcuts://run-shortcut?name=Long%20Haul%20Health&input=text&text=1");
});
