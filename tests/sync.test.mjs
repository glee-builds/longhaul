import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore, memoryBackend } from "../src/store.js";
import { newCode, normalizeCode, normalizeServer, formatCode, deriveKeys, encryptExport, decryptExport, createSync } from "../src/sync.js";
import { handle } from "../sync-server/worker.js";

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const SERVER = "https://sync.example";
const ORIGIN = "https://app.example";

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

function fakeKv() {
  const m = new Map();
  return { map: m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } };
}

// The real Worker handler behind a fetch function, with call counting and an "offline" switch.
function fakeServer() {
  const env = { BLOBS: fakeKv(), ALLOWED_ORIGIN: ORIGIN };
  const server = { env, puts: 0, offline: false };
  server.fetch = async (url, init = {}) => {
    if (server.offline) throw new TypeError("fetch failed");
    if (init.method === "PUT") server.puts++;
    const { signal, cache, ...rest } = init;
    return handle(new Request(url, rest), env);
  };
  return server;
}

let clock = Date.parse("2026-03-01T10:00:00Z");
const now = () => new Date(clock += 1000).toISOString();

function device(server, code) {
  const store = createStore(memoryBackend());
  const sync = createSync({ store, fetch: (...a) => server.fetch(...a), storage: memoryStorage(), now });
  if (code) assert.deepEqual(sync.configure({ server: SERVER, code }), { ok: true });
  return { store, sync };
}

const ids = async (store, table) => (await store.all(table)).map((r) => r.id).sort();

test("newCode: 20 characters from the alphabet, and different each time", () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const c = newCode();
    assert.equal(c.length, 20);
    assert.ok([...c].every((ch) => ALPHABET.includes(ch)), c);
    seen.add(c);
  }
  assert.equal(seen.size, 200);
});

test("code and server normalizing", () => {
  const c = newCode();
  assert.equal(normalizeCode(formatCode(c).toUpperCase()), c);
  assert.equal(formatCode("abcdefghjkmnpqrstuvw"), "abcde fghjk mnpqr stuvw");
  assert.equal(normalizeCode("too short"), null);
  assert.equal(normalizeCode("abcdefghjkmnpqrstuv0"), null); // 0 is not in the alphabet
  assert.equal(normalizeServer("https://x.example/"), "https://x.example");
  assert.equal(normalizeServer("http://localhost:8787"), "http://localhost:8787");
  assert.equal(normalizeServer("http://x.example"), null);
  assert.equal(normalizeServer("not a url"), null);
});

test("deriveKeys gives a 64-hex storeId that depends on the code", async () => {
  const a = await deriveKeys("abcdefghjkmnpqrstuvw");
  const b = await deriveKeys("abcdefghjkmnpqrstuvx");
  assert.match(a.storeId, /^[0-9a-f]{64}$/);
  assert.notEqual(a.storeId, b.storeId);
  assert.equal((await deriveKeys("abcdefghjkmnpqrstuvw")).storeId, a.storeId);
});

test("encrypt/decrypt round trip; fresh IV each time; wrong key fails", async () => {
  const { key } = await deriveKeys(newCode());
  const { key: other } = await deriveKeys(newCode());
  const obj = { app: "longhaul", tables: { sessions: [{ id: "s1", note: "é" }] } };
  const b1 = await encryptExport(obj, key);
  const b2 = await encryptExport(obj, key);
  assert.deepEqual(Object.keys(b1).sort(), ["data", "iv", "v"]);
  assert.notEqual(b1.iv, b2.iv);
  assert.deepEqual(await decryptExport(b1, key), obj);
  await assert.rejects(decryptExport(b1, other));
  await assert.rejects(decryptExport({ ...b1, data: b2.data }, key)); // tampered
});

test("first sync against an empty server uploads", async () => {
  const server = fakeServer();
  const a = device(server, newCode());
  await a.store.put("sessions", { id: "s1" }, now());
  assert.deepEqual(await a.sync.syncNow(), { ok: true, changed: false });
  assert.equal(server.puts, 1);
  assert.equal(server.env.BLOBS.map.size, 1);
  const st = a.sync.status();
  assert.equal(st.on, true);
  assert.equal(st.error, null);
  assert.ok(st.lastSync);
});

