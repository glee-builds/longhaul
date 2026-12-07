// Prints every recorded voice clip as JSON { "<clip id>": "<text>" } for tools/make-voice.py.
// Clip ids come from the same helpers src/audio.js plays them with, so the two cannot drift apart.
// Usage: node tools/voice-script.mjs [repo folder]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLIP_TEXT, FIXED_FROM_LINES, weightClip, repsClip, secondsClip, setClip } from '../src/audio.js';

const FRACTION = { 0: '', 1: ' and a quarter', 2: ' and a half', 3: ' and three quarters' };

// 22.5 -> "22 and a half": the voice would otherwise read "22 point 5".
export const spokenPounds = (lb) => `${Math.floor(lb)}${FRACTION[Math.round(lb * 4) % 4]} pounds`;

export function voiceScript(exercises, lines) {
  const out = {};
  for (const ex of exercises) {
    out[`ex-${ex.id}-name`] = `${ex.name}.`;
    out[`ex-${ex.id}-intro`] = ex.intro;
    out[`ex-${ex.id}-tip`] = ex.tip;
  }
  for (let q = 10; q <= 240; q += 5) { // quarter pounds: 2.5 to 60 lb in 1.25 steps
    out[weightClip(q / 4, true)] = `${spokenPounds(q / 4)} in each hand.`;
    out[weightClip(q / 4, false)] = `${spokenPounds(q / 4)}.`;
  }
  for (let n = 1; n <= 30; n++) {
    out[repsClip(n, false)] = `${n} ${n === 1 ? 'rep' : 'reps'}.`;
    out[repsClip(n, true)] = `${n} ${n === 1 ? 'rep' : 'reps'} on each side.`;
  }
  for (let n = 5; n <= 120; n += 5) {
    out[secondsClip(n, false)] = `${n} seconds.`;
    out[secondsClip(n, true)] = `${n} seconds on each side.`;
  }
  for (let m = 1; m <= 6; m++) for (let n = 1; n <= m; n++) out[setClip(n, m)] = `Set ${n} of ${m}.`;
  for (const id of FIXED_FROM_LINES) out[id] = lines[id];
  Object.assign(out, CLIP_TEXT);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url));
  const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
  process.stdout.write(JSON.stringify(voiceScript(read('data/exercises.json').exercises, read('data/lines.json').lines), null, 1));
}
