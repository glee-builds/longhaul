// All sound: spoken lines (recorded clips in sounds/voice, speechSynthesis as fallback) and tones (Web Audio).
// Browser objects are only touched inside functions, so this file imports safely in Node.

const fmt = (v) => (typeof v === 'number' ? String(Math.round(v * 100) / 100) : String(v));

// Fills {placeholders}. A missing value is left out, then stray spaces and punctuation are tidied.
export function fillLine(template, values = {}) {
  return template
    .replace(/\{(\w+)\}/g, (_, k) => (values[k] == null ? '' : fmt(values[k])))
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/[,;:]+(?=[.!?])/g, '')
    .replace(/([.!?])[.,;:!?]+/g, '$1')
    .replace(/^[\s.,;:!?]+/, '')
    .trim();
}

// Picks the intro line for an exercise and the values to fill it with.
export function introLine(exercise, { weight, reps, seconds } = {}) {
  const { name, intro, tip, loadType, sides } = exercise;
  const each = sides === 2;
  const values = { name, intro, tip, weight, reps, seconds, exercise };
  if (loadType === 'timed') return { lineId: each ? 'exercise-intro-timed-per-side' : 'exercise-intro-timed', values };
  if (loadType === 'bodyweight') return { lineId: each ? 'exercise-intro-bodyweight-per-side' : 'exercise-intro-bodyweight', values };
  if (loadType === 'single') return { lineId: each ? 'exercise-intro-per-side' : 'exercise-intro-single', values };
  // A pair worked one side at a time: the full line has no per-side variant, so the tip carries it.
  if (each) values.tip = tip ? `On each side. ${tip}` : 'On each side.';
  return { lineId: 'exercise-intro-full', values };
}

// ---- recorded clips ----
// tools/voice-script.mjs builds every clip's text from these ids; tools/make-voice.py records them.

// Fixed clips whose text is not a lines.json template as-is (say() also accepts these ids).
export const CLIP_TEXT = {
  'rest-next': 'Rest. Next up:',
  'switch-sides': 'Switch sides.',
  'eased-back': 'It has been a while, so today starts a little lighter.',
  'last-set': 'Last set.',
  'on-each-side': 'On each side.',
  'slow-tempo': 'Lower slowly for three seconds, and pause at the bottom.',
};
export const FIXED_FROM_LINES = ['halfway', 'workout-start', 'workout-done'];

// Each helper: undefined when the value is missing (left out, like fillLine), null when no clip exists.
const missing = (v) => v == null || v === '';
export function weightClip(w, each) {
  if (missing(w)) return undefined;
  const q = Number(w) * 4; // quarter pounds: clips are 2.5 to 60 lb in 1.25 steps
  if (!Number.isInteger(q) || q % 5 || q < 10 || q > 240) return null;
  return `w-${String(q / 4).replace('.', '_')}${each ? '-each' : ''}`;
}
export function repsClip(n, side) {
  if (missing(n)) return undefined;
  return Number.isInteger(Number(n)) && n >= 1 && n <= 30 ? `r-${Number(n)}${side ? '-side' : ''}` : null;
}
export function secondsClip(n, side) {
  if (missing(n)) return undefined;
  return Number.isInteger(Number(n)) && n % 5 === 0 && n >= 5 && n <= 120 ? `s-${Number(n)}${side ? '-side' : ''}` : null;
}
export function setClip(set, sets) {
  if (missing(set) || missing(sets)) return undefined;
  const [n, m] = [Number(set), Number(sets)];
  return Number.isInteger(n) && Number.isInteger(m) && n >= 1 && n <= m && m <= 6 ? `set-${n}-of-${m}` : null;
}

// Clip ids to play for a line, in order, or null when any needed clip does not exist (caller falls back to speech).
// opts.exercise: the exercise object the line is about; opts.short: the "short" voice mode.
export function clipsFor(lineId, values = {}, { exercise, short = false, explain = !short, tips = !short } = {}) {
  const ex = exercise;
  const side = ex?.sides === 2;
  const amount = () => (ex?.loadType === 'timed' ? secondsClip(values.seconds, side) : repsClip(values.reps, side));
  const load = () => (ex?.loadType === 'pair' || ex?.loadType === 'single'
    ? weightClip(values.weight, ex.loadType === 'pair') : undefined);
  let ids;
  if (lineId.startsWith('exercise-intro-')) {
    if (!ex) return null;
    ids = [`ex-${ex.id}-name`, explain ? `ex-${ex.id}-intro` : undefined, load(), amount(), tips ? `ex-${ex.id}-tip` : undefined];
  } else if (lineId.startsWith('set-short')) {
    ids = [setClip(values.set, values.sets), amount(),
      ex ? load() : weightClip(values.weight, false)];
  } else if (lineId === 'emom-next') {
    if (!ex) return null;
    ids = [`ex-${ex.id}-name`, amount(), load()];
  } else if (lineId === 'rest-next') {
    if (!ex) return null;
    ids = ['rest-next', `ex-${ex.id}-name`];
  } else if (CLIP_TEXT[lineId] != null || FIXED_FROM_LINES.includes(lineId)) {
    ids = [lineId];
  } else {
    return null;
  }
  if (ids.includes(null)) return null;
  return ids.filter((id) => id !== undefined);
}