test("two devices converge: nothing lost, nothing doubled, deletes stay deleted", async () => {
  const server = fakeServer();
  const code = newCode();
  const a = device(server, code);
  const b = device(server, code);
  await a.store.put("sessions", { id: "shared", note: "x" }, now());
  await a.sync.syncNow();
  await b.sync.syncNow();
  assert.deepEqual(await ids(b.store, "sessions"), ["shared"]);

  // A logs a session and deletes the shared one; B logs one while offline.
  await a.store.put("sessions", { id: "from-a" }, now());
  await a.store.remove("sessions", "shared", now());
  server.offline = true;
  await b.store.put("sessions", { id: "from-b" }, now());
  assert.equal((await b.sync.syncNow()).ok, false);
  server.offline = false;
  await a.sync.syncNow();

  for (let i = 0; i < 2; i++) { await b.sync.syncNow(); await a.sync.syncNow(); }
  for (const d of [a, b]) {
    assert.deepEqual(await ids(d.store, "sessions"), ["from-a", "from-b"]);
    assert.equal(await d.store.get("sessions", "shared"), null);
    assert.equal(d.sync.status().error, null);
  }
  const all = (await a.store.exportAll(now())).tables.sessions;
  assert.equal(all.length, 3); // two sessions + one tombstone, no duplicates
});

test("wrong code or damaged blob: no PUT, local data untouched, error status", async () => {
  const server = fakeServer();
  const code = newCode();
  const a = device(server, code);
  await a.store.put("sessions", { id: "mine" }, now());
  // Someone who knows the storeId puts a blob made with a different key there.
  const { storeId } = await deriveKeys(code);
  const { key: wrong } = await deriveKeys(newCode());
  const bad = JSON.stringify(await encryptExport({ app: "longhaul", version: 1, tables: {} }, wrong));
  await server.env.BLOBS.put(storeId, bad);
  const before = await a.store.exportAll("2026-01-01T00:00:00Z");

  const r = await a.sync.syncNow();
  assert.equal(r.ok, false);
  assert.match(r.error, /wrong code or damaged data/i);
  assert.equal(server.puts, 0);
  assert.equal(server.env.BLOBS.map.get(storeId), bad);
  assert.deepEqual(await a.store.exportAll("2026-01-01T00:00:00Z"), before);
  assert.match(a.sync.status().error, /wrong code/i);
});

test("a decryptable blob that is not a valid export also changes nothing", async () => {
  const server = fakeServer();
  const code = newCode();
  const a = device(server, code);
  const { storeId, key } = await deriveKeys(code);
  await server.env.BLOBS.put(storeId, JSON.stringify(await encryptExport({ app: "other" }, key)));
  const r = await a.sync.syncNow();
  assert.equal(r.ok, false);
  assert.equal(server.puts, 0);
});

test("network error: local data intact, error status set, never throws", async () => {
  const server = fakeServer();
  server.offline = true;
  const a = device(server, newCode());
  await a.store.put("sessions", { id: "keep" }, now());
  const r = await a.sync.syncNow();
  assert.equal(r.ok, false);
  assert.match(r.error, /could not reach/i);
  assert.deepEqual(await ids(a.store, "sessions"), ["keep"]);
  assert.match(a.sync.status().error, /could not reach/i);
});

test("joining with a code that has nothing stored does not upload", async () => {
  const server = fakeServer();
  const a = device(server);
  assert.equal(a.sync.configure({ server: SERVER, code: newCode(), join: true }).ok, true);
  const r = await a.sync.syncNow();
  assert.equal(r.ok, false);
  assert.match(r.error, /nothing is stored/i);
  assert.equal(server.puts, 0);
});

