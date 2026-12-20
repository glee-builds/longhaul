import { test } from "node:test";
import assert from "node:assert/strict";
import { refreshApp } from "../src/update.js";

function fake({ reg, sw = true }) {
  const reloads = [];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: sw ? { serviceWorker: { getRegistration: async () => reg } } : {} });
  globalThis.location = { reload: () => reloads.push(1) };
  return reloads;
}

test("refreshApp reloads when there is no service worker support", async () => {
  const reloads = fake({ sw: false });
  await refreshApp();
  assert.equal(reloads.length, 1);
});

test("refreshApp reloads when no update is found", async () => {
  const reloads = fake({ reg: { update: async () => {}, waiting: null, installing: null } });
  await refreshApp();
  assert.equal(reloads.length, 1);
});

test("refreshApp reloads when the check fails (offline)", async () => {
  const reloads = fake({ reg: { update: async () => { throw new Error("offline"); } } });
  await refreshApp();
  assert.equal(reloads.length, 1);
});

test("refreshApp applies a waiting worker instead of reloading directly", async () => {
  const sent = [], listeners = [];
  const reg = { update: async () => {}, waiting: { postMessage: (m) => sent.push(m) } };
  const reloads = fake({ reg });
  navigator.serviceWorker.addEventListener = (t, fn) => listeners.push([t, fn]);
  await refreshApp();
  assert.deepEqual(sent, ["skipWaiting"]);
  assert.equal(reloads.length, 0);
  listeners[0][1]();
  assert.equal(reloads.length, 1);
});
