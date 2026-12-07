import { h, clear, toast, fmtWeight } from "../ui.js";
import { makeableLoads } from "../engine/loads.js";
import { getVersion, checkForUpdate, applyUpdate } from "../update.js";
import { newCode, formatCode } from "../sync.js";
import { AUDIO_CHOICES, audioOn } from "../audio.js";

const PLATE_SIZES = ["1.25", "2.5", "5", "10"];
const MAX_PAIRS = 6;
const LAST_BACKUP_KEY = "longhaul.lastBackup";

// ---- pure helpers (tested in tests/settings.test.mjs) ----

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Raw form values in, { ok, equipment } or { ok: false, error } out. Nothing invalid is ever saved.
export function validateEquipment({ handleLb, platePairs, maxLb }) {
  const handle = Number(handleLb);
  const max = Number(maxLb);
  if (handleLb === "" || !Number.isFinite(handle) || handle <= 0) return { ok: false, error: "Handle weight must be a number above 0." };
  if (maxLb === "" || !Number.isFinite(max) || max <= 0) return { ok: false, error: "Most per dumbbell must be a number above 0." };
  if (max < handle) return { ok: false, error: "Most per dumbbell can't be less than the handle weight." };
  const pairs = {};
  for (const size of PLATE_SIZES) {
    const n = Number(platePairs?.[size]);
    if (!Number.isInteger(n) || n < 0 || n > MAX_PAIRS) return { ok: false, error: `Plate pairs must be a whole number from 0 to ${MAX_PAIRS}.` };
    pairs[size] = n;
  }
  return { ok: true, equipment: { handleLb: handle, platePairs: pairs, maxLb: max } };
}

// "7.5, 10, 12.5 ... 45 lb"
export function describeLoads(loads) {
  if (!loads.length) return "none";
  const w = (n) => fmtWeight(n);
  const list = loads.length <= 8 ? loads.map(w).join(", ") : `${loads.slice(0, 3).map(w).join(", ")} ... ${w(loads[loads.length - 1])}`;
  return `${list} lb`;
}

export function backupFileName(date) {
  const d = date instanceof Date ? date : new Date(date);
  const p = (n) => String(n).padStart(2, "0");
  return `longhaul-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}

export function lastBackupText(iso, now) {
  const then = Date.parse(iso);
  if (!iso || Number.isNaN(then)) return "Last backup: never";
  const days = Math.max(0, Math.floor((Date.parse(now) - then) / 86400000));
  return `Last backup: ${days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`}`;
}

export function importResultSentence({ added, updated }) {
  return `Added ${added}, updated ${updated}. Nothing was deleted.`;
}

export function startingWeightsSentence({ set, kept, unknown }) {
  return `Set ${plural(set.length, "starting weight", "starting weights")}. Kept ${kept.length} you have already trained. ${unknown.length} not recognised.`;
}

export function syncStatusText({ lastSync, error }) {
  if (error) return `Last sync failed. ${error}`;
  return lastSync ? `Last synced: ${new Date(lastSync).toLocaleString()}` : "Not synced yet.";
}

// ---- small DOM pieces ----

const store = (fn) => { try { return fn(globalThis.localStorage); } catch { return null; } };

function segmented(label, options, current, onPick) {
  const group = h("div", { class: "seg", role: "group", "aria-label": label });
  const buttons = options.map(([value, text]) => h("button", {
    type: "button", class: "btn seg-btn", "aria-pressed": String(value === current),
    onclick: () => {
      buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(options[i][0] === value)));
      onPick(value);
    },
  }, text));
  group.append(...buttons);
  return group;
}

function numberField(id, label, value, step, onInput, onChange) {
  const input = h("input", { id, type: "number", inputmode: "decimal", step, min: "0", value: String(value), oninput: onInput, onchange: onChange });
  return h("div", { class: "field" }, h("label", { for: id }, label), input);
}

function filePicker(label, onFile) {
  const input = h("input", { type: "file", accept: ".json,application/json", hidden: true, "aria-hidden": "true", tabindex: "-1" });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (file) await onFile(file);
  });
  return [h("button", { type: "button", class: "btn btn-block", onclick: () => input.click() }, label), input];
}

// A card that opens on tap, for settings used once in a while. The heading stays a real h2.
function fold(id, title, aside, open, ...body) {
  return h("details", { class: "card fold", open },
    h("summary", null, h("h2", { id }, title), aside),
    h("div", { class: "stack fold-body" }, body));
}

async function readJson(file) {
  try { return JSON.parse(await file.text()); } catch { throw new Error("That file could not be read as a backup. It may not be a Longhaul file."); }
}

// ---- the screen ----

