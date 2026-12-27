/** The event fitting seam preserves authored chains and materializes gaps as flat carry spans. */
import assert from "node:assert/strict";
import test from "node:test";
import { createEvent } from "../../../core/global/chart/chart.ts";
import { fitEventList } from "../../../core/edit/events/eventFit.ts";

test("fits touching numeric events into one eased span", () => {
  const result = fitEventList({
    lineIndex: 2,
    eventType: "moveXEvents",
    layer: 1,
    events: [createEvent(0, 10, 0, 1), createEvent(10, 20, 1, 2)],
    tolerance: 0.01,
  });

  assert.equal(result.bridgeCount, 0);
  assert.equal(result.events.length, 1);
  assert.deepEqual([result.events[0].start, result.events[0].end], [0, 20]);
  assert.deepEqual([result.events[0].startTime[0], result.events[0].endTime[0]], [0, 2]);
  assert.equal(result.lineIndex, 2);
  assert.equal(result.layer, 1);
  assert.equal(result.eventType, "moveXEvents");
});

test("inserts a constant linear bridge for a time gap", () => {
  const result = fitEventList({
    lineIndex: 0,
    eventType: "moveYEvents",
    layer: 0,
    events: [createEvent(4, 8, 0, 1), createEvent(12, 16, 2, 3)],
    tolerance: 0.01,
  });

  assert.equal(result.bridgeCount, 1);
  const bridge = result.events.find((event) => event.startTime[0] === 1);
  assert.ok(bridge);
  assert.deepEqual([bridge.start, bridge.end], [8, 8]);
  assert.deepEqual([bridge.startTime[0], bridge.endTime[0]], [1, 2]);
  assert.equal(bridge.easingType, 1);
});

test("keeps a value discontinuity as two spans even when times touch", () => {
  const result = fitEventList({
    lineIndex: 0,
    eventType: "rotationEvents",
    layer: 2,
    events: [createEvent(0, 10, 0, 1), createEvent(20, 30, 1, 2)],
    tolerance: 0.01,
  });

  assert.equal(result.bridgeCount, 0);
  assert.equal(result.events.length, 2);
  assert.deepEqual(
    result.events.map((event) => [event.start, event.end]),
    [
      [0, 10],
      [20, 30],
    ],
  );
});

test("rejects non-numeric event values", () => {
  assert.throws(
    () =>
      fitEventList({
        lineIndex: 0,
        eventType: "textEvents",
        layer: 0,
        events: [createEvent("%P%hello", "%P%world", 0, 1)],
        tolerance: 1,
      }),
    /eventFit\.numericOnly/u,
  );
});
