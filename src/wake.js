// Keeps the screen awake during a workout. The lock drops whenever the page is hidden, so it is taken again on return.
let lock = null;
let wantAwake = false;

async function onVisible() {
  if (wantAwake && document.visibilityState === "visible") {
    try { lock = await navigator.wakeLock.request("screen"); } catch { /* denied or low battery */ }
  }
}

export async function keepAwake(on) {
  if (!globalThis.navigator?.wakeLock) return false;
  wantAwake = on;
  if (on) {
    document.addEventListener("visibilitychange", onVisible);
    try { lock = await navigator.wakeLock.request("screen"); } catch { return false; }
    return true;
  }
  document.removeEventListener("visibilitychange", onVisible);
  await lock?.release().catch(() => {});
  lock = null;
  return true;
}
