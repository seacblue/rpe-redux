/** Checks the Welcome activity heatmap's percentile-based intensity levels. */
import assert from "node:assert/strict";
import test from "node:test";

import { classifyActivityLevels } from "../../../frontend/screens/welcome/projects/activityHeatmap.ts";

test("keeps zero activity in its own level", () => {
  assert.deepEqual(classifyActivityLevels([0, 0, 0]), [0, 0, 0]);
});

test("uses P25, P50, and P75 instead of scaling against the maximum", () => {
  assert.deepEqual(classifyActivityLevels([0, 1, 2, 3, 4, 5, 6, 100]), [0, 1, 1, 2, 2, 3, 4, 4]);
});

test("keeps a single active day and tied maximums at level four", () => {
  assert.deepEqual(classifyActivityLevels([0, 4]), [0, 4]);
  assert.deepEqual(classifyActivityLevels([1, 2, 10, 10]), [1, 2, 4, 4]);
});