const englishVoices = () => (globalThis.speechSynthesis?.getVoices() ?? [])
  .filter((v) => v.lang.toLowerCase().startsWith('en'));
const isUS = (v) => v.lang.replace('_', '-').toLowerCase() === 'en-us';

// Chosen at speak time because iOS fills getVoices() late (after voiceschanged).
function pickVoice(name) {
  const en = englishVoices();
  return en.find((v) => v.name === name)
    ?? en.find((v) => isUS(v) && /Enhanced|Premium/.test(v.name))
    ?? en.find((v) => isUS(v) && v.default)
    ?? en.find(isUS)
    ?? en[0]
    ?? null;
}

// What a workout can say or play, for Settings. Each is on unless settings.say[key] is false.
export const AUDIO_CHOICES = [
  ['announce', 'Exercise name, weight and reps'],
  ['explain', 'What the exercise is'],
  ['tips', 'Form tip'],
  ['sets', 'Set number at the start of each set'],
  ['next', 'What is next, during rest'],
  ['calls', 'Halfway, switch sides and other reminders'],
  ['ticks', 'Tick every 10 seconds on timed holds'],
];
// Older settings had voice: full | short | off; those still apply until a choice is saved.
export const audioOn = (settings, key) => settings.say?.[key] !== false
  && (key === 'ticks' || (settings.voice !== 'off' && !(settings.voice === 'short' && (key === 'explain' || key === 'tips'))));
const choiceFor = (lineId) => (lineId.startsWith('exercise-intro-') ? 'announce'
  : lineId.startsWith('set-short') || lineId === 'emom-next' ? 'sets'
    : lineId === 'rest-next' ? 'next' : 'calls');

