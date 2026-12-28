/** The shared slider ratio maps any declared bounds onto the rail travel. */
import assert from "node:assert/strict";
import test from "node:test";
import { sliderRatio } from "../../../design/controls/sliderMode.ts";

test("the slider ratio clamps values to the declared bounds", () => {
  assert.equal(sliderRatio(0, 0, 100), 0);
  assert.equal(sliderRatio(25, 0, 100), 0.25);
  assert.equal(sliderRatio(100, 0, 100), 1);
  assert.equal(sliderRatio(-10, 0, 100), 0);
  assert.equal(sliderRatio(140, 0, 100), 1);
});

test("the slider ratio supports offset bounds and rejects degenerate input", () => {
  assert.equal(sliderRatio(15, 10, 20), 0.5);
  assert.equal(sliderRatio(30, 20, 20), 0);
  assert.equal(sliderRatio(Number.NaN, 0, 100), 0);
});
