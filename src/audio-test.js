// Audio test page: which method lets cues play without stopping a podcast?
const $ = (id) => document.getElementById(id);
const MODES = [
  { id: 'default', label: 'Default', type: null },
  { id: 'ambient', label: 'Ambient', type: 'ambient' },
  { id: 'transient', label: 'Transient', type: 'transient' },
  { id: 'playback', label: 'Playback', type: 'playback' },
];
const CUE = 'Set 2 of 3. Goblet squat. 20 pounds. 10 reps. Keep your chest tall.';
const QUESTIONS = [
  ['podcast', 'Did the podcast keep playing?'],
  ['voice', 'Could you hear the voice clearly?'],
  ['full', 'Did cues keep coming for the full 2 minutes?'],
];
const RUN_MS = 120000, EVERY_MS = 20000;

let mode = 'default';
let ctx;
let voices = [];
let results = {};
try { results = JSON.parse(localStorage.getItem('longhaul-audio-results')) || {}; } catch { /* start empty */ }

// ---- audio mode ----
function setMode(id) {
  mode = id;
  const m = MODES.find((x) => x.id === id);
  document.querySelectorAll('#modes button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.id === id));
  if (!m.type) $('mode-status').textContent = 'Default: this page does not change how audio is shared.';
  else if (!navigator.audioSession) $('mode-status').textContent = 'Audio mode: not supported on this device.';
  else {
    try { navigator.audioSession.type = m.type; $('mode-status').textContent = `Audio mode set to ${m.label}.`; }
    catch (e) { $('mode-status').textContent = `Could not set ${m.label}: ${e.message}`; }
  }
  renderResults();
}

// ---- sounds ----
function getCtx() { // must be called from a tap
  ctx ||= new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state !== 'running') ctx.resume();
  return ctx;
}

function beeps() {
  const c = getCtx(), t0 = c.currentTime + 0.05;
  [[0, 880, 0.15], [0.5, 880, 0.15], [1, 880, 0.15], [1.5, 1320, 0.6]].forEach(([at, freq, len]) => {
    const o = c.createOscillator(), g = c.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.3, t0 + at);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + at + len);
    o.connect(g).connect(c.destination);
    o.start(t0 + at); o.stop(t0 + at + len + 0.05);
  });
}

function chime() {
  new Audio('sounds/chime.wav').play().catch((e) => ($('voice-status').textContent = `Chime failed: ${e.message}`));
}

function speak() {
  if (!('speechSynthesis' in window)) { $('voice-status').textContent = 'Speech is not supported on this device.'; return; }
  const u = new SpeechSynthesisUtterance(CUE);
  u.rate = 1.0;
  const v = voices.find((x) => x.voiceURI === $('voice').value);
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}

// ---- voices (iOS loads them late) ----
function loadVoices() {
  if (!('speechSynthesis' in window)) { $('voice-status').textContent = 'Speech is not supported on this device.'; return; }
  voices = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en'));
  const keep = $('voice').value;
  $('voice').replaceChildren(...voices.map((v) => new Option(`${v.name} (${v.lang})`, v.voiceURI)));
  if (keep) $('voice').value = keep;
  $('voice-status').textContent = voices.length ? `${voices.length} English voices found.` : 'No voices loaded yet.';
}

// ---- 2-minute test ----
let run = null; // { start, nextCue, timer }

function toggleRun() {
  if (run) return stopRun('Stopped');
  getCtx(); // unlock audio inside this tap
  run = { start: Date.now(), nextCue: Date.now(), timer: setInterval(tick, 250) };
  $('btn-run').textContent = 'Stop';
  $('btn-run').classList.add('run-on');
  tick();
}

function stopRun(msg) {
  clearInterval(run.timer);
  run = null;
  window.speechSynthesis?.cancel();
  $('btn-run').textContent = 'Start 2-minute test';
  $('btn-run').classList.remove('run-on');
  $('run-status').textContent = msg;
}

