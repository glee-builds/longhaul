// Device storage with soft deletes and a merge, so two devices can share history.
// Every record has a string `id` and an ISO `updatedAt`. A delete keeps a
// tombstone { id, updatedAt, deleted: true } so the delete can travel to the other device.

export const TABLES = ["sessions", "exerciseStates", "enrollments", "settings"];

const time = (iso) => (typeof iso === "string" ? Date.parse(iso) : NaN);

function checkTable(table) {
  if (!TABLES.includes(table)) throw new Error(`Unknown table "${table}".`);
}

function checkNow(now) {
  if (Number.isNaN(time(now))) throw new Error(`"now" must be an ISO date string, got ${JSON.stringify(now)}.`);
}

// Pure. Later updatedAt wins; equal keeps the local record. Local records missing
// from `incoming` are always kept.
export function mergeRecords(localList, incomingList) {
  const byId = new Map(localList.map((r) => [r.id, r]));
  let added = 0, updated = 0, skipped = 0;
  for (const rec of incomingList) {
    const have = byId.get(rec.id);
    if (!have) { byId.set(rec.id, rec); added++; }
    else if (time(rec.updatedAt) > time(have.updatedAt)) { byId.set(rec.id, rec); updated++; }
    else skipped++;
  }
  return { merged: [...byId.values()], added, updated, skipped };
}

// Throws a plain-language Error on the first problem. Unknown tables are ignored.
function validateDump(dump) {
  if (!dump || typeof dump !== "object") throw new Error("This file is not a Longhaul export.");
  if (dump.app !== "longhaul") throw new Error("This file is not a Longhaul export.");
  if (dump.version !== 1) throw new Error(`This export is version ${dump.version}; this app reads version 1 only.`);
  if (!dump.tables || typeof dump.tables !== "object" || Array.isArray(dump.tables)) {
    throw new Error("This export has no tables, so it may be damaged.");
  }
  for (const table of TABLES) {
    const list = dump.tables[table];
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw new Error(`The "${table}" part of this export is not a list, so it may be damaged.`);
    list.forEach((rec, i) => {
      if (!rec || typeof rec !== "object" || Array.isArray(rec)) {
        throw new Error(`Item ${i + 1} in "${table}" is not a record, so the export may be damaged.`);
      }
      if (typeof rec.id !== "string" || rec.id === "") throw new Error(`Item ${i + 1} in "${table}" has no id, so the export may be damaged.`);
      if (Number.isNaN(time(rec.updatedAt))) throw new Error(`Item ${i + 1} in "${table}" has a bad date, so the export may be damaged.`);
    });
  }
}

export function createStore(backend) {
  return {
    async get(table, id) {
      checkTable(table);
      const rec = await backend.get(table, id);
      return rec && !rec.deleted ? rec : null;
    },

    async all(table) {
      checkTable(table);
      return (await backend.getAll(table)).filter((r) => !r.deleted);
    },

    async put(table, record, now) {
      checkTable(table);
      checkNow(now);
      const rec = { ...record, id: record.id ?? globalThis.crypto.randomUUID(), updatedAt: now };
      await backend.put(table, rec);
      return rec;
    },

    async remove(table, id, now) {
      checkTable(table);
      checkNow(now);
      const tomb = { id, updatedAt: now, deleted: true };
      await backend.put(table, tomb);
      return tomb;
    },

    async exportAll(now) {
      const tables = {};
      for (const t of TABLES) tables[t] = await backend.getAll(t);
      return { app: "longhaul", version: 1, exportedAt: now, tables };
    },

    async importMerge(dump) {
      validateDump(dump); // before any write: a bad file changes nothing
      const plans = [];
      const totals = { added: 0, updated: 0, skipped: 0 };
      for (const t of TABLES) {
        const local = await backend.getAll(t);
        const { merged, added, updated, skipped } = mergeRecords(local, dump.tables[t] ?? []);
        const localSet = new Set(local);
        plans.push([t, merged.filter((r) => !localSet.has(r))]);
        totals.added += added; totals.updated += updated; totals.skipped += skipped;
      }
      // shortcut: writes are one record at a time, so a crash mid-import leaves part of it applied.
      // Re-importing the same file finishes it (merge is idempotent). Use one transaction if sync needs it.
      for (const [t, changed] of plans) for (const rec of changed) await backend.put(t, rec);
      return totals;
    },
  };
}

export function memoryBackend() {
  const tables = new Map(TABLES.map((t) => [t, new Map()]));
  const table = (t) => tables.get(t);
  return {
    async get(t, id) { const r = table(t).get(id); return r ? structuredClone(r) : null; },
    async getAll(t) { return [...table(t).values()].map((r) => structuredClone(r)); },
    async put(t, rec) { table(t).set(rec.id, structuredClone(rec)); },
  };
}

// Browser only, untested until Phase 2. Opens lazily so importing this file in Node never touches indexedDB.
export function indexedDbBackend(dbName = "longhaul") {
  let dbPromise = null;
  const open = () => (dbPromise ??= new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new Error("This browser can't save data on the device."));
    const req = globalThis.indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      for (const t of TABLES) if (!req.result.objectStoreNames.contains(t)) req.result.createObjectStore(t, { keyPath: "id" });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close(); // let a newer version of the app upgrade
      resolve(db);
    };
    req.onerror = () => reject(new Error(`Could not open saved data: ${req.error?.message ?? "unknown error"}.`));
    req.onblocked = () => reject(new Error("Saved data is in use by another open copy of this app. Close other tabs and try again."));
  }).catch((err) => { dbPromise = null; throw err; }));

  const run = async (t, mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(t, mode);
      const req = fn(tx.objectStore(t));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(new Error(`Could not ${mode === "readonly" ? "read" : "save"} data: ${tx.error?.message ?? "unknown error"}.`));
    });
  };

  return {
    get: async (t, id) => (await run(t, "readonly", (s) => s.get(id))) ?? null,
    getAll: (t) => run(t, "readonly", (s) => s.getAll()),
    put: async (t, rec) => { await run(t, "readwrite", (s) => s.put(rec)); },
  };
}
