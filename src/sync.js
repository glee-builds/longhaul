// Sync between devices through a server that only ever sees encrypted blobs.
// The secret code never leaves the device: the server gets a hash of it (storeId) and
// AES-GCM ciphertext made with a key derived from it. Server address and code stay in
// localStorage on each device; everything store.exportAll() returns is synced (the
// workout in progress is a localStorage draft, so it never leaves the device).

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no i, l, o, 0, 1
const CODE_LENGTH = 20;
const CONFIG_KEY = "longhaul.sync";
const TIMEOUT_MS = 30000;
const enc = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

// Rejection sampling: 240 is the largest multiple of 30 that fits in a byte, so no modulo bias.
export function newCode() {
  let code = "";
  while (code.length < CODE_LENGTH) {
    for (const b of globalThis.crypto.getRandomValues(new Uint8Array(32))) {
      if (b < 240 && code.length < CODE_LENGTH) code += ALPHABET[b % ALPHABET.length];
    }
  }
  return code;
}

// Accepts the code as typed or pasted ("Abcde fghjk-..."); null if it is not a valid code.
export function normalizeCode(text) {
  const code = String(text ?? "").toLowerCase().replace(/[\s-]/g, "");
  return code.length === CODE_LENGTH && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
}

export const formatCode = (code) => code.match(/.{1,5}/g).join(" ");

// The app's own sync server, so there is no address to type. It only ever stores encrypted blobs.
export const DEFAULT_SERVER = "https://longhaul-sync.glee-builds.workers.dev";

// https only, except http://localhost for tests. Returns the address without a trailing slash, or null.
export function normalizeServer(text) {
  let u;
  try { u = new URL(String(text ?? "").trim()); } catch { return null; }
  const local = u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname);
  if ((u.protocol !== "https:" && !local) || u.username || u.password || u.search || u.hash) return null;
  return u.origin + u.pathname.replace(/\/+$/, "");
}

const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function deriveKeys(code) {
  const storeId = hex(await subtle().digest("SHA-256", enc.encode("longhaul-id:" + code)));
  const ikm = await subtle().importKey("raw", enc.encode(code), "HKDF", false, ["deriveKey"]);
  const key = await subtle().deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("longhaul-sync-v1"), info: enc.encode("data") },
    ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  return { storeId, key };
}

export async function encryptExport(obj, key) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12)); // fresh for every upload
  const data = await subtle().encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(obj)));
  return { v: 1, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

// Throws on a wrong key, a tampered blob or anything that is not our format.
export async function decryptExport(blob, key) {
  if (!blob || blob.v !== 1 || typeof blob.iv !== "string" || typeof blob.data !== "string") throw new Error("not a sync blob");
  const plain = await subtle().decrypt({ name: "AES-GCM", iv: fromBase64(blob.iv) }, key, fromBase64(blob.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

const MESSAGES = {
  offline: "Could not reach the sync server. Data on this device is unchanged.",
  damaged: "Wrong code or damaged data on the server. Nothing was changed or sent.",
  notFound: "Nothing is stored for this code yet. Check the server address and code.",
  tooBig: "The workout log is too big for the sync server. Data on this device is unchanged.",
};

// fetch, storage (localStorage-like) and now (() => ISO string) are injected so tests need no network.
export function createSync({ store, fetch, storage, now }) {
  const read = () => { try { return JSON.parse(storage.getItem(CONFIG_KEY) ?? "null"); } catch { return null; } };
  const write = (cfg) => { try { storage.setItem(CONFIG_KEY, JSON.stringify(cfg)); } catch { /* private mode: sync just won't persist */ } };
  let keys = null; // { code, storeId, key }, derived once per code
  let running = null;

  const request = async (url, init = {}) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try { return await fetch(url, { ...init, signal: ctl.signal, cache: "no-store" }); } finally { clearTimeout(timer); }
  };

  async function run() {
    const cfg = read();
    if (!cfg?.server || !cfg?.code) return { ok: false, off: true };
    const fail = (error) => { write({ ...cfg, lastError: error }); return { ok: false, error }; };
    try {
      if (keys?.code !== cfg.code) keys = { code: cfg.code, ...(await deriveKeys(cfg.code)) };
      const url = `${cfg.server}/v1/${keys.storeId}`;
      let res;
      try { res = await request(url); } catch { return fail(MESSAGES.offline); }
      let changed = false;
      if (res.status === 404) {
        // A device joining with a mistyped code would otherwise start a new, empty store.
        if (cfg.joining) return fail(MESSAGES.notFound);
      } else if (res.ok) {
        let incoming;
        try { incoming = await decryptExport(await res.json(), keys.key); } catch { return fail(MESSAGES.damaged); }
        try {
          const r = await store.importMerge(incoming); // validates first: a bad dump writes nothing
          changed = r.added + r.updated > 0;
        } catch { return fail(MESSAGES.damaged); }
      } else return fail(`The sync server answered with an error (${res.status}). Data on this device is unchanged.`);

      // shortcut: the whole log goes up as one blob each time and the server caps it at 1 MB (a few hundred
      // workouts); compress or split it by table when the "too big" message first appears.
      const body = JSON.stringify(await encryptExport(await store.exportAll(now()), keys.key));
      // shortcut: last writer wins if both devices upload at the same moment; the other device's records
      // stay on that device and go up on its next sync. Use an If-Match version check if that ever matters.
      try { res = await request(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body }); } catch { return fail(MESSAGES.offline); }
      if (res.status === 413) return fail(MESSAGES.tooBig);
      if (!res.ok) return fail(`The sync server answered with an error (${res.status}). Data on this device is unchanged.`);
      write({ server: cfg.server, code: cfg.code, lastSync: now() });
      return { ok: true, changed };
    } catch (e) {
      return fail(`Sync failed: ${e?.message ?? "unknown error"}.`);
    }
  }

  return {
    status() {
      const cfg = read();
      return cfg?.server && cfg?.code
        ? { on: true, server: cfg.server, code: cfg.code, lastSync: cfg.lastSync ?? null, error: cfg.lastError ?? null }
        : { on: false };
    },
    // join: true means data must already be on the server for this code.
    configure({ server = DEFAULT_SERVER, code, join = false }) {
      const s = normalizeServer(server);
      if (!s) return { ok: false, error: "The server address must start with https://." };
      const c = normalizeCode(code);
      if (!c) return { ok: false, error: `The code must be ${CODE_LENGTH} letters and numbers. Check for typos.` };
      write({ server: s, code: c, ...(join ? { joining: true } : {}) });
      return { ok: true };
    },
    turnOff() { try { storage.removeItem(CONFIG_KEY); } catch { /* nothing stored */ } keys = null; },
    // Never throws. One sync at a time: a call during a sync waits for that one.
    syncNow() { return (running ??= run().finally(() => { running = null; })); },
  };
}