export async function render(root, ctx, notes = {}) {
  const { audio } = ctx;
  let s = await ctx.state.getSettings(ctx.store);
  const saved = () => toast("Saved", { ms: 1500 });
  let queue = Promise.resolve(); // saves run one after another so quick taps can't overwrite each other
  const save = (patch) => {
    queue = queue.then(async () => { s = await ctx.state.saveSettings(ctx.store, patch, ctx.now()); saved(); })
      .catch(() => toast("Could not save that change."));
    return queue;
  };
  const note = (text) => h("p", { class: "settings-note", role: "status" }, text);

  // 1. Sound and voice
  const say = Object.fromEntries(AUDIO_CHOICES.map(([k]) => [k, audioOn(s, k)]));
  const choices = AUDIO_CHOICES.map(([k, label]) => h("label", { class: "row check" },
    h("input", { type: "checkbox", ...(say[k] ? { checked: "" } : {}), onchange: (e) => { say[k] = e.target.checked; save({ voice: "full", say: { ...say } }); } }),
    h("span", null, label)));
  const voiceSelect = h("select", { id: "voice-name", onchange: (e) => save({ voiceName: e.target.value || null }) }, h("option", { value: "" }, "Automatic"));
  audio.voices().then((list) => {
    const names = list.map((v) => v.name);
    if (s.voiceName && !names.includes(s.voiceName)) names.push(s.voiceName);
    voiceSelect.append(...names.map((n) => h("option", { value: n }, n)));
    voiceSelect.value = s.voiceName ?? "";
  }).catch(() => {});
  const testBtn = h("button", {
    type: "button", class: "btn btn-block",
    onclick: async () => {
      testBtn.disabled = true;
      try {
        await audio.unlock();
        await audio.tone("countdown");
        await audio.say("workout-start");
      } catch (e) { toast("Could not play a sound on this device."); }
      testBtn.disabled = false;
    },
  }, "Test sound and voice");
  const sound = h("section", { class: "card stack", "aria-labelledby": "h-sound" },
    h("h2", { id: "h-sound" }, "Sound"),
    h("fieldset", { class: "stack-s checks" }, h("legend", { class: "settings-label" }, "During a workout, play"), choices),
    h("p", { class: "muted settings-help" }, "No sound at all? Check the ring/silent switch and the volume, then tap Test sound and voice."),
    h("div", { class: "stack-s" }, h("p", { class: "settings-label" }, "Countdown beeps"),
      segmented("Countdown beeps", [["on", "On"], ["off", "Off"]], s.sounds ? "on" : "off", (v) => save({ sounds: v === "on" }))),
    h("div", { class: "stack-s" }, h("p", { class: "settings-label" }, "Voice volume"),
      segmented("Voice volume", [[1, "Normal"], [2, "Loud"], [3, "Louder"]], s.voiceVolume ?? 2, (voiceVolume) => save({ voiceVolume }))),
    testBtn,
    h("details", { class: "more" }, h("summary", null, "More sound options"),
      h("div", { class: "stack" },
        h("div", { class: "field" }, h("label", { for: "voice-name" }, "Voice"), voiceSelect),
        h("div", { class: "stack-s" }, h("p", { class: "settings-label" }, "Audio mode"),
          segmented("Audio mode", [["default", "Standard"], ["ambient", "Mix in"], ["transient", "Pause briefly"], ["playback", "Take over"]], s.audioMode, (audioMode) => save({ audioMode })),
          h("p", { class: "muted settings-help" }, h("strong", null, "Standard: "), "your phone decides; a podcast may stop."),
          h("p", { class: "muted settings-help" }, h("strong", null, "Mix in: "), "cues play over your podcast, which keeps going."),
          h("p", { class: "muted settings-help" }, h("strong", null, "Pause briefly: "), "your podcast stops for each cue, then picks up again."),
          h("p", { class: "muted settings-help" }, h("strong", null, "Take over: "), "cues come first and your podcast stops."),
          h("p", { class: "muted settings-help" }, "If sound cuts out, try another option on the ", h("a", { href: "audio-test.html" }, "audio test page"), ".")))));

  // 2. Rest length
  const restOptions = [[0.75, "Shorter"], [1, "Normal"], [1.25, "Longer"]];
  const rest = h("section", { class: "card stack", "aria-labelledby": "h-rest" },
    h("h2", { id: "h-rest" }, "Rest between sets"),
    segmented("Rest length", restOptions, s.restScale, (restScale) => save({ restScale })));

  // 3. Equipment
  const eq = { handle: s.equipment.handleLb, pairs: { ...s.equipment.platePairs }, max: s.equipment.maxLb };
  const err = h("p", { class: "settings-error", role: "status" });
  const makeable = h("p", { class: "settings-makeable", role: "status" });
  const showLoads = (equipment) => { makeable.textContent = `Weights you can make: ${describeLoads(makeableLoads(equipment))}`; };
  showLoads(s.equipment);
  const apply = (persist) => {
    const r = validateEquipment({ handleLb: eq.handle, platePairs: eq.pairs, maxLb: eq.max });
    err.textContent = r.ok ? "" : `Not saved. ${r.error}`;
    if (!r.ok) return;
    showLoads(r.equipment);
    if (persist) save({ equipment: r.equipment });
  };
  const steppers = PLATE_SIZES.map((size) => {
    const out = h("output", { class: "stepper-n", "aria-live": "polite" }, String(eq.pairs[size]));
    const bump = (d) => () => {
      const next = Math.min(MAX_PAIRS, Math.max(0, Number(eq.pairs[size]) + d));
      eq.pairs[size] = next; out.textContent = String(next); apply(true);
    };
    return h("div", { class: "row spread stepper", role: "group", "aria-label": `${size} lb plates, pairs per dumbbell` },
      h("span", null, `${size} lb plates`),
      h("div", { class: "row" },
        h("button", { type: "button", class: "btn stepper-btn", "aria-label": `Fewer ${size} lb plate pairs`, onclick: bump(-1) }, "−"),
        out,
        h("button", { type: "button", class: "btn stepper-btn", "aria-label": `More ${size} lb plate pairs`, onclick: bump(1) }, "+")));
  });
  const equipment = h("section", { class: "card stack", "aria-labelledby": "h-eq" },
    h("h2", { id: "h-eq" }, "Equipment"),
    makeable,
    h("details", { class: "more" }, h("summary", null, "Change dumbbells and plates"), h("div", { class: "stack" },
    numberField("eq-handle", "Handle weight (lb)", eq.handle, "0.5", (e) => { eq.handle = e.target.value; apply(false); }, () => apply(true)),
    h("div", { class: "stack-s" },
      h("p", { class: "settings-label" }, "Plate pairs per dumbbell"),
      h("p", { class: "muted settings-help" }, "A pair is one plate on each end of the dumbbell. Enter 0 to 6 for each size."),
      steppers),
    numberField("eq-max", "Most per dumbbell (lb)", eq.max, "0.5", (e) => { eq.max = e.target.value; apply(false); }, () => apply(true)),
    err)));

  // 4. Backup
  const lastBackup = h("span", { class: "fold-aside" }, lastBackupText(store((l) => l.getItem(LAST_BACKUP_KEY)), ctx.now()));
  const backupNote = note(notes.backup ?? "");
  const saveBackup = async () => {
    try {
      const now = ctx.now();
      const dump = await ctx.store.exportAll(now);
      const file = new File([JSON.stringify(dump, null, 2)], backupFileName(now), { type: "application/json" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
      } else {
        const url = URL.createObjectURL(file);
        const a = h("a", { href: url, download: file.name });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      }
      store((l) => l.setItem(LAST_BACKUP_KEY, now));
      lastBackup.textContent = lastBackupText(now, now);
      backupNote.textContent = `Backup saved as ${file.name}.`;
    } catch (e) {
      if (e?.name === "AbortError") return; // the share sheet was closed
      backupNote.textContent = `Could not save a backup. ${e?.message ?? ""}`.trim();
    }
  };
  const [loadBtn, loadInput] = filePicker("Load a backup file", async (file) => {
    try {
      const result = await ctx.store.importMerge(await readJson(file));
      const text = importResultSentence(result);
      toast(text);
      clear(root); await render(root, ctx, { backup: text }); // settings may have changed
    } catch (e) {
      backupNote.textContent = `Nothing was changed. ${e.message}`;
    }
  });
  const backup = fold("h-backup", "Backup", lastBackup, !!notes.backup,
    h("p", null, "Save a backup file, then load it on another device. Loading merges both histories and never deletes anything."),
    h("button", { type: "button", class: "btn btn-block", onclick: saveBackup }, "Save a backup file"),
    loadBtn, loadInput, backupNote);

  // 4b. Sync between devices
  const syncBox = h("div", { class: "stack" });
  const syncAside = h("span", { class: "fold-aside" });
  const syncSection = fold("h-sync", "Sync between devices", syncAside, !!ctx.sync.status().error,
    h("p", null, "Your workouts are encrypted on this device with the code before they are sent, so the server cannot read them. Anyone with the code can."),
    syncBox);
  const copyBtn = (code) => h("button", {
    type: "button", class: "btn btn-block",
    onclick: () => navigator.clipboard.writeText(code).then(() => toast("Code copied"), () => toast("Could not copy. Select the code and copy it.")),
  }, "Copy code");
  const codeBlock = (code) => h("div", { class: "stack-s" },
    h("p", { class: "settings-label" }, h("code", null, formatCode(code))), copyBtn(code));
  const runSync = async (status, button, showCode = null) => {
    if (button) button.disabled = true;
    status.textContent = "Syncing...";
    const r = await ctx.sync.syncNow();
    if (r.ok && r.changed) { toast("New workouts arrived."); clear(root); await render(root, ctx, notes); return; } // settings may have changed
    drawSync("", showCode); // shows the result, including any error
  };
  function drawSync(message = "", showCode = null) {
    const st = ctx.sync.status();
    syncAside.textContent = st.on ? "On" : "Off";
    const syncNote = note(message);
    if (!st.on) {
      const code = h("input", { id: "sync-code", type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
      const begin = (codeText, join) => {
        const r = ctx.sync.configure({ code: codeText, join });
        if (!r.ok) { syncNote.textContent = `Sync is not on. ${r.error}`; return; }
        drawSync("", join ? null : codeText);
        runSync(syncBox.querySelector("[data-sync-status]"), null, join ? null : codeText);
      };
      syncBox.replaceChildren(
        h("button", { type: "button", class: "btn btn-block", onclick: () => begin(newCode(), false) }, "Turn on sync"),
        h("p", { class: "muted" }, "Already on for another device? Open Settings there, tap Show code, and enter it here."),
        h("div", { class: "field" }, h("label", { for: "sync-code" }, "Code from your other device"), code),
        h("button", { type: "button", class: "btn btn-block", onclick: () => begin(code.value, true) }, "Join with a code"),
        syncNote);
      return;
    }
    const status = h("p", { class: "muted", role: "status", "data-sync-status": "" }, syncStatusText(st));
    const nowBtn = h("button", { type: "button", class: "btn btn-block", onclick: () => runSync(status, nowBtn, showCode) }, "Sync now");
    syncBox.replaceChildren(
      status,
      ...(showCode ? [h("p", null, "On your other device, open Settings and enter this code under Sync between devices."), codeBlock(showCode)] : []),
      nowBtn,
      showCode ? [] : h("button", { type: "button", class: "btn btn-block", onclick: () => drawSync("", st.code) }, "Show code"),
      h("button", {
        type: "button", class: "btn btn-block",
        onclick: () => { ctx.sync.turnOff(); drawSync("Sync is off on this device. Your workouts are still here."); },
      }, "Turn off sync on this device"),
      syncNote);
  }
  drawSync();

  // 5. Starting weights
  const swNote = note(notes.weights ?? "");
  const [swBtn, swInput] = filePicker("Load a starting weights file", async (file) => {
    try {
      const result = await ctx.state.importStartingWeights(ctx.store, ctx.data, await readJson(file), ctx.now());
      swNote.textContent = startingWeightsSentence(result);
    } catch (e) {
      swNote.textContent = `Nothing was changed. ${e.message}`;
    }
  });
  const starting = fold("h-start", "Starting weights", null, !!notes.weights,
    h("p", null, "Load a file of weights to start from. Lifts you have already trained are left alone."),
    swBtn, swInput, swNote);

  // 6. App
  const version = h("span", null, "...");
  getVersion().then((v) => { version.textContent = v; });
  const updateNote = note("");
  const updateBtn = h("button", { type: "button", class: "btn btn-block" }, "Check for updates");
  updateBtn.addEventListener("click", async () => {
    updateBtn.disabled = true;
    updateNote.replaceChildren("Checking...");
    try {
      const reg = await navigator.serviceWorker?.getRegistration?.();
      if (!reg) updateNote.replaceChildren("Can't check for updates in this browser. Updates work in the installed app.");
      else if (await checkForUpdate() === "ready") {
        updateNote.replaceChildren("Update ready. ", h("button", { type: "button", class: "btn", onclick: () => applyUpdate() }, "Update now"));
      } else updateNote.replaceChildren("You have the latest version.");
    } catch {
      updateNote.replaceChildren("Could not check for updates. You may be offline. Try again later.");
    }
    updateBtn.disabled = false;
  });
  const app = h("section", { class: "card stack", "aria-labelledby": "h-app" },
    h("h2", { id: "h-app" }, "About"),
    h("p", null, "Version: ", version),
    updateBtn, updateNote,
    h("p", { class: "muted" }, h("a", { href: "audio-test.html" }, "Audio test page")),
    h("p", { class: "muted" }, "Credit for the exercise pictures: ", h("a", { href: "https://repdb.co", rel: "nofollow noopener", target: "_blank" }, "Exercise data by RepDB (repdb.co)")));

  // Most used first: sound and rest, then equipment; the once-in-a-while sections are folded; About last.
  root.append(h("h1", null, "Settings"), h("div", { class: "settings-grid" }, sound, rest, equipment, syncSection, backup, starting, app));
  return () => audio.stop();
}
