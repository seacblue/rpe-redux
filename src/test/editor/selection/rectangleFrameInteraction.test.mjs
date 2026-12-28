/** Verifies workspace selection gestures keep the editor frame loop alive only while dragging. */
import assert from "node:assert/strict";
import test from "node:test";
import { timelineInteractionActive } from "../../../frontend/screens/editor/workspace/runtime/frame/frameDrawing.ts";

/** Build the smallest public timeline shape needed by the frame interaction seam. */
function timelineWith({ rectangle = null, sweep = null } = {}) {
  return {
    rectangleSelection: () => rectangle,
    sweepSelection: () => sweep,
    gestures: {
      drag: null,
      eventInteraction: { drag: null },
      previewMarquee: null,
    },
  };
}

test("rectangle drag keeps continuous frames until the first pointerup endpoint", () => {
  const drag = { awaitingEndpoint: false };
  assert.equal(timelineInteractionActive(timelineWith({ rectangle: { drag } })), true);

  drag.awaitingEndpoint = true;
  assert.equal(timelineInteractionActive(timelineWith({ rectangle: { drag } })), false);
});

test("workspace sweep keeps continuous frames", () => {
  assert.equal(timelineInteractionActive(timelineWith({ sweep: { drag: {} } })), true);
});
