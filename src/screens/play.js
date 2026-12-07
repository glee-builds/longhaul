// Workout player: one step at a time from draft.stepIndex. The lifter taps only "Done" after
// each set; intros, rests and holds move on by themselves. Back, Pause and Skip are always in reach. The pure step machine is exported for tests.
import { h, fmtWeight, fmtTime, icon, picture, chip, segmented } from "../ui.js";
import { introLine, AUDIO_CHOICES, audioOn } from "../audio.js";
import { expandWorkout, estimateSeconds, plateChangeAt, EFFORT_SEC } from "../engine/sequence.js";
import { stepUp, stepDown, snapDown, platesFor, plateChange } from "../engine/loads.js";

export const EFFORT_CHOICES = [["easy", "Easy"], ["right", "About right"], ["hard", "Hard"]];

// Reps a set screen starts at: what was logged for this set number last time (the last set logged if there were fewer),
// never above the top of the range; with no history, the bottom of the range. last: lastReps() from state.js.
export function startReps(step, last = []) {
  const [lo = 0, hi = Infinity] = step.reps ?? [];
  const before = last[step.set - 1] ?? last[last.length - 1];
  return before == null ? lo : Math.min(before, hi);
}

// ---- pure step machine (no DOM, no clock) ----

export const SWITCH_SEC = 5; // gap between the two sides of a per-side hold

// Steps that log a set when they finish.
export const loggable = (s) => (s.kind === "work" || s.kind === "hold") && !!s.exerciseId;
export const nextIndex = (steps, i) => Math.min(i + 1, steps.length - 1);
export function backIndex(steps, i) {
  for (let j = i - 1; j >= 0; j--) if (loggable(steps[j])) return j;
  return -1;
}
// Sets logged before step i. skipped: loggable steps passed with Skip, which log nothing.
export const setsBefore = (steps, i, skipped = []) => steps.slice(0, i).filter(loggable).length - skipped.filter((j) => j < i).length;
export const remaining = (endsAt, now) => Math.max(0, (endsAt - now) / 1000);

// "3-1-1" (seconds down - pause - up) in words, or null when the value is not that shape.
export function tempoWords(tempo) {
  const m = /^(\d{1,2})-(\d{1,2})-(\d{1,2})$/.exec(String(tempo ?? ""));
  if (!m) return null;
  const sec = (n) => `${+n} ${+n === 1 ? "second" : "seconds"}`;
  return `Slow: ${sec(m[1])} down, ${+m[2] ? `${sec(m[2])} pause` : "no pause"}, ${sec(m[3])} up`;
}

// A speech call that can never throw or reject: a missing line must not stop the workout.
export const safeSpeak = (fn) => (...args) => {
  try { return Promise.resolve(fn(...args)).catch(() => {}); } catch { return Promise.resolve(); }
};

// The running timer lives in the draft as { step, endsAt, total, left }: left is set only while paused.
export const timerToDraft = (stepIndex, t) => ({ step: stepIndex, endsAt: t.endsAt, total: t.total, left: t.left ?? null });
// The saved timer for this step as { endsAt, total, left } (left > 0 only when paused), or null. Old drafts have none.
export function timerFromDraft(draft, stepIndex) {
  const t = draft?.timer;
  if (!t || t.step !== stepIndex || !(t.total > 0)) return null;
  if (typeof t.left === "number") return { endsAt: null, total: t.total, left: t.left };
  return typeof t.endsAt === "number" ? { endsAt: t.endsAt, total: t.total, left: null } : null;
}

// Seconds a step runs by the clock, or null when the lifter ends it with Done.
export function duration(step) {
  if (step.kind === "rest") return step.seconds;
  if ((step.kind !== "hold" && step.kind !== "work") || step.seconds == null) return null;
  return step.perSide ? step.seconds * 2 + SWITCH_SEC : step.seconds;
}

// Which side of a hold is running at `elapsed` (side 0 = the switch gap) and seconds left in it.
export function holdPhase(step, elapsed) {
  const s = step.seconds;
  if (!step.perSide) return { side: null, left: s - elapsed };
  if (elapsed < s) return { side: 1, left: s - elapsed };
  if (elapsed < s + SWITCH_SEC) return { side: 0, left: s + SWITCH_SEC - elapsed };
  return { side: 2, left: 2 * s + SWITCH_SEC - elapsed };
}

