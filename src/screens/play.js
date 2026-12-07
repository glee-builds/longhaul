// Workout player: one step at a time from draft.stepIndex. The lifter taps only "Done" after
// each set; intros, rests and holds move on by themselves. The pure step machine is exported for tests.
import { h, fmtWeight, fmtTime } from "../ui.js";
import { introLine } from "../audio.js";
import { expandWorkout } from "../engine/sequence.js";
import { stepUp, stepDown, snapDown, platesFor } from "../engine/loads.js";

// ---- pure step machine (no DOM, no clock) ----

export const SWITCH_SEC = 5; // gap between the two sides of a per-side hold

// Steps that log a set when they finish.
export const loggable = (s) => (s.kind === "work" || s.kind === "hold") && !!s.exerciseId;
export const nextIndex = (steps, i) => Math.min(i + 1, steps.length - 1);
export function backIndex(steps, i) {
  for (let j = i - 1; j >= 0; j--) if (loggable(steps[j])) return j;
  return -1;
}
export const setsBefore = (steps, i) => steps.slice(0, i).filter(loggable).length;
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
  return { ...draft, stepIndex: j, sets: draft.sets.slice(0, setsBefore(steps, j)) };
}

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
  const steps = expandWorkout(workout, data.exercisesById, { restScale: settings.restScale });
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

  const exOf = (s) => data.exercisesById[s.exerciseId];
  const startWeight = (exId) => weightOf(draft, exId) ?? snapDown(0, equipment);
  const save = () => { if (alive && !finishing) state.saveDraft(draft); };

  // ---- layout ----
  const fill = h("div", { class: "play-progress-fill" });
  const progress = h("div", { class: "play-progress", role: "progressbar", "aria-label": "Workout progress", "aria-valuemin": "0", "aria-valuemax": String(steps.length - 1) }, fill);
  const backBtn = h("button", { class: "btn btn-quiet", type: "button", onclick: back }, "Back");
  const pauseBtn = h("button", { class: "btn btn-quiet", type: "button", "aria-pressed": "false", onclick: togglePause }, "Pause");
  const endBtn = h("button", { class: "btn btn-quiet", type: "button", onclick: confirmEnd }, "End");
  const stage = h("section", { class: "play-stage", "aria-label": "Current step" });
  const live = h("p", { class: "play-sr", "aria-live": "polite" });
  const shell = h("div", { class: "play" }, progress, h("div", { class: "play-bar" }, backBtn, pauseBtn, endBtn), stage, live);
  root.append(shell);
  shell.addEventListener("pointerdown", () => audio.unlock(), { once: true }); // after a reload, audio waits for a tap (iOS)

  // ---- step changes ----
  function show(i) {
    token++;
    timer = null;
    paused = false;
    saved = resuming ? timerFromDraft(draft, i) : null;
    resumed = !!saved;
    resuming = false;
    pauseBtn.textContent = "Pause";
    pauseBtn.setAttribute("aria-pressed", "false");
    shell.classList.remove("is-paused");
    draft = { ...draft, stepIndex: i };
    if (!saved) delete draft.timer;
    save();
    fill.style.width = `${(100 * i) / Math.max(1, steps.length - 1)}%`;
    progress.setAttribute("aria-valuenow", String(i));
    backBtn.disabled = backIndex(steps, i) < 0;
    const step = steps[i];
    stage.replaceChildren();
    if (step.kind === "intro") showIntro(step, i);
    else if (step.kind === "rest") showRest(step);
    else if (step.kind === "done") finish(true);
    else if (duration(step) != null) showTimed(step);
    else showWork(step);
  }

  const announce = (text) => { live.textContent = text; };
  const put = (...nodes) => stage.append(...nodes.filter((n) => n != null)); // append() would print "null"
  const advance = () => show(nextIndex(steps, draft.stepIndex));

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
    put(
      h("p", { class: "play-kicker" }, setLine(work) || "Next"),
      h("h1", { class: "play-name" }, ex.name),
      h("p", { class: "play-target" }, [target, ex.sides === 2 ? " each side" : "", w != null ? ` · ${fmtWeight(w)} lb${ex.loadType === "pair" ? " each hand" : ""}` : ""].join("")),
      tempoWords(work.tempo) ? h("p", { class: "play-tempo" }, tempoWords(work.tempo)) : null,
      ex.tip ? h("p", { class: "play-tip" }, ex.tip) : null,
      ex.cues?.length ? h("ol", { class: "play-cues" }, ex.cues.map((c) => h("li", null, c))) : null,
      h("button", { class: "btn btn-block", type: "button", onclick: () => { audio.stop(); advance(); } }, "Skip intro"),
    );
    announce(`${ex.name}. ${target}`);
    const { lineId, values } = introLine(ex, { weight: w, reps: repsWords(work.reps), seconds: work.seconds });
    if (settings.voice === "short") values.intro = values.tip = null;
    const my = token;
    // A short floor so the screen can be read when the voice is off.
    const slow = i === firstTempo && work.tempo === "3-1-1";
    Promise.all([speak(lineId, values), wait(3000)])
      .then(() => (slow && alive && my === token ? speak("slow-tempo") : null))
      .then(() => { if (alive && my === token && !paused) advance(); });
  }

  // ---- work (lifter-paced) ----
  function showWork(step) {
    const ex = exOf(step);
    const isWeighted = weighted(ex);
    let reps = step.reps?.[1] ?? 0;
    let w = isWeighted ? startWeight(ex.id) : null;
    const each = step.perSide ? " each side" : "";
    const repsNum = h("span", { class: "play-num", "aria-live": "off" }, String(reps));
    const weightNum = h("span", { class: "play-weight-num" });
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
    const done = h("button", { class: "btn btn-primary btn-block play-done", type: "button",
      onclick: () => { if (my === token) complete(setFor(step, draft, { reps, weight: w })); } }, "Done");
    put(
      h("p", { class: "play-kicker" }, setLine(step)),
      h("h1", { class: "play-name" }, ex.name),
      tempoWords(step.tempo) ? h("p", { class: "play-tempo" }, tempoWords(step.tempo)) : null,
      h("div", { class: "play-stepper", role: "group", "aria-label": `Reps${each}` },
        h("button", { class: "btn play-step-btn", type: "button", "aria-label": "One less rep", onclick: () => setReps(-1) }, "−"),
        h("div", { class: "play-stepper-value" }, repsNum, h("span", { class: "play-unit" }, `reps${each}`)),
        h("button", { class: "btn play-step-btn", type: "button", "aria-label": "One more rep", onclick: () => setReps(1) }, "+")),
      isWeighted ? h("div", { class: "play-stepper play-stepper-weight", role: "group", "aria-label": "Weight" },
        h("button", { class: "btn play-step-btn", type: "button", "aria-label": "Lighter", onclick: () => setWeight(stepDown) }, "−"),
        h("div", { class: "play-stepper-value" }, weightNum, h("span", { class: "play-unit" }, ex.loadType === "pair" ? "each hand" : "one dumbbell")),
        h("button", { class: "btn play-step-btn", type: "button", "aria-label": "Heavier", onclick: () => setWeight(stepUp) }, "+")) : null,
      isWeighted ? platesLine : null,
      done,
    );
    paint();
    done.focus();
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
      paused = true;
      pauseBtn.textContent = "Resume";
      pauseBtn.setAttribute("aria-pressed", "true");
      shell.classList.add("is-paused");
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

  function showRest(step) {
    const next = step.next && data.exercisesById[step.next.exerciseId];
    const count = bigCount();
    const nextSets = steps.find((s) => s.exerciseId === step.next?.exerciseId && s.set === step.next?.set && loggable(s))?.sets;
    put(
      h("p", { class: "play-kicker" }, "Rest"),
      count,
      next ? h("p", { class: "play-next" }, `Next: ${next.name}`, nextSets > 1 ? h("span", { class: "muted" }, ` · set ${step.next.set} of ${nextSets}`) : null) : null,
      h("div", { class: "row play-rest-actions" },
        h("button", { class: "btn", type: "button", onclick: () => {
          if (!timer) return;
          timer.total += 15;
          if (timer.left != null) timer.left += 15; else timer.endsAt += 15000;
          timer.fired.delete("countdown");
          audio.stop();
          saveTimer();
          tick();
        } }, "+15 s"),
        h("button", { class: "btn", type: "button", onclick: () => { audio.stop(); advance(); } }, "Skip rest")),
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
      ? h("ul", { class: "play-cues" }, step.items.map((it) => h("li", null, `${data.exercisesById[it.exerciseId]?.name ?? it.exerciseId}${it.reps ? ` · ${repsWords(it.reps)} reps` : ""}${weightOf(draft, it.exerciseId) != null ? ` · ${fmtWeight(weightOf(draft, it.exerciseId))} lb` : ""}`)))
      : null;
    put(
      h("p", { class: "play-kicker" }, setLine(step) || (step.items ? `${step.seconds / 60} minutes` : "")),
      h("h1", { class: "play-name" }, ex?.name ?? "Rounds"),
      tempoWords(step.tempo) ? h("p", { class: "play-tempo" }, tempoWords(step.tempo)) : null,
      minute ? h("p", { class: "play-target" }, `${repsWords(step.reps)} reps${ex.sides === 2 ? " each side" : ""}${w != null ? ` · ${fmtWeight(w)} lb${ex.loadType === "pair" ? " each hand" : ""}` : ""}, then rest until the minute ends`) : null,
      phase, count, items,
      h("button", { class: "btn btn-block", type: "button", onclick: () => { audio.stop(); timer = null; complete(loggable(step) ? setFor(step, draft) : null); } }, minute ? "Done early" : "Skip"),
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
  function togglePause() {
    if (finishing) return;
    paused = !paused;
    pauseBtn.textContent = paused ? "Resume" : "Pause";
    pauseBtn.setAttribute("aria-pressed", String(paused));
    shell.classList.toggle("is-paused", paused);
    announce(paused ? "Paused" : "Resumed");
    if (paused) {
      audio.stop();
      if (timer) { timer.left = remaining(timer.endsAt, Date.now()); saveTimer(); }
    } else if (timer) {
      timer.endsAt = Date.now() + timer.left * 1000;
      timer.left = null;
      saveTimer();
      tick();
    } else if (steps[draft.stepIndex].kind === "intro") {
      advance(); // the intro was cut short by Pause
    }
  }

  function back() {
    if (finishing || backIndex(steps, draft.stepIndex) < 0) return;
    audio.stop();
    draft = backDraft(steps, draft);
    show(draft.stepIndex);
  }

  function confirmEnd() {
    if (finishing || shell.querySelector(".play-dialog")) return;
    const close = () => { box.remove(); endBtn.focus(); };
    const title = h("h2", { id: "play-end-title" }, "End workout?");
    const saveBtn = h("button", { class: "btn btn-primary btn-block", type: "button", onclick: () => { box.remove(); finish(false); } }, "Save what I did");
    const box = h("div", { class: "play-dialog-backdrop" },
      h("div", { class: "play-dialog card stack", role: "dialog", "aria-modal": "true", "aria-labelledby": "play-end-title",
        onkeydown: (e) => { if (e.key === "Escape") close(); } },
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
    const msg = h("p", { class: "muted" }, "Saving…");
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
  const interval = setInterval(tick, 250);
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
  };
}
