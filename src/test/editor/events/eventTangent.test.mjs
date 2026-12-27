/** Tangent tests keep the movement sampling and angle unwrapping deterministic. */
import assert from "node:assert/strict";
import test from "node:test";
import { createEvent } from "../../../core/global/chart/chart.ts";
import {
  numericTrackValueAt,
  replaceSelectedTangentEvents,
  tangentRotationEvents,
  unwrapTangentAngle,
} from "../../../core/edit/events/eventTangent.ts";

test("uses horizontal movement for a zero-degree tangent and clears linkgroup", () => {
  const rotation = createEvent(45, 45, 0, 1);
  rotation.linkgroup = 9;
  const result = tangentRotationEvents({
    lineIndex: 0,
    layer: 0,
    selectedRotationEvents: [rotation],
    rotationTrack: [rotation],
    moveXEvents: [createEvent(0, 10, 0, 1)],
    moveYEvents: [createEvent(0, 0, 0, 1)],
  });

  assert.equal(result.changed, 1);
  assert.deepEqual([result.events[0].start, result.events[0].end], [0, 0]);
  assert.equal(result.events[0].linkgroup, 0);
});

test("uses the signed vertical convention at both ends", () => {
  const rotation = createEvent(0, 0, 0, 1);
  const result = tangentRotationEvents({
    lineIndex: 1,
    layer: 2,
    selectedRotationEvents: [rotation],
    rotationTrack: [rotation],
    moveXEvents: [createEvent(0, 0, 0, 1)],
    moveYEvents: [createEvent(0, 10, 0, 1)],
  });

  assert.equal(result.changed, 1);
  assert.equal(result.events[0].start, -90);
  assert.equal(result.events[0].end, -90);
});

test("keeps a stationary angle but still cancels its link", () => {
  const rotation = createEvent(12, 24, 0, 1);
  rotation.linkgroup = 3;
  const result = tangentRotationEvents({
    lineIndex: 0,
    layer: 0,
    selectedRotationEvents: [rotation],
    rotationTrack: [rotation],
    moveXEvents: [createEvent(8, 8, 0, 1)],
    moveYEvents: [createEvent(4, 4, 0, 1)],
  });

  assert.equal(result.changed, 1);
  assert.equal(result.skipped, 0);
  assert.deepEqual([result.events[0].start, result.events[0].end], [12, 24]);
  assert.equal(result.events[0].linkgroup, 0);
});

test("unwraps an equivalent angle toward the previous rotation", () => {
  assert.equal(unwrapTangentAngle(-10, 170), 170);
  assert.equal(unwrapTangentAngle(100, -80), -80);
});

test("holds the last movement value across a gap", () => {
  const events = [createEvent(0, 8, 0, 1), createEvent(12, 20, 2, 3)];
  assert.equal(numericTrackValueAt(events, 1.5), 8);
  assert.equal(numericTrackValueAt(events, 2.5), 16);
});

test("replaces only selected legacy events when ids are absent", () => {
  const first = createEvent(0, 10, 0, 1);
  const untouched = createEvent(20, 30, 1, 2);
  const selected = createEvent(40, 50, 2, 3);
  delete first.id;
  delete untouched.id;
  delete selected.id;
  const replacement = { ...selected, start: 60, end: 70 };

  const result = replaceSelectedTangentEvents(
    [first, untouched, selected],
    [selected],
    [replacement],
  );

  assert.strictEqual(result[0], first);
  assert.strictEqual(result[1], untouched);
  assert.strictEqual(result[2], replacement);
});
