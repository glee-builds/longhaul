// Workout log: the whole session on one scrolling page. The lifter ticks sets in any order, can change reps and
// weight per set, and reads the pictures and form guide for each lift. No audio and nothing moves on by a clock;
// the countdown buttons are silent and only for the lifter's eyes. The pure logic lives in ../engine/log.js.
import { h, clear, fmtWeight, fmtTime, icon, picture, segmented, bar, toast } from "../ui.js";
import { stepUp, stepDown, snapDown, platesFor } from "../engine/loads.js";
import { repsText, plural } from "./programs.js";
import {
  EFFORT_CHOICES, buildSections, adoptDraft, slotValues, currentWeight, toggleSlot, editSlot, setRounds,
  entryDone, progress, setsFromLog, sectionDone, firstOpenBlock, nextOpenBlock, chipList, activeChipKey, allTicked, suggestion, shortHint,
  fillFromLast, canFillFromLast, changeSetCount, MAX_EXTRA_SETS, swapCandidates, swapExercise, rampUpBlock, isSuperset,
} from "../engine/log.js";
import { keepAwake } from "../wake.js";

// "3-1-1" (seconds down - pause - up) in words, or null when the value is not that shape.
function tempoWords(tempo) {
  const m = /^(\d{1,2})-(\d{1,2})-(\d{1,2})$/.exec(String(tempo ?? ""));
  if (!m) return null;
  const sec = (n) => `${+n} ${+n === 1 ? "second" : "seconds"}`;
  return `Slow: ${sec(m[1])} down, ${+m[2] ? `${sec(m[2])} pause` : "no pause"}, ${sec(m[3])} up`;
}

const platesText = (p) => (!p ? "" : p.length ? `plates each end: ${p.map(fmtWeight).join(" + ")}` : "handle only");
const isTimed = (e) => e.seconds != null && !e.reps;

// "3 sets of 8 to 12 reps, each side", "45 s, each side", "6 reps"
function targetText(section, entry) {
  const unit = isTimed(entry) ? `${entry.seconds} s` : `${repsText(entry.reps ?? [0, 0])} ${entry.reps && entry.reps[1] === 1 ? "rep" : "reps"}`;
  const n = entry.slots.length;
  const text = n > 1 && section.type !== "emom" ? `${plural(n, "set")} of ${unit}` : unit;
  return entry.perSide ? `${text}, each side` : text;
}