test("configure validates; turnOff forgets the config but keeps data", async () => {
  const server = fakeServer();
  const a = device(server);
  assert.equal(a.sync.configure({ server: "http://x.example", code: newCode() }).ok, false);
  assert.equal(a.sync.configure({ server: SERVER, code: "nope" }).ok, false);
  assert.deepEqual(a.sync.status(), { on: false });
  assert.deepEqual(await a.sync.syncNow(), { ok: false, off: true });
  a.sync.configure({ server: SERVER, code: newCode() });
  await a.store.put("sessions", { id: "keep" }, now());
  a.sync.turnOff();
  assert.deepEqual(a.sync.status(), { on: false });
  assert.deepEqual(await ids(a.store, "sessions"), ["keep"]);
});

// ---- Worker handler ----

const ID = "a".repeat(64);
const req = (path, init = {}) => new Request(`https://w.example${path}`, init);
const blob = JSON.stringify({ v: 1, iv: "AAAA", data: "BBBB" });

test("worker: bad paths are 404, bad methods 405", async () => {
  const env = { BLOBS: fakeKv(), ALLOWED_ORIGIN: ORIGIN };
  for (const p of ["/", "/v1/", "/v1/abc", `/v1/${"A".repeat(64)}`, `/v2/${ID}`, `/v1/${ID}/x`]) {
    assert.equal((await handle(req(p), env)).status, 404, p);
  }
  for (const method of ["POST", "DELETE", "PATCH"]) {
    const res = await handle(req(`/v1/${ID}`, { method, body: method === "DELETE" ? null : blob }), env);
    assert.equal(res.status, 405, method);
  }
});

test("worker: GET after PUT returns the same body; GET before is 404", async () => {
  const env = { BLOBS: fakeKv(), ALLOWED_ORIGIN: ORIGIN };
  assert.equal((await handle(req(`/v1/${ID}`), env)).status, 404);
  const put = await handle(req(`/v1/${ID}`, { method: "PUT", body: blob }), env);
  assert.equal(put.status, 204);
  const got = await handle(req(`/v1/${ID}`), env);
  assert.equal(got.status, 200);
  assert.equal(await got.text(), blob);
  assert.equal(got.headers.get("Cache-Control"), "no-store");
});

test("worker: malformed JSON, wrong keys and oversize bodies are refused", async () => {
  const env = { BLOBS: fakeKv(), ALLOWED_ORIGIN: ORIGIN };
  const put = (body) => handle(req(`/v1/${ID}`, { method: "PUT", body }), env);
  for (const body of ["{not json", "[]", "null", JSON.stringify({ v: 1, iv: "a" }), JSON.stringify({ v: 1, iv: "a", data: "b", extra: 1 }), JSON.stringify({ v: 2, iv: "a", data: "b" })]) {
    assert.equal((await put(body)).status, 400, body);
  }
  const big = JSON.stringify({ v: 1, iv: "a", data: "x".repeat(1024 * 1024) });
  assert.equal((await put(big)).status, 413);
  assert.equal(env.BLOBS.map.size, 0);
});

test("worker: CORS only for the allowed origin, and preflight works", async () => {
  const env = { BLOBS: fakeKv(), ALLOWED_ORIGIN: ORIGIN };
  const pre = await handle(req(`/v1/${ID}`, { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "PUT" } }), env);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.match(pre.headers.get("Access-Control-Allow-Methods"), /PUT/);
  assert.match(pre.headers.get("Access-Control-Allow-Headers"), /Content-Type/);
  const other = await handle(req(`/v1/${ID}`, { headers: { Origin: "https://evil.example" } }), env);
  assert.equal(other.headers.get("Access-Control-Allow-Origin"), null);
  const noEnv = await handle(req(`/v1/${ID}`, { headers: { Origin: ORIGIN } }), { BLOBS: fakeKv() });
  assert.equal(noEnv.headers.get("Access-Control-Allow-Origin"), null);
});

test("configure without a server uses the built-in one", () => {
  const sync = createSync({ store: null, fetch: null, storage: memoryStorage(), now });
  assert.deepEqual(sync.configure({ code: newCode() }), { ok: true });
  assert.match(sync.status().server, /^https:\/\//);
});
