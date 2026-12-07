import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtWeight, fmtTime } from "../src/ui.js";

test("fmtWeight drops trailing zeros", () => {
  assert.equal(fmtWeight(22.5), "22.5");
  assert.equal(fmtWeight(20), "20");
  assert.equal(fmtWeight(7.50), "7.5");
  assert.equal(fmtWeight(1.25), "1.25");
});

test("fmtTime is m:ss", () => {
  assert.equal(fmtTime(95), "1:35");
  assert.equal(fmtTime(0), "0:00");
  assert.equal(fmtTime(9), "0:09");
  assert.equal(fmtTime(600), "10:00");
  assert.equal(fmtTime(-3), "0:00");
});
