/** Verifies the shared flow interaction timeline used by every editor surface. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  getFlowInteractionSnapshot,
  publishFlowInteraction,
  resetFlowInteractions,
  subscribeFlowInteractions,
} from "../../../frontend/screens/editor/inspector/scripts/flowInteractionEvents.ts";

test.beforeEach(() => resetFlowInteractions());

test("records a normalized cross-surface timeline", () => {
  const notifications = [];
  const unsubscribe = subscribeFlowInteractions(() => notifications.push(true));
  publishFlowInteraction({ kind: "select", surface: "step", source: "step-1" });
  publishFlowInteraction({
    kind: "drag-start",
    surface: "expression",
    source: "left",
    pointerId: 4,
  });
  publishFlowInteraction({
    kind: "drag-over",
    surface: "expression",
    source: "left",
    target: "right",
  });
  publishFlowInteraction({
    kind: "drop",
    surface: "expression",
    source: "left",
    target: "right",
    pointerId: 4,
  });
  unsubscribe();

  const snapshot = getFlowInteractionSnapshot();
  assert.equal(snapshot.events.length, 4);
  assert.equal(snapshot.events[0].kind, "select");
  assert.equal(snapshot.events[1].surface, "expression");
  assert.equal(snapshot.events[3].kind, "drop");
  assert.equal(snapshot.active, null);
  assert.equal(notifications.length, 4);
});

test("keeps a drag active through hover and clears it on cancel", () => {
  publishFlowInteraction({ kind: "drag-start", surface: "step", source: "step-1" });
  assert.equal(getFlowInteractionSnapshot().active?.kind, "drag-start");
  publishFlowInteraction({
    kind: "drag-over",
    surface: "step",
    source: "step-1",
    target: "slot-2",
  });
  assert.equal(getFlowInteractionSnapshot().active?.target, "slot-2");
  publishFlowInteraction({ kind: "cancel", surface: "step", source: "step-1" });
  assert.equal(getFlowInteractionSnapshot().active, null);
});
