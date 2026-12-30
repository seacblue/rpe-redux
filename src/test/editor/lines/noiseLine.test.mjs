/** Migration projection of legacy noise-line settings into native block areas. */
import assert from "node:assert/strict";
import test from "node:test";
import { noiseAreaForLine } from "../../../core/global/chart/noise/noiseLine.ts";
import { noiseLineSizeAt } from "../../../core/global/chart/noise/noiseLineSize.ts";

const beat = (value) => [value, 0, 1];
const event = (start, end, from, to) => ({
  startTime: beat(start),
  endTime: beat(end),
  start: from,
  end: to,
  easingType: 1,
});

function legacyNoiseLine(overrides = {}) {
  const { area, invert = false, ...rest } = overrides;
  return {
    Name: "Noise",
    notes: [],
    eventLayers: [],
    ...rest,
    _reduxNoiseLine: {
      version: 2,
      invert,
      area: {
        bottomLeft: { x: -0.5, y: -0.5 },
        topRight: { x: 0.5, y: 0.5 },
        appearTime: beat(0),
        disappearTime: beat(10),
        activeIntervals: [],
        ...area,
      },
    },
  };
}

test("a legacy noise line projects a centered unit square with zero default sizes", () => {
  const area = noiseAreaForLine(legacyNoiseLine());
  assert.ok(area);
  assert.deepEqual(area.bottomLeft, { x: -0.5, y: -0.5 });
  assert.deepEqual(area.topRight, { x: 0.5, y: 0.5 });
  assert.deepEqual(area.activeIntervals, []);
  assert.equal(area.Name, "Noise");
  for (const track of [area.scaleXEvents, area.scaleYEvents]) {
    assert.equal(track.length, 1);
    assert.equal(track[0].start, 0);
    assert.equal(track[0].end, 0);
  }
});

test("an empty father string is treated as no parent", () => {
  const line = { ...legacyNoiseLine({ invert: true }), father: "" };
  const area = noiseAreaForLine(line);
  assert.ok(area);
  assert.equal(area.isInvert, true);
});

test("scale tracks become native area sizes without another base", () => {
  const line = legacyNoiseLine({
    extended: {
      scaleXEvents: [event(0, 2, 120, 240)],
      scaleYEvents: [event(0, 2, 60, 90)],
    },
  });
  const area = noiseAreaForLine(line);
  assert.ok(area);
  assert.deepEqual(
    area.scaleXEvents.map((item) => [item.start, item.end]),
    [[120, 240]],
  );
  assert.deepEqual(
    area.scaleYEvents.map((item) => [item.start, item.end]),
    [[60, 90]],
  );
});

test("a late size event gets an explicit zero span before it", () => {
  const line = legacyNoiseLine({
    extended: { scaleXEvents: [event(5, 10, 80, 160)] },
  });
  const area = noiseAreaForLine(line);
  assert.ok(area);
  assert.deepEqual(
    area.scaleXEvents.map((item) => [item.startTime, item.start, item.end]),
    [
      [beat(0), 0, 0],
      [beat(5), 80, 160],
    ],
  );
});

test("activation intervals drop empty spans and merge overlaps", () => {
  const line = legacyNoiseLine({
    area: {
      activeIntervals: [
        { startTime: beat(0), endTime: beat(2), readyFlash: 0.25 },
        { startTime: beat(1), endTime: beat(3), readyFlash: 1 },
        { startTime: beat(4), endTime: beat(4) },
      ],
    },
  });
  const area = noiseAreaForLine(line);
  assert.ok(area);
  assert.equal(area.activeIntervals.length, 1);
  assert.deepEqual(area.activeIntervals[0].startTime, beat(0));
  assert.deepEqual(area.activeIntervals[0].endTime, beat(3));
  assert.equal(area.activeIntervals[0].readyFlash, 0.25);
});

test("noise size is zero before the first scale event", () => {
  const track = { sources: [{}], starts: Float64Array.from([2]) };
  assert.equal(noiseLineSizeAt(track, 1.5, 1.999), 0);
  assert.equal(noiseLineSizeAt(track, 1.5, 2), 1.5);
  assert.equal(noiseLineSizeAt({ sources: [], starts: new Float64Array() }, 1.5, 10), 0);
});
