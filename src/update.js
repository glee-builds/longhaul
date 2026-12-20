// Service worker update helpers, used by app.js and the settings screen.

export async function getVersion() {
  try {
    const res = await fetch("version.json");
    return (await res.json()).version;
  } catch {
    return "unknown";
  }
}

// Asks the browser for a newer worker. "ready" means one is waiting to be applied.
export async function checkForUpdate() {
  if (!("serviceWorker" in navigator)) return "none";
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return "none";
  await reg.update();
  if (reg.waiting) return "ready";
  const installing = reg.installing;
  if (!installing) return "none";
  return new Promise((resolve) => {
    installing.addEventListener("statechange", () => {
      if (installing.state === "installed") resolve(reg.waiting ? "ready" : "none");
      else if (installing.state === "redundant") resolve("none");
    });
  });
}

let applying = false;
export async function applyUpdate() {
  if (applying) return;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg?.waiting) return;
  applying = true;
  navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true });
  reg.waiting.postMessage("skipWaiting");
}

// The Refresh button: pick up a new version if there is one, otherwise just reload the page.
export async function refreshApp() {
  if (!("serviceWorker" in navigator) || !(await navigator.serviceWorker.getRegistration())) return location.reload();
  let result = "none";
  try { result = await checkForUpdate(); } catch { /* offline: just reload */ }
  if (result === "ready") await applyUpdate();
  else location.reload();
}