export async function render(root, ctx) {
  const { state, data } = ctx;
  let draft = state.loadDraft();
  if (!draft) { ctx.go("#/today"); return; }
  // Always the workout that was started, even if the plan has moved on since.
  const workout = data.programsById[draft.programId]?.workouts.find((w) => w.id === draft.workoutId);
  if (!workout) {
    root.append(h("h1", null, "Workout not found"),
      h("div", { class: "card stack" },
        h("p", null, "The workout in progress is no longer in this app's programs."),
        h("button", { class: "btn", type: "button", onclick: () => { state.clearDraft(); ctx.go("#/today"); } }, "Discard it")));
    return;
  }
  const { equipment } = await state.getSettings(ctx.store);
  const sessions = await ctx.store.all("sessions"); // for "Last time"
  // The plan with this draft's swapped lifts and added or dropped sets; rebuilt whenever the draft changes.
  let sections = buildSections(workout, data.exercisesById, draft);
  draft = adoptDraft(draft, sections);
  sections = buildSections(workout, data.exercisesById, draft);
  state.saveDraft(draft);

  let alive = true;
  let finishing = false;
  let saveFailed = false;
  let focusId = null; // data-fid of the control to refocus after a redraw
  const timers = new Map(); // timer key -> { endsAt, total }; survives redraws
  const ekey = (s, i) => `${s.blockIndex}-${i}`;
  // Exactly one block is open at a time (or none). howto: exercises whose written cues are showing.
  let openBlock = firstOpenBlock(sections, draft);
  let activeKey = null; // the chip last jumped to, kept while its block stays open
  const howto = new Set();
  let editKey = null; // the one set row whose weight and reps steppers are open (or none)
  const moreOpen = new Set(); // card keys whose "More" actions are showing
  let chipRow = null;

  const save = () => state.saveDraft(draft);
  const say = (text) => { live.textContent = text; };
  const live = h("p", { class: "log-sr", role: "status", "aria-live": "polite" });
  const page = h("div", { class: "log" });
  const dialogHost = h("div");
  root.append(page, live, dialogHost);

  // ---- silent countdowns, kept in `timers` and repainted from Date.now() so a sleeping phone stays right ----
  const timerText = (key, total) => {
    const t = timers.get(key);
    if (!t) return fmtTime(total);
    const left = (t.endsAt - Date.now()) / 1000;
    return left <= 0 ? "Time" : fmtTime(Math.ceil(left));
  };
  function timerButton(key, total, label, fid) {
    const btn = h("button", { type: "button", class: "btn log-timer num", "data-timer": key, "data-total": total, "data-fid": fid,
      "aria-pressed": String(timers.has(key)), "aria-label": label, onclick: () => {
        if (timers.has(key)) timers.delete(key); else timers.set(key, { endsAt: Date.now() + total * 1000, total });
        btn.setAttribute("aria-pressed", String(timers.has(key)));
        btn.lastChild.textContent = timerText(key, total);
      } }, icon("clock"), h("span", null, timerText(key, total)));
    return btn;
  }
  const paintTimers = () => {
    for (const b of root.querySelectorAll("[data-timer]")) {
      const text = timerText(b.dataset.timer, +b.dataset.total);
      if (b.lastChild.textContent !== text) b.lastChild.textContent = text;
    }
  };
  const interval = setInterval(paintTimers, 250);

  // ---- changes: always draft = fn(draft), save, redraw ----
  function change(next, fid) {
    const before = sections.map((s) => sectionDone(s, draft));
    draft = next;
    sections = buildSections(workout, data.exercisesById, draft);
    save();
    const after = sections.map((s) => sectionDone(s, draft));
    // The open block just finished: fold it away and open the next unfinished one. Never otherwise.
    // A rounds block stays open, because the lifter keeps counting rounds in it.
    let advanced = null;
    sections.forEach((s, i) => {
      if (before[i] || !after[i] || s.type === "rounds" || s.blockIndex !== openBlock) return;
      openBlock = nextOpenBlock(sections, draft, s);
      advanced = openBlock;
    });
    focusId = fid ?? null;
    draw();
    if (advanced != null) {
      const name = sections.find((s) => s.blockIndex === advanced)?.title;
      say(`${name} is open`);
      jumpTo(advanced, 0, false);
    }
  }
  const last = (e) => state.lastSets(sessions, e.exerciseId, draft.programId);
  const lastText = (hist) => {
    const same = hist.every((x) => x.weight === hist[0].weight);
    const lb = (x) => (x.weight != null ? ` at ${fmtWeight(x.weight)} lb` : "");
    return same ? `Last time: ${hist.map((x) => x.reps).join(", ")} reps${lb(hist[0])}`
      : `Last time: ${hist.map((x) => `${x.reps}${lb(x)}`).join(", ")}`;
  };
  const stepWeight = (e, w, dir) => {
    const from = w ?? snapDown(0, equipment);
    return dir > 0 ? stepUp(from, equipment) : stepDown(from, equipment);
  };

  // A − value + control. labels: [less, more].
  const stepper = (group, text, labels, onLess, onMore, fid, lessOff = false) =>
    h("div", { class: "log-stepper", role: "group", "aria-label": group },
      h("button", { type: "button", class: "btn log-step", "aria-label": labels[0], "data-fid": `${fid}-less`, disabled: lessOff, onclick: onLess }, "−"),
      h("span", { class: "log-step-value num" }, text),
      h("button", { type: "button", class: "btn log-step", "aria-label": labels[1], "data-fid": `${fid}-more`, onclick: onMore }, "+"));

  // Weight then reps, always visible on an open set row. Each value is a big number with a small unit under it.
  const val = (big, small) => [h("span", { class: "log-step-big" }, big), small && h("span", { class: "log-step-unit" }, small)];
  function controls(entry, slot, n, v, fid) {
    const w = v.weight;
    return h("div", { class: "log-controls" },
      entry.weighted && stepper(`Weight for set ${n}`, w == null ? val("No weight") : val(fmtWeight(w), "lb"), ["Lighter", "Heavier"],
        () => change(editSlot(draft, entry, slot, { weight: stepWeight(entry, w, -1) }), `${fid}-wt-less`),
        () => change(editSlot(draft, entry, slot, { weight: stepWeight(entry, w, 1) }), `${fid}-wt-more`), `${fid}-wt`),
      stepper(`Reps for set ${n}`, val(String(v.reps), v.reps === 1 ? "rep" : "reps"), ["One less rep", "One more rep"],
        () => change(editSlot(draft, entry, slot, { reps: Math.max(1, v.reps - 1) }), `${fid}-less`),
        () => change(editSlot(draft, entry, slot, { reps: v.reps + 1 }), `${fid}-more`), `${fid}-reps`, v.reps <= 1));
  }

  // The big round tick on a set row or a warm-up row.
  function tickBtn(entry, slot, n, key, v, label) {
    return h("button", { type: "button", class: "log-tick", "aria-pressed": String(v.done), "aria-label": label, "data-fid": `${key}-tick`,
      onclick: () => {
        const next = toggleSlot(draft, entry, slot, last(entry));
        say(`${label.replace(/ done$/, "")} ${slotValues(entry, slot, next, last(entry)).done ? "done" : "not done"}${n > 0 ? `, ${n} of ${entry.slots.length}` : ""}`);
        change(next, `${key}-tick`);
      } }, icon("check"));
  }

  // "15 lb × 8", "8 reps"
  const valueText = (entry, v) => {
    const reps = `${v.reps} ${v.reps === 1 ? "rep" : "reps"}`;
    if (!entry.weighted) return reps;
    return `${v.weight == null ? "No weight" : `${fmtWeight(v.weight)} lb`} × ${v.reps}`;
  };

  function setRow(section, entry, ei, slot, si) {
    const n = si + 1;
    const key = `${ekey(section, ei)}/${slot}`;
    const v = slotValues(entry, slot, draft, last(entry));
    const timed = v.reps == null;
    const editing = !timed && editKey === key;
    return h("li", { class: `log-row${v.done ? " log-row-done" : ""}` },
      h("div", { class: "log-row-line" },
        h("span", { class: "log-set-name" }, `Set ${n}`),
        timed && h("span", { class: "log-vals num" }, `${entry.seconds} s${entry.perSide ? " each side" : ""}`),
        !timed && h("button", { type: "button", class: "btn btn-quiet log-val num", "aria-expanded": String(editing), "aria-label": `Set ${n}: ${valueText(entry, v)}. Change`,
          "data-fid": `${key}-val`, onclick: () => { editKey = editing ? null : key; focusId = `${key}-val`; draw(); } }, valueText(entry, v)),
        h("button", { type: "button", class: "log-tick", "aria-pressed": String(v.done), "aria-label": `Set ${n} done`, "data-fid": `${key}-tick`,
          onclick: () => {
            const next = toggleSlot(draft, entry, slot, last(entry));
            if (editKey === key) editKey = null;
            say(`Set ${n} of ${entry.slots.length} ${slotValues(entry, slot, next, last(entry)).done ? "done" : "not done"}, ${data.exercisesById[entry.exerciseId]?.name ?? ""}`);
            change(next, `${key}-tick`);
          } }, icon("check"))),
      isTimed(entry) && timerButton(`t:${key}`, entry.seconds, `Timer for set ${n}`, `${key}-timer`),
      editing && controls(entry, slot, n, v, key));
  }

  // The pictures, the weight line and the written cues for one open card.
  function guide(entry, ex) {
    const files = ex?.images ?? [];
    const captions = files.length > 1 ? ["Start", "End"] : ["Position"];
    const pics = files.length
      ? h("div", { class: `log-pics log-pics-${files.length > 1 ? 2 : 1}` }, files.slice(0, 2).map((f, i) => h("figure", { class: "log-pic" },
        h("div", { class: "log-pic-box" }, h("img", { src: `images/exercises/${f}`, width: "512", height: "512", alt: `${ex.name}, ${captions[i].toLowerCase()} position`, loading: "lazy", decoding: "async" })),
        h("figcaption", null, captions[i]))))
      : null;
    const w = currentWeight(draft, entry.exerciseId);
    const hist = last(entry);
    const planned = draft.weights?.[entry.exerciseId];
    const sug = suggestion(entry, planned, state.lastChange(sessions, entry.exerciseId, draft.programId), hist);
    const moved = sug && w !== planned.weight;
    const firstOpen = entry.slots.find((sl) => !draft.log?.[sl]);
    const fill = canFillFromLast(draft, entry, hist) && h("button", { type: "button", class: "btn btn-quiet log-use", "data-fid": `${entry.exerciseId}-fill`,
      onclick: () => change(fillFromLast(draft, entry, hist), `${entry.exerciseId}-fill`) }, "Same as last time");
    const weight = entry.weighted && h("div", { class: "log-weight" },
      sug && !moved && h("p", { class: "log-suggest" }, "Suggested"),
      h("p", { class: "log-weight-line num" }, w == null ? "Set the weight on any set below" : `${fmtWeight(w)} lb${ex?.loadType === "single" ? ", one dumbbell" : " each hand"}`),
      w != null && h("p", { class: "muted small" }, platesText(platesFor(w, equipment))),
      sug && !moved && h("p", { class: "muted small" }, sug.reason),
      moved && h("p", { class: "muted small" }, `Suggested was ${fmtWeight(planned.weight)} lb.`),
      moved && firstOpen && h("button", { type: "button", class: "btn btn-quiet log-use", "data-fid": `${entry.exerciseId}-use`,
        onclick: () => change(editSlot(draft, entry, firstOpen, { weight: planned.weight }), `${entry.exerciseId}-use`) }, "Use suggested"),
      hist.length ? h("p", { class: "muted small" }, lastText(hist)) : null);
    const cues = h("div", { class: "log-guide" },
      ex?.tip && h("p", null, ex.tip),
      ex?.cues?.length ? h("ul", { class: "log-cues" }, ex.cues.map((c) => h("li", null, c))) : null,
      tempoWords(entry.tempo) && h("p", { class: "log-tempo" }, tempoWords(entry.tempo)));
    const hasCues = !!(ex?.tip || ex?.cues?.length || tempoWords(entry.tempo));
    return { pics, weight: weight || null, fill, cues, hasCues };
  }

  // Add or drop the last set: quiet buttons under the rows, each off at its limit.
  function setCountRow(entry) {
    if (!entry.adjustable) return [];
    const room = entry.slots.length < entry.plannedCount + MAX_EXTRA_SETS;
    const btn = (label, delta, on) => h("button", { type: "button", class: "btn btn-quiet log-setbtn", disabled: !on, "data-fid": `${entry.exerciseId}-${delta > 0 ? "add" : "drop"}`,
      onclick: () => {
        const n = entry.slots.length + delta;
        say(`${n} ${n === 1 ? "set" : "sets"}, ${data.exercisesById[entry.exerciseId]?.name ?? ""}`);
        change(changeSetCount(draft, entry, delta), `${entry.exerciseId}-${delta > 0 ? "add" : "drop"}`);
      } }, label);
    return [btn("Add a set", 1, room), btn("Remove a set", -1, entry.slots.length > 1)];
  }

  // "Swap exercise", only where there is something to swap to.
  function swapBtn(entry) {
    if (!swapCandidates(entry, sections, data.exercises).length) return null;
    return h("button", { type: "button", class: "btn btn-quiet log-swap", "data-fid": `${entry.exerciseId}-swap`, onclick: (e) => onSwap(entry, e.currentTarget) }, "Swap exercise");
  }

  function onSwap(entry, opener) {
    const name = data.exercisesById[entry.exerciseId]?.name ?? entry.exerciseId;
    const ticked = entry.slots.some((s) => draft.log?.[s]);
    const actions = swapCandidates(entry, sections, data.exercises).map(({ exercise, original }) => ({
      label: original ? `${exercise.name} (original)` : exercise.name, run: () => doSwap(entry, exercise.id) }));
    actions.push({ label: `Keep ${name}`, cls: "btn-quiet" });
    dialog({ title: `Swap ${name}`, lines: ["Use a different exercise for this one today. It is remembered for the next session of this program.",
      ...(ticked ? [`Sets already ticked for ${name} will be cleared.`] : [])], actions }, opener);
  }

  async function doSwap(entry, newId) {
    try {
      const planned = await state.planExerciseWeight(ctx.store, data, newId, entry.loadFactor, ctx.now(), draft.programId);
      await state.rememberSwap(ctx.store, draft.programId, draft.workoutId, entry.originalId, newId, ctx.now());
      if (!alive) return;
      change(swapExercise(draft, entry, newId, planned), `${newId}-head`);
    } catch (err) {
      console.error(err);
      toast("Could not swap the exercise.");
    }
  }

  // After a set that fell short: offer a lighter weight for the next set.
  function shortHintRow(entry) {
    const hint = shortHint(entry, draft);
    if (!hint || hint.weight == null) return null;
    const lighter = stepDown(hint.weight, equipment);
    if (!(lighter < hint.weight)) return null;
    if (slotValues(entry, hint.slot, draft, last(entry)).weight !== hint.weight) return null;
    return h("div", { class: "log-hint" },
      h("p", { class: "muted small" }, `That fell short of ${entry.reps[0]}. Try ${fmtWeight(lighter)} lb next set?`),
      h("button", { type: "button", class: "btn btn-quiet log-use", "data-fid": `${entry.exerciseId}-hint`,
        onclick: () => change(editSlot(draft, entry, hint.slot, { weight: lighter }), `${entry.exerciseId}-hint`) }, `Use ${fmtWeight(lighter)} lb`));
  }

  // "How to" toggle for one exercise; its content shows only while the exercise is in `howto`.
  function howtoBtn(entry, fid, cls = "") {
    const on = howto.has(entry.exerciseId);
    return h("button", { type: "button", class: `btn btn-quiet log-howto ${cls}`.trim(), "aria-expanded": String(on), "data-fid": fid,
      onclick: () => { if (on) howto.delete(entry.exerciseId); else howto.add(entry.exerciseId); focusId = fid; draw(); } }, "How to");
  }

  // Swap and History side by side, quiet, at the bottom of an open card.
  function footRow(entry) {
    const swap = swapBtn(entry);
    return h("div", { class: "log-foot" }, swap,
      h("a", { class: "btn btn-quiet log-more", href: `#/exercise/${encodeURIComponent(entry.exerciseId)}` }, "History and more"));
  }

  const isWarm = (s) => s.type === "warmup" || s.type === "cooldown";
  const cardKey = (s, i) => (isWarm(s) ? `${s.blockIndex}` : `${s.blockIndex}-${i}`);

  // Open or close the block that holds a header the lifter tapped.
  function toggleBlock(section, key) {
    openBlock = openBlock === section.blockIndex ? null : section.blockIndex;
    activeKey = key;
    focusId = `${key}-head`;
    draw();
  }

  function cardStatus(entry) {
    const done = entry.slots.length > 0 && entryDone(entry, draft);
    const n = entry.slots.filter((s) => slotValues(entry, s, draft, last(entry)).done).length;
    return !entry.slots.length ? null
      : done ? h("span", { class: "log-status log-status-done" }, icon("check"), "Done")
        : h("span", { class: "log-status num" }, `${n} of ${entry.slots.length}`);
  }

  // One quiet "More" button; the less-used actions of a lift show under it.
  function moreBlock(k, entry, parts) {
    const open = moreOpen.has(k);
    const swap = swapBtn(entry);
    return h("div", { class: "log-more-wrap" },
      h("button", { type: "button", class: "btn btn-quiet log-morebtn", "aria-expanded": String(open), "data-fid": `${k}-more`,
        onclick: () => { if (open) moreOpen.delete(k); else moreOpen.add(k); focusId = `${k}-more`; draw(); } }, "More"),
      open && h("div", { class: "log-setbtns" }, parts.fill, ...setCountRow(entry), swap,
        h("a", { class: "btn btn-quiet log-more", href: `#/exercise/${encodeURIComponent(entry.exerciseId)}` }, "History and more")));
  }

  function card(section, entry, ei) {
    const ex = data.exercisesById[entry.exerciseId];
    const k = cardKey(section, ei);
    const isOpen = openBlock === section.blockIndex;
    const parts = isOpen ? guide(entry, ex) : null; // pictures and weight above the set rows, cues behind "How to"
    const done = entry.slots.length > 0 && entryDone(entry, draft);
    const on = howto.has(entry.exerciseId);
    return h("section", { class: "card log-card", "data-card": k, "aria-label": ex?.name ?? entry.exerciseId },
      h("button", { type: "button", class: "log-head", "aria-expanded": String(isOpen), "data-fid": `${k}-head`, onclick: () => toggleBlock(section, k) },
        picture(ex, { size: "sm" }),
        h("span", { class: "log-head-text" },
          h("span", { class: "log-name" }, ex?.name ?? entry.exerciseId),
          h("span", { class: "log-target muted" }, targetText(section, entry) + (entry.weighted && entry.reps && currentWeight(draft, entry.exerciseId) != null ? ` · ${fmtWeight(currentWeight(draft, entry.exerciseId))} lb` : ""))),
        cardStatus(entry)),
      isOpen && h("div", { class: "log-body" },
        parts.pics, parts.weight,
        entry.slots.length ? h("ul", { class: "log-rows" }, entry.slots.map((slot, si) => setRow(section, entry, ei, slot, si))) : null,
        shortHintRow(entry),
        entry.asks && done && h("div", { class: "log-effort" },
          h("p", { class: "log-effort-label" }, `How was ${ex?.name ?? "it"}?`),
          segmented(`How was ${ex?.name ?? "it"}?`, EFFORT_CHOICES, draft.effort?.[entry.exerciseId] ?? null, (v) => {
            draft = { ...draft, effort: { ...draft.effort, [entry.exerciseId]: v } };
            save();
          }),
          h("p", { class: "muted small" }, "Optional. Easy raises the weight next time, Hard keeps it.")),
        parts.hasCues && h("div", { class: "log-howto-wrap" }, howtoBtn(entry, `${k}-howto`), on && parts.cues),
        moreBlock(k, entry, parts)));
  }

  // One compact warm-up or cool-down row: small picture, name, target, timer, tick. "How to" opens the rest.
  function warmRow(section, entry, ei) {
    const ex = data.exercisesById[entry.exerciseId];
    const key = ekey(section, ei);
    const slot = entry.slots[0];
    const v = slotValues(entry, slot, draft, last(entry));
    const timed = v.reps == null;
    const name = ex?.name ?? entry.exerciseId;
    const on = howto.has(entry.exerciseId);
    const parts = guide(entry, ex);
    return h("li", { class: `log-warm${v.done ? " log-row-done" : ""}`, "aria-label": name },
      h("div", { class: "log-warm-line" },
        h("button", { type: "button", class: "log-warm-info", "aria-expanded": String(on), "data-fid": `${key}-howto`,
          onclick: () => { if (on) howto.delete(entry.exerciseId); else howto.add(entry.exerciseId); focusId = `${key}-howto`; draw(); } },
          picture(ex, { size: "sm" }),
          h("span", { class: "log-head-text" },
            h("span", { class: "log-name" }, name),
            h("span", { class: "log-target muted" }, targetText(section, entry)),
            h("span", { class: "log-howto-word" }, "How to"))),
        timed && timerButton(`t:${key}/${slot}`, entry.seconds, `Timer for ${name}`, `${key}/${slot}-timer`),
        tickBtn(entry, slot, 0, key + "/" + slot, v, `${name} done`)),
      on && h("div", { class: "log-warm-more" },
        parts.pics,
        !timed && controls(entry, slot, 1, v, `${key}/${slot}`),
        parts.cues,
        footRow(entry)));
  }

  function sectionView(section) {
    const bi = section.blockIndex;
    const isOpen = openBlock === bi;
    if (isWarm(section)) {
      const nDone = section.entries.filter((e) => entryDone(e, draft)).length;
      const all = nDone === section.entries.length;
      const k = cardKey(section, 0);
      return h("section", { class: "log-section", "data-card": k },
        h("h2", { class: "log-h2" },
          h("button", { type: "button", class: "log-head log-warm-head", "aria-expanded": String(isOpen), "data-fid": `${k}-head`, onclick: () => toggleBlock(section, k) },
            h("span", { class: "log-head-text" }, h("span", { class: "log-name log-section-name" }, section.title)),
            all ? h("span", { class: "log-status log-status-done" }, icon("check"), "Done") : h("span", { class: "log-status num" }, `${nDone} of ${section.entries.length}`))),
        isOpen && h("ul", { class: "log-warm-list" }, section.entries.map((e, i) => warmRow(section, e, i))));
    }
    const notes = [];
    if (bi === rampUpBlock(sections)) notes.push(section.entries.length >= 2 ? "Ramp up first: one easy set of each lift at about half the weight." : "Ramp up first: one easy set at about half the weight.");
    const sup = isSuperset(section);
    if (sup) notes.push(`One set of each, back to back, then rest about ${section.restSec} s.`);
    else if (section.type === "pair" && section.entries.length >= 2) notes.push("Do these in any order: alternate them or finish one first.");
    if (!sup && (section.type === "pair" || section.type === "straight") && section.restSec > 0) notes.push(`Rest about ${section.restSec} s between sets.`);
    if (section.type === "emom") notes.push("One set at the top of each minute, cycling through these lifts.");
    if (section.type === "rounds") notes.push(`As many rounds as you can in ${section.minutes} minutes. Tap + after each round.`);
    const rounds = draft.rounds[bi] ?? 0;
    return h("section", { class: "log-section" },
      h("h2", null, sup ? "Superset" : section.title),
      isOpen && notes.length ? h("p", { class: "muted small log-note" }, notes.join(" ")) : null,
      isOpen && section.minutes != null && timerButton(`s:${bi}`, section.minutes * 60, `Countdown, ${section.minutes} minutes`, `s${bi}-timer`),
      h("div", { class: "log-cards" }, section.entries.map((e, i) => card(section, e, i))),
      isOpen && section.type === "rounds" && h("div", { class: "card log-card log-rounds" },
        h("h3", null, "Rounds done"),
        stepper("Rounds done", String(rounds), ["One less round", "One more round"],
          () => change(setRounds(draft, bi, Math.max(0, rounds - 1)), `r${bi}-less`),
          () => change(setRounds(draft, bi, rounds + 1), `r${bi}-more`), `r${bi}`, rounds <= 0)));
  }

  // Open a block from a chip or after one finishes: scroll its card to just under the strip and move focus to its header.
  function jumpTo(blockIndex, entryIndex, focus = true) {
    const sec = sections.find((s) => s.blockIndex === blockIndex);
    if (!sec) return;
    const k = cardKey(sec, entryIndex);
    const card_ = page.querySelector(`[data-card="${k}"]`);
    if (!card_) return;
    card_.scrollIntoView({ block: "start", behavior: "auto" });
    if (focus) card_.querySelector(".log-head")?.focus({ preventScroll: true });
  }

  function onChip(chip) {
    openBlock = chip.blockIndex;
    activeKey = chip.key;
    draw();
    jumpTo(chip.blockIndex, chip.entryIndex);
  }

  function chipsNav() {
    const chips = chipList(sections, draft, data.exercisesById);
    const active = activeChipKey(chips, openBlock, activeKey);
    const prevLeft = chipRow ? chipRow.scrollLeft : 0;
    chipRow = h("nav", { class: "log-chips", "aria-label": "Exercises" }, chips.map((c) =>
      h("button", { type: "button", class: `log-chip${c.done ? " log-chip-done" : ""}`, "data-chip": c.key, "aria-current": c.key === active ? "true" : null, onclick: () => onChip(c) },
        c.done && icon("check"),
        h("span", { class: "log-chip-label" }, c.label),
        c.done && h("span", { class: "log-sr" }, "done"))));
    chipRow.scrollLeft = prevLeft;
    return chipRow;
  }

  // Keep the current chip inside the visible part of the row (by scrolling the row only, never the page).
  function revealChip() {
    const cur = chipRow?.querySelector('[aria-current="true"]');
    if (!cur) return;
    const left = cur.offsetLeft - chipRow.offsetLeft;
    if (left < chipRow.scrollLeft) chipRow.scrollLeft = left - 8;
    else if (left + cur.offsetWidth > chipRow.scrollLeft + chipRow.clientWidth) chipRow.scrollLeft = left + cur.offsetWidth - chipRow.clientWidth + 8;
  }

  // ---- the page ----
  function draw() {
    if (!alive) return;
    const y = window.scrollY;
    const { done, total } = progress(sections, draft);
    const strip = h("div", { class: "log-strip" },
      h("p", { class: "log-strip-text num" }, total ? `${done} of ${total} sets` : "Count your rounds below"),
      bar(done, total, "Workout progress"),
      allTicked(sections, draft)
        ? h("button", { type: "button", class: "btn btn-primary btn-block log-finish-top", id: "log-finish-top", disabled: finishing, onclick: onFinish }, "Finish workout")
        : chipsNav());
    clear(page);
    page.append(
      h("a", { class: "back", href: "#/today" }, icon("back"), "Today"),
      h("h1", null, workout.name),
      strip,
      ...sections.map(sectionView),
      h("div", { class: "log-end" },
        saveFailed && h("p", { class: "muted" }, "Could not save the workout. Nothing is lost: it is still kept on this device."),
        h("button", { type: "button", class: "btn btn-primary btn-block", id: "log-finish", disabled: finishing, onclick: onFinish },
          saveFailed ? "Try again" : "Finish workout"),
        h("button", { type: "button", class: "btn btn-quiet btn-block", id: "log-discard", onclick: onDiscard }, "Discard workout")));
    window.scrollTo(0, y);
    page.style.setProperty("--log-strip-h", `${strip.offsetHeight}px`);
    revealChip();
    if (focusId) page.querySelector(`[data-fid="${focusId}"]`)?.focus({ preventScroll: true });
    focusId = null;
  }

  // A small confirm dialog: focus on the first button, Escape or the quiet button closes, Tab stays inside.
  function dialog({ title, lines, actions }, opener) {
    if (dialogHost.firstChild) return;
    const close = () => { dialogHost.replaceChildren(); opener?.focus(); };
    const buttons = actions.map((a) => h("button", { type: "button", class: `btn btn-block ${a.cls ?? ""}`.trim(), onclick: () => { close(); a.run?.(); } }, a.label));
    const box = h("div", { class: "log-dialog-backdrop" },
      h("div", { class: "log-dialog card stack", role: "dialog", "aria-modal": "true", "aria-labelledby": "log-dialog-title",
        onkeydown: (e) => {
          if (e.key === "Escape") { e.stopPropagation(); close(); }
          if (e.key === "Tab") { // keep focus inside
            const first = buttons[0], lastB = buttons[buttons.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); lastB.focus(); }
            else if (!e.shiftKey && document.activeElement === lastB) { e.preventDefault(); first.focus(); }
          }
        } },
        h("h2", { id: "log-dialog-title" }, title), lines.map((l) => h("p", { class: "muted" }, l)), buttons));
    dialogHost.append(box);
    buttons[0].focus();
  }

  function onFinish(e) {
    if (finishing) return;
    const { done, total } = progress(sections, draft);
    const rounded = Object.values(draft.rounds).some((n) => n > 0);
    if (done === 0 && !rounded) {
      dialog({ title: "Finish workout?", lines: ["Nothing is logged yet, so there is nothing to save."], actions: [{ label: "Keep going", cls: "btn-quiet" }] }, e.currentTarget);
    } else if (done >= total) {
      save_();
    } else {
      dialog({ title: "Finish workout?", lines: [`${done} of ${total} sets logged.`], actions: [
        { label: "Save what I did", cls: "btn-primary", run: save_ }, { label: "Keep going", cls: "btn-quiet" }] }, e.currentTarget);
    }
  }

  async function save_() {
    if (finishing) return;
    finishing = true;
    saveFailed = false;
    draw();
    try {
      const sets = setsFromLog(sections, draft);
      const { session } = await state.finishSession(ctx.store, data, { ...draft, sets }, ctx.now());
      if (alive) ctx.go(`#/summary/${encodeURIComponent(session.id)}`);
    } catch (err) {
      console.error(err);
      finishing = false;
      saveFailed = true;
      toast("Could not save the workout.");
      draw();
    }
  }

  function onDiscard(e) {
    dialog({ title: "Discard this workout?", lines: ["Nothing from it is saved."], actions: [
      { label: "Discard", run: () => { alive = false; state.clearDraft(); ctx.go("#/today"); } },
      { label: "Keep going", cls: "btn-quiet" }] }, e.currentTarget);
  }

  Promise.resolve().then(() => keepAwake(true)).catch(() => {});
  draw();

  return () => {
    alive = false;
    clearInterval(interval);
    timers.clear();
    Promise.resolve().then(() => keepAwake(false)).catch(() => {});
  };
}
