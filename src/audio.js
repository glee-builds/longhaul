// All sound: spoken lines (speechSynthesis) and tones (Web Audio).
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
  const values = { name, intro, tip, weight, reps, seconds };
  if (loadType === 'timed') return { lineId: each ? 'exercise-intro-timed-per-side' : 'exercise-intro-timed', values };
  if (loadType === 'bodyweight') return { lineId: each ? 'exercise-intro-bodyweight-per-side' : 'exercise-intro-bodyweight', values };
  if (loadType === 'single') return { lineId: each ? 'exercise-intro-per-side' : 'exercise-intro-single', values };
  // A pair worked one side at a time: the full line has no per-side variant, so the tip carries it.
  if (each) values.tip = tip ? `On each side. ${tip}` : 'On each side.';
  return { lineId: 'exercise-intro-full', values };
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

// getSettings may be sync or async. lines: the "lines" object from data/lines.json.
export function createAudio({ getSettings, lines = {} }) {
  const table = lines.lines ?? lines;
  let ctx = null;
  let finishSpeech = null;
  const playing = new Set();
  let wantAwake = false;
  let lock = null;

  const context = () => {
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!ctx && AC) ctx = new AC();
    return ctx;
  };

  function sayText(text) {
    return Promise.resolve(getSettings()).then((settings) => {
      const synth = globalThis.speechSynthesis;
      finishSpeech?.();
      synth?.cancel();
      if (!synth || !text || settings.voice === 'off') return;
      const u = new SpeechSynthesisUtterance(text);
      const voice = pickVoice(settings.voiceName);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      return new Promise((resolve) => {
        // iOS sometimes never fires onend, so a timeout based on length ends the wait.
        // Each utterance ends only its own wait: a cancelled one's late onerror must not end the next.
        const finish = () => { clearTimeout(timer); if (finishSpeech === finish) finishSpeech = null; resolve(); };
        const timer = setTimeout(finish, 3000 + text.length * 100);
        finishSpeech = finish;
        u.onend = u.onerror = finish;
        synth.speak(u);
      });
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
    const c = (await getSettings()).sounds ? context() : null;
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
      const settings = await getSettings();
      const c = context();
      if (c?.state === 'suspended') await c.resume().catch(() => {});
      if (c) beep(c, 440, 0, 0.02, 0); // a silent sound finishes the unlock on older iOS
      if (settings.audioMode && settings.audioMode !== 'default' && globalThis.navigator?.audioSession) {
        try { navigator.audioSession.type = settings.audioMode; } catch { /* unsupported type */ }
      }
      const synth = globalThis.speechSynthesis;
      if (synth) {
        const u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        synth.speak(u);
      }
    },

    say(lineId, values) {
      const template = table[lineId];
      if (template == null) throw new Error(`Unknown line: ${lineId}`);
      return sayText(fillLine(template, values));
    },

    sayText,
    tone,

    stop() {
      finishSpeech?.();
      globalThis.speechSynthesis?.cancel();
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
