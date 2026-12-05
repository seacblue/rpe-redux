/**
 * Line overview index contracts for non-Hold point anchoring, Hold clamping,
 * malformed/non-finite defensive guards, and event span preservation.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createEvent, createLine, createNote } from "../../../core/global/chart/chart.ts";
import { LineOverviewIndex } from "../../../core/global/chart/line/lineOverview.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";

/** Build a 120 BPM TempoMap (0.5 seconds per beat). */
function tempo120() {
  return new TempoMap([{ bpm: 120, startTime: [0, 0, 1] }]);
}

/** Valid version-2 `_reduxNoiseLine` payload matching `noiseLineSettings`. */
function validNoisePayload() {
  return {
    version: 2,
    invert: false,
    area: {
      bottomLeft: { x: -0.5, y: -0.5 },
      topRight: { x: 0.5, y: 0.5 },
      appearTime: [0, 0, 1],
      disappearTime: [8, 0, 1],
      activeIntervals: [{ startTime: [0, 0, 1], endTime: [8, 0, 1] }],
    },
  };
}

test("anchors inverted non-Hold notes (Tap, Flick, Drag) at startTime without mutating endTime", () => {
  const line = createLine("Inverted Non-Holds");
  const tap = { ...createNote(1, 4, 0), endTime: [1, 0, 1] };
  const flick = { ...createNote(3, 4, 100), endTime: [1, 0, 1] };
  const drag = { ...createNote(4, 4, 200), endTime: [1, 0, 1] };
  const tapEndRef = tap.endTime;
  line.notes = [tap, flick, drag];

  const overview = new LineOverviewIndex(line, tempo120());
  assert.equal(overview.matches(1.5, 2.5, true, false), true);
  assert.equal(overview.matches(2, 2, true, false), true);
  assert.equal(overview.matches(0, 1.5, true, false), false);

  const before = overview.sample(1, 1.5, 2.5);
  assert.equal(before.notes.length, 3);
  assert.equal(before.notesLeft, 3);
  for (const entry of before.notes) {
    assert.equal(entry.start, 2);
    assert.equal(entry.end, 2);
  }

  const atHit = overview.sample(2, 1.5, 2.5);
  assert.equal(atHit.notesLeft, 0);

  assert.equal(tap.endTime, tapEndRef);
  assert.deepEqual(tap.endTime, [1, 0, 1]);
  assert.deepEqual(flick.endTime, [1, 0, 1]);
  assert.deepEqual(drag.endTime, [1, 0, 1]);
});

test("ignores stale non-Hold endTime past startTime in queries and notesLeft", () => {
  const line = createLine("Stale Non-Holds");
  const tap = { ...createNote(1, 2, 0), endTime: [20, 0, 1] };
  const flick = { ...createNote(3, 2, 100), endTime: [20, 0, 1] };
  const drag = { ...createNote(4, 2, 200), endTime: [20, 0, 1] };
  line.notes = [tap, flick, drag];

  const overview = new LineOverviewIndex(line, tempo120());
  assert.equal(overview.matches(2, 9, true, false), false);
  assert.equal(overview.matches(1, 1, true, false), true);
  assert.equal(overview.sample(0.5, 0, 12).notesLeft, 3);
  assert.equal(overview.sample(1, 0, 12).notesLeft, 0);

  assert.deepEqual(tap.endTime, [20, 0, 1]);
  assert.deepEqual(flick.endTime, [20, 0, 1]);
  assert.deepEqual(drag.endTime, [20, 0, 1]);
});

test("does not read endTime on non-Hold notes with missing, malformed, sparse, or throwing endTime", () => {
  const sparseEnd = [1, 0, 1];
  delete sparseEnd[1];

  const throwingTap = { ...createNote(1, 6, 0) };
  Object.defineProperty(throwingTap, "endTime", {
    enumerable: true,
    get() {
      throw new Error("non-Hold endTime must never be read");
    },
  });

  const line = createLine("Unread EndTime");
  line.notes = [
    { ...createNote(1, 2, 0), endTime: undefined },
    { ...createNote(3, 2, 100), endTime: null },
    { ...createNote(4, 4, 0), endTime: [0, 0, 0] },
    { ...createNote(1, 4, 100), endTime: "bad" },
    { ...createNote(3, 4, 200), endTime: sparseEnd },
    throwingTap,
  ];

  const overview = new LineOverviewIndex(line, tempo120());
  const sampled = overview.sample(0, 0, 5);
  assert.equal(sampled.notes.length, 6);
  assert.equal(sampled.notesLeft, 6);
  for (const entry of sampled.notes) {
    assert.equal(entry.end, entry.start);
  }
  assert.equal(overview.sample(3, 0, 5).notesLeft, 0);
});

