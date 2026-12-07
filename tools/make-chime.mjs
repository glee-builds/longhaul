// Writes sounds/chime.wav: a two-note chime, 16-bit PCM, mono, ~0.6 s.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RATE = 44100;

export function makeChime() {
  const notes = [{ f: 880, start: 0, len: 0.3 }, { f: 1318.5, start: 0.18, len: 0.42 }];
  const n = Math.round(RATE * 0.6);
  const samples = new Float32Array(n);
  for (const { f, start, len } of notes) {
    for (let i = 0; i < len * RATE; i++) {
      const t = i / RATE;
      const env = Math.min(1, t / 0.005) * Math.exp(-5 * t); // quick attack, soft decay
      samples[Math.round(start * RATE) + i] += 0.45 * env * Math.sin(2 * Math.PI * f * t);
    }
  }
  const data = Buffer.alloc(n * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

// Only write the file when run directly, not when imported by the test.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(new URL('../sounds/chime.wav', import.meta.url), makeChime());
}
