// Offline cache + update flow. Keep VERSION in step with version.json (tests/sw.test.mjs checks).
const VERSION = "2026-12-07-11";
const CACHE = `longhaul-${VERSION}`;

// Every app file. tests/sw.test.mjs fails if one is missing here.
const PRECACHE = [
  "./",
  "index.html",
  "audio-test.html",
  "audio-test.css",
  "styles.css",
  "manifest.webmanifest",
  "version.json",
  "styles/today.css",
  "styles/programs.css",
  "styles/preview.css",
  "styles/play.css",
  "styles/summary.css",
  "styles/progress.css",
  "styles/exercise.css",
  "styles/session.css",
  "styles/settings.css",
  "src/app.js",
  "src/audio-test.js",
  "src/audio.js",
  "src/data.js",
  "src/state.js",
  "src/store.js",
  "src/sync.js",
  "src/ui.js",
  "src/update.js",
  "src/engine/loads.js",
  "src/engine/progression.js",
  "src/engine/schedule.js",
  "src/engine/sequence.js",
  "src/engine/stats.js",
  "src/engine/programs.js",
  "src/screens/today.js",
  "src/screens/programs.js",
  "src/screens/program.js",
  "src/screens/preview.js",
  "src/screens/play.js",
  "src/screens/summary.js",
  "src/screens/progress.js",
  "src/screens/exercise.js",
  "src/screens/session.js",
  "src/screens/settings.js",
  "data/exercises.json",
  "data/lines.json",
  "data/programs/index.json",
  "data/programs/full-body-foundation.json",
  "data/programs/push-pull-strength.json",
  "data/programs/strength-mobility-flow.json",
  "data/programs/strong-back-loose-hips.json",
  "data/programs/single-leg-strength-balance.json",
  "data/programs/power-athleticism.json",
  "data/programs/carry-grip-core.json",
  "data/programs/slow-controlled.json",
  "data/programs/density-circuits.json",
  "data/programs/busy-weeks-minimum.json",
  "icons/icon-180.png",
  "icons/icon-512.png",
  "icons/icon.svg",
  "sounds/chime.wav",
  "sounds/voice/index.json",
];

// The voice clips are listed in sounds/voice/index.json rather than here.
const VOICE = "sounds/voice/";
const IMAGES = "images/exercises/";

self.addEventListener("install", (event) => {
  // Not activating here: a new worker waits until the page says so, never mid-workout.
  // The app shell must all cache or the install fails; voice clips are best effort (a missing one
  // falls back to the built-in voice, and the fetch handler caches clips as they are used).
  event.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(PRECACHE.map((u) => new Request(u, { cache: "reload" })));
    const index = await (await c.match(VOICE + "index.json")).json();
    await Promise.allSettled(Object.values(index.clips).map((clip) => c.add(new Request(VOICE + clip.file, { cache: "reload" }))));
    // Exercise pictures are listed in data/exercises.json; best effort, like the clips.
    const { exercises } = await (await c.match("data/exercises.json")).json();
    await Promise.allSettled(exercises.flatMap((e) => e.images ?? []).map((f) => c.add(IMAGES + f)));
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "skipWaiting") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith("longhaul-") && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && [VOICE, IMAGES].some((dir) => new URL(req.url).pathname.includes("/" + dir))) cache.put(req, res.clone());
      return res;
    } catch (err) {
      if (req.mode === "navigate") { const home = await cache.match("index.html"); if (home) return home; }
      throw err;
    }
  })());
});
