/**
 * Covers when a batch replan may run: a sweep or marquee owns the selection until
 * it releases the pointer, and only then is the plan worth computing.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { selectionGestureActive } from "../../../frontend/screens/editor/workspace/runtime/bridge/selectionGestureGate.ts";

/** A timeline stub with the two live-gesture queries. */
function timeline(marquee, sweep) {
  return { rectangleSelection: () => marquee, sweepSelection: () => sweep };
}

test("no gesture defers nothing", () => {
  assert.equal(selectionGestureActive(timeline(false, false)), false);
});

test("a rectangle marquee keeps the batch preview deferred", () => {
  assert.equal(selectionGestureActive(timeline(true, false)), true);
});

test("a freehand sweep keeps the batch preview deferred", () => {
  assert.equal(selectionGestureActive(timeline(false, true)), true);
});

test("either gesture area is enough to defer", () => {
  assert.equal(selectionGestureActive(timeline(true, true)), true);
});

test("a released gesture replans again", () => {
  let marquee = true;
  const live = {
    rectangleSelection: () => marquee,
    sweepSelection: () => false,
  };
  assert.equal(selectionGestureActive(live), true);
  marquee = false;
  assert.equal(selectionGestureActive(live), false);
});