// Every sound a timed step makes, at seconds since it started. `total` is the current length (rest can grow by +15 s).
export function cueList(step, total = duration(step)) {
  const out = [];
  // The countdown tone is 3 short beeps then a long one 3 s later, so it starts 3 s before zero.
  const countdown = (end, id) => out.push({ id, at: Math.max(0, end - 3), tone: "countdown" });
  if (step.kind === "rest") {
    if (total >= 15) out.push({ id: "rest-next", at: total - 10, line: "rest-next" });
    countdown(total, "countdown");
  } else if (step.kind === "hold") {
    const s = step.seconds;
    const half = s >= 30 ? s / 2 : null;
    (step.perSide ? [0, s + SWITCH_SEC] : [0]).forEach((start, n) => {
      for (let t = 10; t < s - 3; t += 10) if (t !== half) out.push({ id: `tick-${n}-${t}`, at: start + t, tone: "tick" });
      if (half) out.push({ id: `halfway-${n}`, at: start + half, line: "halfway" });
      countdown(start + s, `countdown-${n}`);
    });
    if (step.perSide) out.push({ id: "switch", at: s, line: "switch-sides" });
  } else if (total != null) {
    countdown(total, "countdown");
  }
  return out;
}

// Cues due by `elapsed` that have not fired. stale: due long ago (the tab was hidden), so mark it fired but stay quiet.
export function dueCues(step, elapsed, fired, total) {
  return cueList(step, total)
    .filter((c) => c.at <= elapsed && !fired.has(c.id))
    .map((c) => ({ ...c, stale: elapsed - c.at > 1.5 }));
}

// A weight changed on one set carries to later sets of the same exercise in this session.
export const applyWeightOverride = (draft, exerciseId, weight) =>
  ({ ...draft, overrides: { ...draft.overrides, [exerciseId]: weight } });
export const weightOf = (draft, exerciseId) =>
  draft.overrides?.[exerciseId] ?? draft.weights?.[exerciseId]?.weight ?? null;

// The set a finished step logs. Holds log no reps or weight.
export function setFor(step, draft, { reps = step.reps?.[1] ?? null, weight = weightOf(draft, step.exerciseId) } = {}) {
  const hold = step.kind === "hold";
  return {
    exerciseId: step.exerciseId,
    ...(step.blockType === "warmup" || step.blockType === "cooldown" ? { warm: true } : {}), // not counted as a set
    reps: hold ? null : reps,
    weight: hold ? null : weight,
    plannedReps: step.reps?.[1] ?? null,
    plannedWeight: hold ? null : draft.weights?.[step.exerciseId]?.weight ?? null,
  };
}

// Back to the previous work/hold step, dropping the set it logged (and any after it).
export function backDraft(steps, draft) {
  const j = backIndex(steps, draft.stepIndex);
  if (j < 0) return draft;
  const skipped = (draft.skipped ?? []).filter((k) => k < j);
  return { ...draft, stepIndex: j, sets: draft.sets.slice(0, setsBefore(steps, j, skipped)), ...(draft.skipped ? { skipped } : {}) };
}

// Skip passes a set without logging it; the draft remembers which step, so Back stays exact.
export const skipDraft = (steps, draft) => ({
  ...draft, stepIndex: nextIndex(steps, draft.stepIndex),
  ...(loggable(steps[draft.stepIndex]) ? { skipped: [...(draft.skipped ?? []), draft.stepIndex] } : {}),
});

// "Step 12 of 37 · about 18 min left"; the done step is not counted.
export function whereText(steps, i, secondsLeft) {
  const min = Math.round(secondsLeft / 60);
  return `Step ${i + 1} of ${steps.length - 1} · ${min >= 1 ? `about ${min} min left` : "almost done"}`;
}

// Seconds of rest straight after step j, or null when the next step is not a rest (the second half of a pair, a cooldown).
export const restAfter = (steps, j) => (steps[j + 1]?.kind === "rest" ? steps[j + 1].seconds : null);

const repsWords = (r) => (r ? (r[0] === r[1] ? `${r[0]}` : `${r[0]} to ${r[1]}`) : null);
const weighted = (ex) => ex?.loadType === "pair" || ex?.loadType === "single";
const platesText = (p) => (!p ? "" : p.length ? `plates each end: ${p.map(fmtWeight).join(" + ")}` : "handle only");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- screen ----

