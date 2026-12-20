// Boot: open the store, load data, register the service worker, run the hash router.
import { createStore, indexedDbBackend } from "./store.js";
import { createSync } from "./sync.js";
import { loadData } from "./data.js";
import * as state from "./state.js";
import { h, clear, toast, icon } from "./ui.js";
import { applyUpdate } from "./update.js";
import * as today from "./screens/today.js";
import * as programs from "./screens/programs.js";
import * as program from "./screens/program.js";
import * as preview from "./screens/preview.js";
import * as log from "./screens/log.js";
import * as summary from "./screens/summary.js";
import * as progress from "./screens/progress.js";
import * as settings from "./screens/settings.js";
import * as exercise from "./screens/exercise.js";
import * as session from "./screens/session.js";

const ROUTES = { today, programs, program, preview, log, summary, progress, settings, exercise, session };
const NAV_FOR = { program: "programs", preview: "today", log: "today", summary: "today", progress: "today", exercise: "today", session: "today" }; // which tab stays lit
const root = document.getElementById("app");
const nav = document.getElementById("nav");
nav.querySelectorAll("a").forEach((a) => a.prepend(icon(a.dataset.nav)));
// The tab bar's real height (links + safe-area inset, and larger if text wraps): content and toasts clear exactly this.
const syncNavHeight = () => document.documentElement.style.setProperty("--nav-real", `${nav.offsetHeight}px`);
if (window.ResizeObserver) new ResizeObserver(syncNavHeight).observe(nav, { box: "border-box" }); // older browsers ignore box: the resize event covers them
window.addEventListener("resize", syncNavHeight);

function showError(err) {
  clear(root).append(
    h("h1", null, "Something went wrong"),
    h("div", { class: "card stack" },
      h("p", null, "Longhaul could not start. Your saved workouts are safe on this device."),
      h("p", { class: "muted" }, String(err?.message ?? err)),
      h("button", { class: "btn btn-primary", type: "button", onclick: () => location.reload() }, "Try again")),
  );
}

async function boot() {
  const store = createStore(indexedDbBackend());
  const data = await loadData();
  let cleanup = null;
  let waitingWorker = false;

  // Background sync: never during a workout, never blocks a screen, failures only show in Settings.
  const sync = createSync({ store, fetch: (...a) => fetch(...a), storage: (() => { try { return localStorage; } catch { return null; } })(), now: () => new Date().toISOString() });
  let syncTimer = null, syncPending = false, lastSyncTry = 0;
  const runSync = async () => {
    if (parse().name === "log") { syncPending = true; return; }
    lastSyncTry = Date.now();
    const r = await sync.syncNow();
    if (r.changed && ["today", "programs", "progress"].includes(parse().name)) route(); // show what arrived
  };
  const syncSoon = () => { clearTimeout(syncTimer); syncTimer = setTimeout(runSync, 4000); };
  for (const m of ["put", "remove"]) { // any saved change (finished workout, settings, enrollment) syncs a few seconds later
    const write = store[m];
    store[m] = async (...a) => { const r = await write(...a); syncSoon(); return r; };
  }
  let swReg, lastUpdateTry = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && swReg && Date.now() - lastUpdateTry > 60000) {
      lastUpdateTry = Date.now();
      swReg.update().catch(() => {}); // a new worker is only offered (toast), never applied: a workout may be open
    }
    if (document.visibilityState === "visible" && Date.now() - lastSyncTry > 60000) runSync();
  });

  const ctx = {
    store, data, state, sync,
    go: (hash) => { location.hash = hash; },
    now: () => new Date().toISOString(),
    params: {},
  };

  function parse() {
    const [first = "today", ...rest] = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    const name = first === "play" ? "log" : first; // an old Home Screen bookmark still lands on the workout
    return ROUTES[name] ? { name, params: { id: rest[0] ? decodeURIComponent(rest[0]) : undefined } } : { name: "today", params: {} };
  }

  function offerUpdate() {
    toast("New version ready.", { action: "Update", onAction: applyUpdate, ms: 0 });
  }

  async function route() {
    try { cleanup?.(); } catch (e) { console.error(e); }
    cleanup = null;
    const { name, params } = parse();
    const tab = NAV_FOR[name] ?? name;
    syncNavHeight();
    nav.querySelectorAll("a").forEach((a) => {
      if (a.dataset.nav === tab) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    clear(root);
    root.dataset.screen = name;
    window.scrollTo(0, 0);
    try {
      cleanup = (await ROUTES[name].render(root, { ...ctx, params })) ?? null;
    } catch (err) {
      console.error(err);
      showError(err);
    }
    if (name === "today" && waitingWorker) offerUpdate();
    if (name !== "log" && syncPending) { syncPending = false; syncSoon(); }
  }

  window.addEventListener("hashchange", route);
  await route();
  runSync();

  if ("serviceWorker" in navigator) {
    try {
      const reg = await navigator.serviceWorker.register("sw.js");
      swReg = reg;
      const hasController = () => !!navigator.serviceWorker.controller; // false on the very first install
      const watch = (w) => w?.addEventListener("statechange", () => {
        if (w.state === "installed" && hasController()) { waitingWorker = true; if (parse().name === "today") offerUpdate(); }
      });
      if (reg.waiting && hasController()) { waitingWorker = true; if (parse().name === "today") offerUpdate(); }
      watch(reg.installing);
      reg.addEventListener("updatefound", () => watch(reg.installing));
      reg.update().catch(() => {}); // offline is fine
    } catch (e) { console.error("Service worker not registered:", e); }
  }
}

boot().catch(showError);
