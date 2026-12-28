import assert from "node:assert/strict";
import test from "node:test";
import {
  replaceSelectedTraceEvents,
  selectTracePair,
  traceMovementToSpeed,
} from "../../../core/edit/events/eventTrace.ts";

const beat = (value) => [value, 0, 1];
const event = (start, end, startValue, endValue) => ({
  startTime: beat(start),
  endTime: beat(end),
  start: startValue,
  end: endValue,
  easingType: 1,
});

const selectionEntry = (type, lineIndex, layer, index = 0) => ({
  type,
  lineIndex,
  layer,
  index,
  event: event(0, 2, 0, 1),
});

test("accepts exactly one movement and one speed event on one line and layer", () => {
  const result = selectTracePair([
    selectionEntry("moveXEvents", 2, 1),
    selectionEntry("speedEvents", 2, 1, 3),
  ]);

  assert.equal(result.lineIndex, 2);
  assert.equal(result.layer, 1);
  assert.equal(result.axis, "moveXEvents");
  assert.equal(result.speed.index, 3);
});

test("rejects a trace selection that crosses lines or layers", () => {
  assert.throws(
    () =>
      selectTracePair([selectionEntry("moveXEvents", 2, 1), selectionEntry("speedEvents", 3, 1)]),
    /eventTrace\.selection\.line/,
  );
  assert.throws(
    () =>
      selectTracePair([selectionEntry("moveYEvents", 2, 1), selectionEntry("speedEvents", 2, 2)]),
    /eventTrace\.selection\.layer/,
  );
});

test("derives constant speed from X displacement in real seconds", () => {
  const move = event(0, 2, 0, 120);
  const speed = event(0, 2, 0, 0);

  const result = traceMovementToSpeed({
    lineIndex: 3,
    layer: 1,
    axis: "moveXEvents",
    movementEvent: move,
    speedEvent: speed,
    secondsAt: (value) => value * 0.5,
  });

  assert.ok(Math.abs(result.startSpeed - 120) < 1e-6);
  assert.ok(Math.abs(result.endSpeed - 120) < 1e-6);
  assert.ok(Math.abs(result.event.start - 120) < 1e-6);
  assert.ok(Math.abs(result.event.end - 120) < 1e-6);
});

test("keeps the signed speed for Y displacement", () => {
  const move = event(1, 3, 40, -20);
  const speed = event(1, 3, 0, 0);

  const result = traceMovementToSpeed({
    lineIndex: 0,
    layer: 0,
    axis: "moveYEvents",
    movementEvent: move,
    speedEvent: speed,
    secondsAt: (value) => value,
  });

  assert.ok(Math.abs(result.startSpeed + 30) < 1e-6);
  assert.ok(Math.abs(result.endSpeed + 30) < 1e-6);
});

test("replaces only the selected speed event when ids are absent", () => {
  const untouched = event(0, 1, 1, 2);
  const selected = event(1, 2, 3, 4);
  delete untouched.id;
  delete selected.id;
  const replacement = { ...selected, start: 9, end: 10 };

  const result = replaceSelectedTraceEvents([untouched, selected], [selected], [replacement]);

  assert.strictEqual(result[0], untouched);
  assert.strictEqual(result[1], replacement);
});
