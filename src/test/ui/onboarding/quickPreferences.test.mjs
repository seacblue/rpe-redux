/** Quick-preference normalization keeps first-run values within setting bounds. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  FIRST_RUN_RATIO_OPTIONS,
  normalizeQuickPreferences,
} from "../../../frontend/onboarding/quickPreferences.ts";

test("quick preferences clamp values and reject unknown aspect ratios", () => {
  const normalized = normalizeQuickPreferences({
    noteSize: 9,
    musicVolume: -1,
    effectsVolume: Number.NaN,
    previewRatio: "invalid",
  });

  assert.equal(normalized.noteSize, 1.2);
  assert.equal(normalized.musicVolume, 0);
  assert.equal(normalized.effectsVolume, 0.3);
  assert.equal(normalized.previewRatio, FIRST_RUN_RATIO_OPTIONS[0]);
});
