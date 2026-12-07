import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeChime } from '../tools/make-chime.mjs';

const check = (buf) => {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE');
  assert.equal(buf.readUInt32LE(4), buf.length - 8);
  assert.ok(buf.length > 44);
  assert.ok(buf.subarray(44).some((b) => b !== 0));
};

test('generator makes a valid WAV', () => check(makeChime()));
test('committed chime.wav is a valid WAV', () => check(readFileSync(new URL('../sounds/chime.wav', import.meta.url))));