// getSettings may be sync or async. lines: the "lines" object from data/lines.json.
// exercises: optional list; when left out, data/exercises.json is fetched the first time a line names an exercise.
export function createAudio({ getSettings, lines = {}, exercises = null }) {
  const table = lines.lines ?? lines;
  let ctx = null;
  let finishSpeech = null;
  let finishClips = null;
  let voiceOut = null;
  let turn = 0; // each say/sayText/stop takes a new turn; an older one stops where it is
  const playing = new Set();
  const voicePlaying = new Set();
  const buffers = new Map(); // clip id -> Promise<AudioBuffer>
  let clipIndex = null;
  let exerciseList = exercises ? Promise.resolve(exercises) : null;
  let wantAwake = false;
  let unlocked = false;
  let lock = null;

  const context = () => {
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!ctx && AC) ctx = new AC();
    return ctx;
  };

  const getJson = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); });

  // Voice gain (the boost) then a limiter so the boost cannot clip; tones keep their own path.
  function voiceChain(c, volume) {
    if (!voiceOut) {
      const limiter = c.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.1;
      voiceOut = c.createGain();
      voiceOut.connect(limiter).connect(c.destination);
    }
    voiceOut.gain.value = Math.min(3, Math.max(1, Number(volume) || 2));
    return voiceOut;
  }

  function load(id) {
    if (!buffers.has(id)) {
      const c = context();
      const p = fetch(`sounds/voice/${id}.m4a`)
        .then((r) => { if (!r.ok) throw new Error(`clip ${id}: ${r.status}`); return r.arrayBuffer(); })
        // Callback form: older Safari has no promise-returning decodeAudioData.
        .then((data) => new Promise((resolve, reject) => c.decodeAudioData(data, resolve, reject)));
      p.catch(() => buffers.delete(id)); // a failed load can be tried again later
      buffers.set(id, p);
    }
    return buffers.get(id);
  }

  async function findExercise(values = {}) {
    const ref = values.exercise ?? values.exerciseId;
    if (ref && typeof ref === 'object') return ref;
    if (!ref && !values.name) return null;
    exerciseList ??= getJson('data/exercises.json').then((d) => d.exercises ?? d);
    const list = await exerciseList.catch(() => { exerciseList = null; return []; });
    return list.find((e) => (ref ? e.id === ref : e.name === values.name)) ?? null;
  }

  function cancelVoice() {
    finishClips?.();
    for (const src of voicePlaying) { try { src.stop(); } catch { /* not started */ } }
    voicePlaying.clear();
    finishSpeech?.();
    globalThis.speechSynthesis?.cancel();
  }

  // Plays the clips back to back; resolves at the scheduled end (iOS can drop onended).
  // Returns null when a clip is missing or will not decode, so the caller falls back to speech.
  // A line that could not start within 2 s of its moment is dropped: late directions are worse than none.
  const tooLate = (asked) => Date.now() - asked > 2000;

  // Sound scheduled before iOS paused the context would play its leftover when the context wakes. Drop it first.
  function dropStale(c) {
    if (c.state === 'running') return;
    for (const src of [...voicePlaying, ...playing]) { try { src.stop(); } catch { /* not started */ } }
    voicePlaying.clear();
    playing.clear();
  }

  async function playClips(ids, myTurn, settings, asked = Date.now()) {
    const c = context();
    if (!c || !ids?.length) return null;
    let list;
    try { list = await Promise.all(ids.map(load)); } catch { return null; }
    if (myTurn !== turn) return undefined;
    // iOS leaves the context suspended or interrupted after a call or a lock; if it will not wake, the built-in voice speaks.
    if (c.state !== 'running') { dropStale(c); await Promise.race([c.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]); }
    if (c.state !== 'running') return null;
    if (myTurn !== turn || tooLate(asked)) return undefined;
    const out = voiceChain(c, settings.voiceVolume);
    let t = c.currentTime + 0.05;
    let last = null;
    for (const buffer of list) {
      last = c.createBufferSource();
      last.buffer = buffer;
      last.connect(out);
      last.start(t);
      voicePlaying.add(last);
      t += buffer.duration + 0.12;
    }
    const endsIn = t - 0.12 - c.currentTime;
    return new Promise((resolve) => {
      const finish = () => { clearTimeout(timer); if (finishClips === finish) finishClips = null; resolve(true); };
      const timer = setTimeout(finish, endsIn * 1000 + 250);
      finishClips = finish;
      last.onended = () => { voicePlaying.clear(); finish(); };
    });
  }

  function speak(text, settings) {
    const synth = globalThis.speechSynthesis;
    if (!synth || !text) return;
    const u = new SpeechSynthesisUtterance(text);
    const voice = pickVoice(settings.voiceName);
    if (voice) { u.voice = voice; u.lang = voice.lang; }
    return new Promise((resolve) => {
      // iOS sometimes never fires onend, so a timeout based on length ends the wait.
      // Each utterance ends only its own wait: a cancelled one's late onerror must not end the next.
      const finish = () => { clearTimeout(timer); if (finishSpeech === finish) finishSpeech = null; resolve(true); };
      const timer = setTimeout(finish, 3000 + text.length * 100);
      finishSpeech = finish;
      u.onend = u.onerror = finish;
      synth.speak(u);
    });
  }

  // Recorded clips when they all exist, else the built-in voice, so a line is never silent.
  // Resolves true only when something was spoken, so the player can give a silent step time to be read.
  async function speakLine(text, getIds, choice = 'calls') {
    const myTurn = ++turn;
    const asked = Date.now();
    cancelVoice();
    const settings = await getSettings();
    if (!audioOn(settings, choice) || myTurn !== turn) return;
    if (typeof text === 'function') text = text(settings);
    const ids = await getIds(settings).catch(() => null);
    if (myTurn !== turn) return;
    const played = await playClips(ids, myTurn, settings, asked);
    if (played !== null || myTurn !== turn || tooLate(asked)) return played;
    return speak(text, settings);
  }

  function clipTexts() {
    clipIndex ??= getJson('sounds/voice/index.json')
      .then((d) => new Map(Object.entries(d.clips).map(([id, c]) => [c.text, id])));
    clipIndex.catch(() => { clipIndex = null; });
    return clipIndex;
  }

  function sayText(text) {
    return speakLine(text, async () => {
      const id = (await clipTexts()).get(text);
      return id ? [id] : null;
    });
  }

  // Envelope ramps in and out over 10 ms so the oscillator never clicks.
  function beep(c, freq, at, dur, vol = 0.3) {
    const osc = c.createOscillator();
    const gain = c.createGain();
    const t = c.currentTime + at;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.01);
    gain.gain.setValueAtTime(vol, t + dur - 0.01);
    gain.gain.linearRampToValueAtTime(0, t + dur);
    osc.connect(gain).connect(c.destination);
    osc.onended = () => playing.delete(osc);
    playing.add(osc);
    osc.start(t);
    osc.stop(t + dur + 0.01);
  }

  // [freq Hz, start s, length s] per beep, and when the Promise resolves (s).
  const TONES = {
    tick: { beeps: [[1000, 0, 0.05]], end: 0.05 },
    go: { beeps: [[880, 0, 0.25]], end: 0.25 },
    countdown: { beeps: [[660, 0, 0.1], [660, 1, 0.1], [660, 2, 0.1], [990, 3, 0.5]], end: 3 },
    done: { beeps: [[523, 0, 0.15], [659, 0.15, 0.15], [784, 0.3, 0.4]], end: 0.7 },
  };

  async function tone(kind) {
    const spec = TONES[kind];
    if (!spec) throw new Error(`Unknown tone: ${kind}`);
    const settings = await getSettings();
    const c = settings.sounds && (kind !== 'tick' || audioOn(settings, 'ticks')) ? context() : null;
    if (c) for (const [f, at, dur] of spec.beeps) beep(c, f, at, dur);
    // Silent when sounds are off, but the timing stays the same.
    return new Promise((resolve) => setTimeout(resolve, spec.end * 1000));
  }

  async function onVisible() {
    if (wantAwake && document.visibilityState === 'visible') {
      try { lock = await navigator.wakeLock.request('screen'); } catch { /* denied or low battery */ }
    }
  }

  return {
    // Must run inside a tap handler (iOS unlocks audio only from a user gesture).
    async unlock() {
      // Resume before any await: iOS only allows it while the tap is still being handled.
      const c = context();
      if (c) dropStale(c);
      const resumed = c && c.state !== 'running' ? c.resume().catch(() => {}) : null;
      if (c && !unlocked) beep(c, 440, 0, 0.02, 0); // a silent sound finishes the unlock on older iOS
      const settings = await getSettings();
      await resumed;
      if (settings.audioMode && settings.audioMode !== 'default' && globalThis.navigator?.audioSession) {
        try { navigator.audioSession.type = settings.audioMode; } catch { /* unsupported type */ }
      }
      const synth = globalThis.speechSynthesis;
      if (synth && !unlocked) { // once: iOS queues utterances, and a queue of silent ones delays real speech
        unlocked = true;
        const u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        synth.speak(u);
      }
    },

    say(lineId, values) {
      const template = table[lineId] ?? CLIP_TEXT[lineId];
      if (template == null) throw new Error(`Unknown line: ${lineId}`);
      const parts = (settings) => ({ explain: audioOn(settings, 'explain'), tips: audioOn(settings, 'tips') });
      // The spoken fallback drops the same parts the clips do.
      const text = (settings) => { const p = parts(settings); return fillLine(template, { ...values, ...(p.explain ? {} : { intro: null }), ...(p.tips ? {} : { tip: null }) }); };
      return speakLine(text, async (settings) => clipsFor(lineId, values,
        { exercise: await findExercise(values), ...parts(settings) }), choiceFor(lineId));
    },

    sayText,
    tone,

    // Fetches and decodes clips ahead of time (for example every clip of the coming workout). Never rejects.
    preload(ids) {
      if (!context()) return Promise.resolve();
      return Promise.allSettled([...new Set(ids)].map(load)).then(() => {});
    },

    // True when the browser has paused sound and a tap is needed to bring it back.
    blocked: () => !!ctx && ctx.state !== 'running',

    stop() {
      turn++;
      cancelVoice();
      for (const osc of playing) { try { osc.stop(); } catch { /* already stopped */ } }
      playing.clear();
    },

    // English voices; waits briefly for voiceschanged when the list is still empty.
    async voices() {
      const synth = globalThis.speechSynthesis;
      if (!synth) return [];
      if (!englishVoices().length) {
        await new Promise((resolve) => {
          synth.addEventListener('voiceschanged', resolve, { once: true });
          setTimeout(resolve, 1500);
        });
      }
      return englishVoices().map(({ name, lang }) => ({ name, lang }));
    },

    // The lock drops whenever the page is hidden, so it is taken again on return.
    async keepAwake(on) {
      if (!globalThis.navigator?.wakeLock) return false;
      wantAwake = on;
      if (on) {
        document.addEventListener('visibilitychange', onVisible);
        try { lock = await navigator.wakeLock.request('screen'); } catch { return false; }
        return true;
      }
      document.removeEventListener('visibilitychange', onVisible);
      await lock?.release().catch(() => {});
      lock = null;
      return true;
    },
  };
}