test("indexes normal, stringified, zero-length, reversed, and malformed-endTime Hold notes safely", () => {
  const sparseEnd = [1, 0, 1];
  delete sparseEnd[1];

  const normalHold = { ...createNote(2, 2, 0), endTime: [6, 0, 1] };
  const stringHold = { ...createNote(2, 2, 100), type: "2", endTime: [6, 0, 1] };
  const zeroHold = { ...createNote(2, 4, 0), endTime: [4, 0, 1] };
  const reversedHold = { ...createNote(2, 8, 0), endTime: [2, 0, 1] };
  const missingEndHold = { ...createNote(2, 10, 0), endTime: undefined };
  const badEndHold = { ...createNote(2, 10, 100), endTime: [0, 0, 0] };
  const sparseEndHold = { ...createNote(2, 10, 200), endTime: sparseEnd };

  const line = createLine("Holds");
  line.notes = [
    normalHold,
    stringHold,
    zeroHold,
    reversedHold,
    missingEndHold,
    badEndHold,
    sparseEndHold,
  ];

  const overview = new LineOverviewIndex(line, tempo120());
  const byItem = new Map(overview.sample(0, 0, 10).notes.map((entry) => [entry.item, entry]));

  assert.equal(byItem.size, 7);
  assert.deepEqual([byItem.get(normalHold).start, byItem.get(normalHold).end], [1, 3]);
  assert.deepEqual([byItem.get(stringHold).start, byItem.get(stringHold).end], [1, 3]);
  assert.deepEqual([byItem.get(zeroHold).start, byItem.get(zeroHold).end], [2, 2]);
  assert.deepEqual([byItem.get(reversedHold).start, byItem.get(reversedHold).end], [4, 4]);
  assert.deepEqual([byItem.get(missingEndHold).start, byItem.get(missingEndHold).end], [5, 5]);
  assert.deepEqual([byItem.get(badEndHold).start, byItem.get(badEndHold).end], [5, 5]);
  assert.deepEqual([byItem.get(sparseEndHold).start, byItem.get(sparseEndHold).end], [5, 5]);

  // Mid-Hold window hits the two spanning Holds even past their start time.
  assert.equal(overview.matches(2.25, 2.75, true, false), true);
  // Reversed Hold stays anchored at 4s and keeps its raw JSON endTime untouched.
  assert.equal(overview.matches(4, 4, true, false), true);
  assert.deepEqual(reversedHold.endTime, [2, 0, 1]);
  assert.equal(overview.sample(4.5, 0, 10).notesLeft, 3);
  assert.equal(overview.sample(5, 0, 10).notesLeft, 0);
});

test("skips unpositionable startTime notes and guards sparse notes and non-finite TempoSource results", () => {
  const sparseStart = [2, 0, 1];
  delete sparseStart[1];

  const validTap = createNote(1, 4, 0);
  const holdWithBadEnd = { ...createNote(2, 6, 0), endTime: [99, 0, 1] };
  const noteWithBadStart = createNote(1, 50, 0);

  const sparseNotes = new Array(6);
  sparseNotes[0] = null;
  sparseNotes[1] = { ...createNote(1, 2, 0), startTime: [0, 0, 0] };
  sparseNotes[2] = { ...createNote(1, 2, 0), startTime: sparseStart };
  sparseNotes[4] = validTap;
  sparseNotes[5] = holdWithBadEnd;
  sparseNotes.push(noteWithBadStart);

  const line = createLine("Defensive");
  line.notes = sparseNotes;

  const customTempo = {
    seconds(beat) {
      if (beat[0] === 50) {
        return Number.NaN;
      }
      if (beat[0] === 99) {
        return Number.POSITIVE_INFINITY;
      }
      return beat[0] * 0.5;
    },
  };

  const overview = new LineOverviewIndex(line, customTempo);
  const sampled = overview.sample(0, 0, 10);
  assert.equal(sampled.notes.length, 2);
  assert.deepEqual(
    sampled.notes.map((entry) => [entry.start, entry.end]),
    [
      [2, 2],
      [3, 3],
    ],
  );
  assert.equal(overview.sample(2.5, 0, 10).notesLeft, 1);
  assert.equal(overview.sample(3, 0, 10).notesLeft, 0);
});

test("keeps fake notes, noise-line notes, and full event spans intact", () => {
  const line = createLine("Authoring Overview");
  line._reduxNoiseLine = validNoisePayload();
  line.notes = [
    { ...createNote(1, 2, 0), isFake: 1, endTime: [0, 0, 1] },
    { ...createNote(2, 4, 0), isFake: 1, endTime: [6, 0, 1] },
  ];
  line.eventLayers[0].moveXEvents = [createEvent(0, 100, 0, 8)];
  line.extended = {
    scaleXEvents: [createEvent(1, 2, 0, 8)],
  };
  const shaders = [{ startTime: [0, 0, 1], endTime: [8, 0, 1] }];

  const overview = new LineOverviewIndex(line, tempo120(), shaders);
  const sampled = overview.sample(2, 0, 5);
  assert.equal(sampled.notes.length, 2);
  assert.equal(sampled.notesLeft, 1);
  assert.equal(overview.matches(2, 2, false, true), true);
  assert.equal(sampled.eventsLeft, 3);
  assert.equal(overview.sample(4, 0, 5).eventsLeft, 0);
});

test("resolves multi-BPM tempo maps accurately for non-Hold and Hold notes", () => {
  const tempo = new TempoMap([
    { bpm: 120, startTime: [0, 0, 1] },
    { bpm: 240, startTime: [4, 0, 1] },
  ]);
  const line = createLine("Multi BPM");
  // Beat 4 is 2s; at 240 BPM each subsequent beat is 0.25s, so beat 8 is 3s.
  const invertedTap = { ...createNote(1, 8, 0), endTime: [2, 0, 1] };
  const spanningHold = { ...createNote(2, 2, 0), endTime: [8, 0, 1] };
  line.notes = [invertedTap, spanningHold];

  const overview = new LineOverviewIndex(line, tempo);
  const byItem = new Map(overview.sample(0, 0, 5).notes.map((entry) => [entry.item, entry]));

  assert.deepEqual([byItem.get(invertedTap).start, byItem.get(invertedTap).end], [3, 3]);
  assert.deepEqual([byItem.get(spanningHold).start, byItem.get(spanningHold).end], [1, 3]);
  assert.equal(overview.sample(2.9, 0, 5).notesLeft, 2);
  assert.equal(overview.sample(3, 0, 5).notesLeft, 0);
});
