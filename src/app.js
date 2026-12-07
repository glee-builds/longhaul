// Boot: open the store, load data, register the service worker, run the hash router.
import { createStore, indexedDbBackend } from "./store.js";
import { loadData } from "./data.js";
import * as state from "./state.js";
import { createAudio } from "./audio.js";
import { h, clear, toast } from "./ui.js";
import { applyUpdate } from "./update.js";
import * as today from "./screens/today.js";
import * as programs from "./screens/programs.js";
import * as program from "./screens/program.js";
import * as preview from "./screens/preview.js";
import * as play from "./screens/play.js";
import * as summary from "./screens/summary.js";
import * as progress from "./screens/progress.js";
import * as settings from "./screens/settings.js";
import * as exercise from "./screens/exercise.js";

const ROUTES = { today, programs, program, preview, play, summary, progress, settings, exercise };
const NAV_FOR = { program: "programs", preview: "today", summary: "today", exercise: "progress" }; // which tab stays lit
const root = document.getElementById("app");
const nav = document.getElementById("nav");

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

  const ctx = {
    store, data, state,
    audio: createAudio({ getSettings: () => state.getSettings(store), lines: data.lines }),
    go: (hash) => { location.hash = hash; },
    now: () => new Date().toISOString(),
    params: {},
  };

  function parse() {
    const [name = "today", ...rest] = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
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
    nav.hidden = name === "play";
    document.body.classList.toggle("no-nav", name === "play");
    nav.querySelectorAll("a").forEach((a) => {
      if (a.dataset.nav === tab) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    clear(root);
    window.scrollTo(0, 0);
    try {
      cleanup = (await ROUTES[name].render(root, { ...ctx, params })) ?? null;
    } catch (err) {
      console.error(err);
      showError(err);
    }
    if (name === "today" && waitingWorker) offerUpdate();
  }

  window.addEventListener("hashchange", route);
  await route();

  if ("serviceWorker" in navigator) {
    try {
      const reg = await navigator.serviceWorker.register("sw.js");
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
