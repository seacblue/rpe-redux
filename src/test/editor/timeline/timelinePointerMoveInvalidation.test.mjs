/** Timeline pointer moves invalidate the surface only when visible interaction state changes. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  pointerButtonIsPressed,
  pointerDragDisposition,
  pointerDragThresholdCrossed,
  pointerInteractionChanged,
} from "../../../frontend/screens/editor/workspace/timeline/interaction/timelinePointerState.ts";

test("repeated note hover moves at one point do not invalidate", () => {
  assert.equal(
    pointerInteractionChanged({ x: 10, y: 20 }, { x: 10, y: 20 }, 0, 0, "notes", "notes"),
    false,
  );
});

test("pointer changes still invalidate the timeline", () => {
  assert.equal(
    pointerInteractionChanged({ x: 10, y: 20 }, { x: 11, y: 20 }, 0, 0, "events", "events"),
    true,
  );
  assert.equal(
    pointerInteractionChanged({ x: 10, y: 20 }, { x: 10, y: 20 }, 0, 1, "events", "events"),
    true,
  );
});

test("a released pointer cannot keep a note drag active", () => {
  assert.equal(pointerButtonIsPressed(0, 0), false);
  assert.equal(pointerButtonIsPressed(1, 0), true);
  assert.equal(pointerButtonIsPressed(2, 0), false);
  assert.equal(pointerButtonIsPressed(2, 2), true);
  assert.equal(pointerButtonIsPressed(undefined, 0), false);
});

test("a click stays armed until it crosses the drag threshold", () => {
  const start = { x: 10, y: 20 };
  assert.equal(pointerDragThresholdCrossed(start, { x: 12, y: 22 }), false);
  assert.equal(pointerDragThresholdCrossed(start, { x: 14, y: 24 }), true);
});

test("a note drag only advances for its owner and pressed button", () => {
  const base = {
    ownerPointerId: 7,
    eventPointerId: 7,
    buttons: 1,
    button: 0,
    start: { x: 10, y: 20 },
    current: { x: 10, y: 20 },
    armed: true,
  };
  assert.equal(pointerDragDisposition(base), "armed");
  assert.equal(pointerDragDisposition({ ...base, current: { x: 20, y: 20 } }), "dragging");
  assert.equal(pointerDragDisposition({ ...base, buttons: 0 }), "cancel");
  assert.equal(pointerDragDisposition({ ...base, buttons: undefined }), "cancel");
  assert.equal(pointerDragDisposition({ ...base, eventPointerId: 8 }), "ignore");
});

test("a prekey edge drag advances immediately for its owning pointer", () => {
  const start = { x: 10, y: 20 };
  assert.equal(
    pointerDragDisposition({
      ownerPointerId: 7,
      eventPointerId: 7,
      buttons: 2,
      button: 2,
      start,
      current: start,
      armed: false,
    }),
    "dragging",
  );
});