function tick() {
  const now = Date.now(); // timestamps, not tick counts: timers get throttled in the background
  if (now - run.start >= RUN_MS) return stopRun('Done. Answer the questions below.');
  if (now >= run.nextCue) {
    run.nextCue += EVERY_MS;
    beeps();
    setTimeout(speak, 2300); // after the long beep
  }
  const left = Math.ceil((run.nextCue - now) / 1000);
  const total = Math.ceil((RUN_MS - (now - run.start)) / 1000);
  $('run-status').textContent = `Next cue in ${left} s. Test ends in ${total} s.`;
}

// ---- keep screen on ----
let wantWake = false, sentinel = null;
async function requestWake() {
  if (!('wakeLock' in navigator)) return;
  try {
    sentinel = await navigator.wakeLock.request('screen');
    sentinel.addEventListener('release', showWake);
  } catch (e) { sentinel = null; $('wake-status').textContent = `Screen lock request failed: ${e.message}`; return; }
  showWake();
}
function showWake() {
  const b = $('btn-wake');
  b.setAttribute('aria-pressed', wantWake);
  b.textContent = `Keep screen on: ${wantWake ? 'on' : 'off'}`;
  if (!('wakeLock' in navigator)) $('wake-status').textContent = 'Not supported on this device.';
  else $('wake-status').textContent = sentinel && !sentinel.released ? 'Screen will stay on (active now).' : wantWake ? 'Asked for, but not active right now.' : 'Screen may turn off.';
}
async function toggleWake() {
  wantWake = !wantWake;
  if (wantWake) await requestWake();
  else { await sentinel?.release(); sentinel = null; }
  showWake();
}
document.addEventListener('visibilitychange', () => {
  if (wantWake && document.visibilityState === 'visible') requestWake();
});

// ---- results ----
function answer(q, val) {
  (results[mode] ||= {})[q] = val;
  try { localStorage.setItem('longhaul-audio-results', JSON.stringify(results)); } catch { /* private mode */ }
  renderResults();
}

function renderResults() {
  $('res-mode').textContent = MODES.find((m) => m.id === mode).label;
  $('questions').replaceChildren(...QUESTIONS.map(([q, text]) => {
    const d = document.createElement('div');
    d.className = 'q';
    d.innerHTML = `<p id="q-${q}"></p><div class="row" role="group" aria-labelledby="q-${q}"></div>`;
    d.querySelector('p').textContent = text;
    const row = d.querySelector('.row');
    [['Yes', true], ['No', false]].forEach(([label, val]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.className = val ? 'yes' : 'no';
      b.setAttribute('aria-pressed', results[mode]?.[q] === val);
      b.onclick = () => answer(q, val);
      row.append(b);
    });
    return d;
  }));
  const word = (v) => (v === undefined ? '-' : v ? 'Yes' : 'No');
  $('summary').replaceChildren(...MODES.map((m) => {
    const tr = document.createElement('tr');
    [m.label, ...QUESTIONS.map(([q]) => word(results[m.id]?.[q]))].forEach((t) => {
      const td = document.createElement('td'); td.textContent = t; tr.append(td);
    });
    return tr;
  }));
}

// ---- environment line ----
function showEnv() {
  const ua = navigator.userAgent;
  const ios = ua.match(/OS (\d+)[_.](\d+)/), safari = ua.match(/Version\/([\d.]+)/);
  const home = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  $('env').textContent = `iOS ${ios ? `${ios[1]}.${ios[2]}` : 'unknown'}, Safari ${safari ? safari[1] : 'unknown'}. Running from Home Screen: ${home ? 'yes' : 'no'}.`;
}

// ---- wire up ----
$('modes').replaceChildren(...MODES.map((m) => {
  const b = document.createElement('button');
  b.type = 'button'; b.dataset.id = m.id; b.textContent = m.label;
  b.onclick = () => setMode(m.id);
  return b;
}));
$('btn-speak').onclick = speak;
$('btn-voice').onclick = speak;
$('btn-beep').onclick = beeps;
$('btn-chime').onclick = chime;
$('btn-run').onclick = toggleRun;
$('btn-wake').onclick = toggleWake;
if ('speechSynthesis' in window) speechSynthesis.addEventListener('voiceschanged', loadVoices);
loadVoices();
setMode('default');
showWake();
showEnv();