export async function render(root, ctx) {
  const { state, audio, data } = ctx;
  let draft = state.loadDraft();
  if (!draft) { ctx.go("#/today"); return; }
  const settings = await state.getSettings(ctx.store);
  const { equipment } = settings;
  // Always the workout that was started, even if the plan has moved on since.
  const workout = data.programsById[draft.programId]?.workouts.find((w) => w.id === draft.workoutId);
  if (!workout) {
    root.append(h("h1", null, "Workout not found"),
      h("div", { class: "card stack" },
        h("p", null, "The workout in progress is no longer in this app's programs."),
        h("button", { class: "btn", type: "button", onclick: () => { state.clearDraft(); ctx.go("#/today"); } }, "Discard it")));
    return;
  }
  // Load per dumbbell for plate changes; read live, so a weight changed mid-workout counts.
  const loadOf = (id) => (weighted(data.exercisesById[id]) ? weightOf(draft, id) : null);
  const steps = expandWorkout(workout, data.exercisesById, state.draftSteps(draft, settings.restScale, loadOf));
  const sessions = await ctx.store.all("sessions"); // for each set's starting reps
  document.body.classList.add("is-playing"); // the picture runs under the status bar
  draft.stepIndex = Math.min(draft.stepIndex ?? 0, steps.length - 1);

  let alive = true;
  let token = 0; // bumped on every step change; async work for an old step checks it and stops
  let paused = false;
  let finishing = false;
  let timer = null; // { endsAt, total, left (when paused), fired:Set, onTick(left, elapsed) }
  let resuming = true; // the first show() after a reload may pick up the saved timer
  let saved = null;
  let resumed = false; // this step was reopened mid-timer: no start sounds
  const speak = safeSpeak((...a) => audio.say(...a));
  const speakText = safeSpeak((t) => audio.sayText(t));
  const firstTempo = steps.findIndex((s, i) => s.kind === "intro" && steps[i + 1]?.tempo);

  const exOf = (s) => data.exercisesById[s?.exerciseId];
  const startWeight = (exId) => weightOf(draft, exId) ?? snapDown(0, equipment);
  const save = () => { if (alive && !finishing) state.saveDraft(draft); };
  const weightWords = (ex, w) => (w != null ? `${fmtWeight(w)} lb${ex.loadType === "pair" ? " each hand" : ""}` : null);

  // ---- layout: progress on top, picture, the step, then a fixed bar of Back / Pause / Skip ----
  const fill = h("div", { class: "bar-fill" });
  const progress = h("div", { class: "bar play-progress", role: "progressbar", "aria-label": "Workout progress", "aria-valuemin": "0", "aria-valuemax": String(steps.length - 1) }, fill);
  const where = h("p", { class: "play-where num" });
  const media = h("div", { class: "play-media" });
  const stage = h("section", { class: "play-stage", "aria-label": "Current step" });
  const live = h("p", { class: "play-sr", "aria-live": "polite" });
  const ctrl = (name, label, onclick) => {
    const text = h("span", null, label);
    const b = h("button", { class: "play-ctrl", type: "button", onclick }, icon(name), text);
    b.label = text;
    return b;
  };
  const backBtn = ctrl("back", "Back", back);
  const pauseBtn = ctrl("pause", "Pause", togglePause);
  const skipBtn = ctrl("skip", "Skip", skip);
  pauseBtn.setAttribute("aria-pressed", "false");
  const controls = h("nav", { class: "play-controls", "aria-label": "Workout controls" }, backBtn, pauseBtn, skipBtn);

  // The Paused sheet covers everything; Resume is the big button, ending is the smaller one.
  const sheetName = h("p", { class: "play-sheet-name" });
  const sheetTime = h("p", { class: "play-sheet-time muted num" });
  const resumeBtn = h("button", { class: "btn btn-primary btn-block play-sheet-resume", type: "button", onclick: togglePause }, icon("play"), "Resume");
  const endBtn = h("button", { class: "btn btn-block", type: "button", onclick: confirmEnd }, "End workout");
  const sheet = h("div", { class: "play-sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "play-sheet-title", hidden: true,
    onkeydown: (e) => {
      if (e.key === "Escape" && !shell.querySelector(".play-dialog")) { e.preventDefault(); togglePause(); }
      if (e.key === "Tab" && !shell.querySelector(".play-dialog")) { e.preventDefault(); (document.activeElement === resumeBtn ? endBtn : resumeBtn).focus(); }
    } },
    h("div", { class: "play-sheet-box" },
      h("h2", { id: "play-sheet-title", class: "play-sheet-title" }, icon("pause"), "Paused"),
      sheetName, sheetTime, resumeBtn, endBtn,
      h("p", { class: "muted small" }, "Ending keeps every set you have logged.")));

  const wantsSound = settings.sounds || AUDIO_CHOICES.some(([k]) => audioOn(settings, k));
  const soundNote = h("p", { class: "play-sound-note", role: "status", hidden: true }, "Sound is paused. Tap the screen to turn it back on.");
  const shell = h("div", { class: "play" },
    h("div", { class: "play-main" }, media, stage),
    h("header", { class: "play-top" }, progress, where),
    controls, live, soundNote, sheet);
  root.append(shell);
  shell.addEventListener("pointerup", () => audio.unlock()); // iOS pauses audio after a reload, a call or a lock; any tap brings it back

  // Large picture; two pictures alternate start and end position.
  // has-media: the picture area shows; on-pic: it is a light picture, so the progress over it is dark text.
  const showPicture = (ex) => {
    media.replaceChildren(picture(ex, { size: "hero", swap: true, lazy: false }));
    shell.classList.add("has-media");
    shell.classList.toggle("on-pic", !!ex?.images?.length);
  };
  const clearPicture = () => { media.replaceChildren(); shell.classList.remove("has-media", "on-pic"); };
  const ahead = (i) => exOf(steps.slice(i).find((s) => s.exerciseId)); // the next exercise with a picture to show

  // ---- step changes ----
  function show(i) {
    token++;
    timer = null;
    saved = resuming ? timerFromDraft(draft, i) : null;
    resumed = !!saved;
    resuming = false;
    setPaused(false);
    draft = { ...draft, stepIndex: i };
    if (!saved) delete draft.timer;
    save();
    fill.style.width = `${(100 * i) / Math.max(1, steps.length - 1)}%`;
    progress.setAttribute("aria-valuenow", String(i));
    where.textContent = whereText(steps, i, estimateSeconds(steps.slice(i)));
    backBtn.disabled = backIndex(steps, i) < 0;
    const step = steps[i];
    skipBtn.disabled = step.kind === "done";
    shell.dataset.kind = step.kind === "work" && duration(step) == null ? "work" : step.kind;
    stage.replaceChildren();
    if (step.kind === "intro") showIntro(step, i);
    else if (step.kind === "rest") showRest(step, i);
    else if (step.kind === "done") finish(true);
    else if (step.kind === "effort") showEffort(step);
    else if (duration(step) != null) showTimed(step);
    else showWork(step, i);
  }

  // "Change plates: Take 5 off each end" when the lift step i leads into needs another load, else null.
  function changeLine(i) {
    const pc = plateChangeAt(steps, i, loadOf);
    return pc && h("p", { class: "play-change" },
      h("span", { class: "play-change-label" }, "Change plates"),
      h("span", null, `${plateChange(pc.from, pc.to, equipment)} (${fmtWeight(pc.from)} to ${fmtWeight(pc.to)} lb)`));
  }

  // "How was <lift>?" with Easy / About right / Hard. Optional: nothing waits for it. onAnswer runs after each tap.
  function effortAsk(ids, onAnswer = () => {}) {
    return h("div", { class: "play-effort" }, ids.map((id) => {
      const name = data.exercisesById[id]?.name ?? id;
      return h("div", { class: "play-effort-q" },
        h("p", { class: "play-effort-label" }, `How was ${name}?`),
        segmented(`How was ${name}?`, EFFORT_CHOICES, draft.effort?.[id] ?? null, (v) => {
          draft = { ...draft, effort: { ...draft.effort, [id]: v } };
          save();
          onAnswer();
        }));
    }));
  }

  // ---- effort: its own short step only when no rest follows a lift's last set ----
  function showEffort(step) {
    showPicture(exOf({ exerciseId: step.ask[0] }));
    const my = token;
    let armed = 0; // each answer restarts the wait, so a second question is not cut short
    const arm = () => {
      const k = ++armed;
      wait(EFFORT_SEC * 1000).then(() => { if (alive && my === token && k === armed && !paused) advance(); });
    };
    put(
      h("p", { class: "kicker play-kicker" }, "Quick check"),
      effortAsk(step.ask, () => { if (step.ask.every((id) => draft.effort?.[id])) advance(); else arm(); }),
      h("p", { class: "muted play-effort-help" }, "Optional. Easy means more weight next time."),
      primary("Next", () => advance(), "skip"),
    );
    announce(step.ask.map((id) => `How was ${exOf({ exerciseId: id })?.name}?`).join(" "));
    arm();
  }

  const announce = (text) => { live.textContent = text; };
  const put = (...nodes) => stage.append(...nodes.filter((n) => n != null)); // append() would print "null"
  const advance = () => show(nextIndex(steps, draft.stepIndex));
  const primary = (label, onclick, iconName = null) =>
    h("button", { class: "btn btn-primary btn-block play-primary", type: "button", onclick }, iconName && icon(iconName), label);

  function complete(set) {
    const next = nextIndex(steps, draft.stepIndex);
    draft = set ? state.logSet({ ...draft, stepIndex: next }, set) : { ...draft, stepIndex: next };
    show(next);
  }

  function setLine(step) {
    if (step.sets > 1) return `Set ${step.set} of ${step.sets}`;
    return { warmup: "Warm-up", cooldown: "Cool-down" }[step.blockType] ?? "";
  }

  // ---- intro ----
  function showIntro(step, i) {
    const ex = exOf(step);
    const work = steps[i + 1] ?? {};
    const w = weighted(ex) ? startWeight(ex.id) : null;
    const target = work.reps ? `${repsWords(work.reps)} reps` : `${work.seconds} s`; // a minute-by-minute set has both: reps are the target
    const rest = restAfter(steps, i + 1);
    showPicture(ex);
    put(
      h("p", { class: "kicker play-kicker" }, setLine(work) || "Up next"),
      h("h1", { class: "play-name" }, ex.name),
      h("div", { class: "chips play-chips" },
        work.reps ? chip(repsWords(work.reps), `reps${ex.sides === 2 ? " each side" : ""}`) : chip(`${work.seconds} s`, ex.sides === 2 ? "each side" : "hold"),
        w != null ? chip(`${fmtWeight(w)} lb`, ex.loadType === "pair" ? "each hand" : "one dumbbell") : null,
        rest ? chip(`${rest} s`, "rest after") : null),
      tempoWords(work.tempo) ? h("p", { class: "play-tempo" }, tempoWords(work.tempo)) : null,
      steps[i - 1]?.kind === "rest" ? null : changeLine(i), // after a rest, the rest already said it
      ex.tip ? h("p", { class: "play-tip" }, ex.tip) : null,
      primary("Start now", () => { audio.stop(); advance(); }, "play"),
    );
    announce(`${ex.name}. ${target}`);
    const { lineId, values } = introLine(ex, { weight: w, reps: repsWords(work.reps), seconds: work.seconds });
    const my = token;
    // A short floor so the screen can be read when the voice is off.
    const slow = i === firstTempo && work.tempo === "3-1-1";
    Promise.all([speak(lineId, values), wait(3000)])
      .then(([spoken]) => (spoken ? null : wait(5000))) // nothing was said: leave 8 s to read the screen
      .then(() => (slow && alive && my === token ? speak("slow-tempo") : null))
      .then(() => { if (alive && my === token && !paused) advance(); });
  }

  // ---- work (lifter-paced) ----
  function showWork(step, i) {
    const ex = exOf(step);
    const isWeighted = weighted(ex);
    if (!isWeighted) shell.dataset.kind = "work-light"; // no weight stepper: room for a bigger picture
    let reps = startReps(step, state.lastReps(sessions, ex.id));
    // A set straight after another lift (round 2 of a pair) has no rest or intro to say it, so it says it here.
    const change = ["rest", "intro"].includes(steps[i - 1]?.kind) ? null : changeLine(i);
    let w = isWeighted ? startWeight(ex.id) : null;
    const each = step.perSide ? " each side" : "";
    const repsNum = h("span", { class: "play-num", "aria-live": "off" }, String(reps));
    const weightNum = h("span", { class: "play-weight-num num" });
    const platesLine = h("p", { class: "play-plates muted" });
    const paint = () => {
      repsNum.textContent = String(reps);
      if (isWeighted) { weightNum.textContent = `${fmtWeight(w)} lb`; platesLine.textContent = platesText(platesFor(w, equipment)); }
    };
    const setReps = (d) => { reps = Math.max(0, reps + d); paint(); };
    const setWeight = (fn) => {
      w = fn(w, equipment);
      draft = applyWeightOverride(draft, ex.id, w);
      save();
      paint();
    };
    const my = token;
    const done = primary("Done", () => { if (my === token) complete(setFor(step, draft, { reps, weight: w })); }, "check");
    const stepBtn = (label, sign, fn) => h("button", { class: "btn play-step-btn", type: "button", "aria-label": label, onclick: fn }, sign);
    showPicture(ex);
    put(
      h("p", { class: "kicker play-kicker" }, setLine(step)),
      h("h1", { class: "play-name" }, ex.name),
      tempoWords(step.tempo) ? h("p", { class: "play-tempo" }, tempoWords(step.tempo)) : null,
      h("div", { class: "play-stepper", role: "group", "aria-label": `Reps${each}` },
        stepBtn("One less rep", "−", () => setReps(-1)),
        h("div", { class: "play-stepper-value" }, repsNum, h("span", { class: "play-unit" }, `reps${each}`)),
        stepBtn("One more rep", "+", () => setReps(1))),
      isWeighted ? h("div", { class: "play-stepper play-stepper-weight", role: "group", "aria-label": "Weight" },
        stepBtn("Lighter", "−", () => setWeight(stepDown)),
        h("div", { class: "play-stepper-value" }, weightNum, h("span", { class: "play-unit" }, ex.loadType === "pair" ? "each hand" : "one dumbbell")),
        stepBtn("Heavier", "+", () => setWeight(stepUp))) : null,
      isWeighted ? platesLine : null,
      change,
      done,
    );
    paint();
    done.focus({ preventScroll: true });
    announce(`${ex.name}. ${setLine(step)}. ${reps} reps${each}.`);
    audio.tone("go");
    if (!step.first) {
      if (isWeighted) speak("set-short", { set: step.set, sets: step.sets, reps, weight: w });
      else speak("set-short-body", { set: step.set, sets: step.sets, reps, exercise: ex });
    }
  }

  // ---- timed steps: rest, hold, rounds/emom box ----
  function startTimer(step, onTick) {
    const total = saved?.total ?? duration(step);
    timer = { step, endsAt: saved ? saved.endsAt : Date.now() + total * 1000, total, left: saved?.left ?? null, fired: new Set(), onTick };
    if (saved?.left != null) { // reopened while paused: stay paused, do not run down
      setPaused(true);
      onTick(timer.left, total - timer.left);
    }
    saveTimer();
    tick();
  }

  function saveTimer() {
    if (!timer) return;
    draft = { ...draft, timer: timerToDraft(draft.stepIndex, timer) };
    save();
  }

  function tick() {
    if (!alive || !timer || timer.left != null) return;
    const t = timer;
    const left = remaining(t.endsAt, Date.now());
    const elapsed = t.total - left;
    for (const c of dueCues(t.step, elapsed, t.fired, t.total)) {
      t.fired.add(c.id);
      if (c.stale) continue;
      if (c.tone) audio.tone(c.tone);
      else if (c.text) speakText(c.text);
      else if (c.line === "rest-next") speak("rest-next", { name: data.exercisesById[t.step.next?.exerciseId]?.name ?? "the next set" });
      else speak(c.line);
    }
    t.onTick(left, elapsed);
    if (left <= 0) {
      const step = t.step;
      timer = null;
      complete(loggable(step) ? setFor(step, draft) : null);
    }
  }

  function bigCount() { return h("p", { class: "play-num play-count", "aria-live": "off" }); }

  function showRest(step, i) {
    const next = step.next && data.exercisesById[step.next.exerciseId];
    const nextStep = steps.slice(i + 1).find((s) => loggable(s) && s.exerciseId === step.next?.exerciseId);
    const count = bigCount();
    const nw = next && weighted(next) ? weightOf(draft, next.id) : null;
    const nextWhat = nextStep && [
      nextStep.sets > 1 ? `Set ${nextStep.set} of ${nextStep.sets}` : null,
      nextStep.reps ? `${repsWords(nextStep.reps)} reps${next.sides === 2 ? " each side" : ""}` : nextStep.seconds ? `${nextStep.seconds} s` : null,
      next && weightWords(next, nw),
    ].filter(Boolean).join(" · ");
    if (step.ask) clearPicture(); else showPicture(next ?? ahead(i)); // the questions need the room
    put(
      h("p", { class: "kicker play-kicker" }, "Rest"),
      count,
      step.ask ? effortAsk(step.ask) : null,
      next ? h("div", { class: "play-next" }, h("p", { class: "play-next-label" }, "Up next"), h("p", { class: "play-next-name" }, next.name), nextWhat ? h("p", { class: "play-next-what num" }, nextWhat) : null) : null,
      changeLine(i),
      h("div", { class: "play-rest-actions" },
        h("button", { class: "btn play-more", type: "button", onclick: () => {
          if (!timer) return;
          timer.total += 15;
          if (timer.left != null) timer.left += 15; else timer.endsAt += 15000;
          timer.fired.delete("countdown");
          audio.stop();
          saveTimer();
          tick();
        } }, "+15 s"),
        primary("Skip rest", () => { audio.stop(); advance(); }, "skip")),
    );
    announce(`Rest ${step.seconds} seconds.${next ? ` Next: ${next.name}.` : ""}`);
    startTimer(step, (left) => { count.textContent = fmtTime(Math.ceil(left)); });
  }

  function showTimed(step) {
    const ex = step.exerciseId ? exOf(step) : null;
    const count = bigCount();
    const phase = h("p", { class: "play-phase" });
    const minute = ex && step.reps; // one set a minute: the clock runs, the reps are the job
    const w = minute ? weightOf(draft, ex.id) : null;
    const items = step.items
      ? h("ul", { class: "rows play-items" }, step.items.map((it) => {
        const iex = data.exercisesById[it.exerciseId];
        const iw = weightOf(draft, it.exerciseId);
        return h("li", { class: "item" }, picture(iex, { size: "xs" }),
          h("div", { class: "item-body" }, h("span", { class: "item-title" }, iex?.name ?? it.exerciseId),
            h("span", { class: "item-sub" }, [it.reps ? `${repsWords(it.reps)} reps` : null, iw != null ? `${fmtWeight(iw)} lb` : null].filter(Boolean).join(" · "))));
      }))
      : null;
    if (ex) showPicture(ex); else clearPicture();
    put(
      h("p", { class: "kicker play-kicker" }, setLine(step) || (step.items ? `${step.seconds / 60} minutes, as many rounds as you can` : "")),
      h("h1", { class: "play-name" }, ex?.name ?? "Rounds"),
      tempoWords(step.tempo) ? h("p", { class: "play-tempo" }, tempoWords(step.tempo)) : null,
      minute ? h("div", { class: "chips play-chips" },
        chip(repsWords(step.reps), `reps${ex.sides === 2 ? " each side" : ""}`),
        w != null ? chip(`${fmtWeight(w)} lb`, ex.loadType === "pair" ? "each hand" : "one dumbbell") : null) : null,
      minute ? h("p", { class: "play-tip" }, "Then rest until the minute ends.") : null,
      phase, count, items,
      primary("Done early", () => { audio.stop(); timer = null; complete(loggable(step) ? setFor(step, draft) : null); }, "check"),
    );
    announce(`${ex?.name ?? "Rounds"}. ${step.seconds} seconds${step.perSide ? " each side" : ""}.`);
    if (!resumed) audio.tone("go");
    if (resumed) { /* no start speech after a reload */ }
    else if (minute) { if (!step.first) speak("emom-next", { name: ex.name, reps: step.reps[1], weight: w, exercise: ex }); }
    else if (!step.first && step.sets > 1) speak("set-short-timed", { set: step.set, sets: step.sets, seconds: step.seconds, exercise: ex });
    startTimer(step, (left, elapsed) => {
      if (step.kind !== "hold") { count.textContent = fmtTime(Math.ceil(left)); return; }
      const p = holdPhase(step, elapsed);
      phase.textContent = { 1: "First side", 0: "Switch sides", 2: "Second side" }[p.side] ?? "Hold";
      count.textContent = String(Math.max(0, Math.ceil(p.left)));
    });
  }

  // ---- controls ----
  function setPaused(p) {
    paused = p;
    pauseBtn.label.textContent = p ? "Resume" : "Pause";
    pauseBtn.replaceChild(icon(p ? "play" : "pause"), pauseBtn.firstChild);
    pauseBtn.setAttribute("aria-pressed", String(p));
    shell.classList.toggle("is-paused", p);
    if (p) {
      const step = steps[draft.stepIndex];
      sheetName.textContent = step.kind === "rest" ? "Rest" : exOf(step)?.name ?? (step.items ? "Rounds" : "");
      sheetTime.textContent = timer?.left != null ? `${fmtTime(Math.ceil(timer.left))} left on the clock` : "";
    }
    if (sheet.hidden === !p) return;
    sheet.hidden = !p;
    (p ? resumeBtn : pauseBtn).focus({ preventScroll: true });
  }

  function togglePause() {
    if (finishing) return;
    const p = !paused;
    if (p) {
      audio.stop();
      if (timer) { timer.left = remaining(timer.endsAt, Date.now()); saveTimer(); }
    }
    setPaused(p);
    announce(p ? "Paused" : "Resumed");
    if (p) return;
    if (timer) {
      timer.endsAt = Date.now() + timer.left * 1000;
      timer.left = null;
      saveTimer();
      tick();
    } else if (["intro", "effort"].includes(steps[draft.stepIndex].kind)) {
      advance(); // the intro or effort step was cut short by Pause
    }
  }

  function back() {
    if (finishing || backIndex(steps, draft.stepIndex) < 0) return;
    audio.stop();
    draft = backDraft(steps, draft);
    show(draft.stepIndex);
  }

  // Moves on without logging a set (Done logs it).
  function skip() {
    if (finishing || steps[draft.stepIndex].kind === "done") return;
    audio.stop();
    timer = null;
    draft = skipDraft(steps, draft);
    show(draft.stepIndex);
  }

  function confirmEnd() {
    if (finishing || shell.querySelector(".play-dialog")) return;
    const close = () => { box.remove(); endBtn.focus(); };
    const title = h("h2", { id: "play-end-title" }, "End workout?");
    const saveBtn = h("button", { class: "btn btn-primary btn-block", type: "button", onclick: () => { box.remove(); finish(false); } }, "Save what I did");
    const box = h("div", { class: "play-dialog-backdrop" },
      h("div", { class: "play-dialog card stack", role: "dialog", "aria-modal": "true", "aria-labelledby": "play-end-title",
        onkeydown: (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } } },
        title,
        h("p", { class: "muted" }, `${draft.sets.length} ${draft.sets.length === 1 ? "set" : "sets"} logged so far.`),
        saveBtn,
        h("button", { class: "btn btn-block", type: "button", onclick: () => { alive = false; audio.stop(); state.clearDraft(); ctx.go("#/today"); } }, "Discard"),
        h("button", { class: "btn btn-quiet btn-block", type: "button", onclick: close }, "Keep going")));
    shell.append(box);
    saveBtn.focus();
  }

  async function finish(viaDone) {
    if (finishing) return;
    finishing = true;
    token++;
    timer = null;
    audio.stop();
    sheet.hidden = true;
    const msg = h("p", { class: "muted" }, "Saving…");
    clearPicture();
    stage.replaceChildren(h("h1", { class: "play-name" }, "Workout done"), msg);
    announce("Workout done");
    try {
      if (viaDone) audio.tone("done");
      const { session } = await state.finishSession(ctx.store, data, draft, ctx.now());
      if (viaDone) await speak("workout-done");
      if (alive) ctx.go(`#/summary/${encodeURIComponent(session.id)}`);
    } catch (err) {
      console.error(err);
      finishing = false;
      msg.textContent = "Could not save the workout. Nothing is lost: it is still kept on this device.";
      stage.append(h("button", { class: "btn btn-primary btn-block", type: "button", onclick: () => finish(viaDone) }, "Try again"));
    }
  }

  const onVisible = () => { if (document.visibilityState === "visible") tick(); };
  document.addEventListener("visibilitychange", onVisible);
  const interval = setInterval(() => { soundNote.hidden = !(wantsSound && audio.blocked?.()); tick(); }, 250);
  audio.keepAwake(true);
  audio.preload?.(["rest-next", "halfway", "workout-done", "switch-sides"]); // optional: not every audio build has it
  show(draft.stepIndex);

  return () => {
    alive = false;
    token++;
    clearInterval(interval);
    document.removeEventListener("visibilitychange", onVisible);
    audio.keepAwake(false);
    audio.stop();
    document.body.classList.remove("is-playing");
  };
}
