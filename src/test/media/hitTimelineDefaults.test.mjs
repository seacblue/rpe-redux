/** The built-in hit sound follows a note's type; an authored custom sound overrides it. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createLine, createNote } from "../../core/global/chart/chart.ts";
import { EditorSession } from "../../core/edit/session/session.ts";
import { TempoMap } from "../../core/global/chart/timing/tempo.ts";
import {
  defaultHitSound,
  hitTimeline,
  isBuiltInHitSound,
  noteHitSound,
} from "../../core/media/hitTimeline.ts";

/** A one-line 120 BPM chart with the supplied notes. */
function chartWith(notes) {
  const chart = createChart();
  chart.BPMList = [{ bpm: 120, startTime: [0, 0, 1] }];
  chart.META.offset = 0;
  chart.judgeLineList[0].notes = notes;
  return chart;
}

/** The trigger sounds a chart produces, in time order. */
function sounds(chart) {
  return hitTimeline(chart, new TempoMap(chart.BPMList)).map((entry) => entry.sound);
}

test("each note type names its built-in hit sound", () => {
  assert.equal(defaultHitSound(1), "tap");
  assert.equal(defaultHitSound(2), "tap");
  assert.equal(defaultHitSound(3), "flick");
  assert.equal(defaultHitSound(4), "drag");
});

test("a note without a custom sound plays its type's built-in sound", () => {
  assert.deepEqual(
    sounds(
      chartWith([
        createNote(1, 2, 0),
        createNote(2, 4, 0),
        createNote(3, 6, 0),
        createNote(4, 8, 0),
      ]),
    ),
    ["tap", "tap", "flick", "drag"],
  );
});

test("changing a note's type changes its trigger sound immediately", () => {
  const chart = chartWith([createNote(1, 2, 0)]);
  const session = new EditorSession(chart);
  session.selection = new Set([0]);

  session.transformSelection("type", (note) => ({ ...note, type: 4 }));
  assert.deepEqual(sounds(session.chart), ["drag"]);
});

test("an authored custom sound overrides the type default", () => {
  assert.deepEqual(sounds(chartWith([{ ...createNote(1, 2, 0), hitsound: "hit.ogg" }])), [
    "hit.ogg",
  ]);
  assert.deepEqual(sounds(chartWith([{ ...createNote(4, 2, 0), hitSound: "hit.ogg" }])), [
    "hit.ogg",
  ]);
});

test("a Hold hit-sound keyword sounds as the tap channel", () => {
  assert.deepEqual(sounds(chartWith([{ ...createNote(2, 2, 0), hitsound: "hold" }])), ["tap"]);
});

test("an empty custom value falls back to the type default", () => {
  assert.deepEqual(sounds(chartWith([{ ...createNote(3, 2, 0), hitSound: "" }])), ["flick"]);
});

test("the custom sound reader prefers the RPE field and ignores empty values", () => {
  assert.equal(noteHitSound({ hitsound: "rpe.ogg", hitSound: "redux.ogg" }), "rpe.ogg");
  assert.equal(noteHitSound({ hitSound: "redux.ogg" }), "redux.ogg");
  assert.equal(noteHitSound({ hitSound: "" }), undefined);
  assert.equal(noteHitSound({}), undefined);
});

test("built-in hit-sound names cover the note kinds", () => {
  for (const name of ["tap", "drag", "flick", "hold"]) {
    assert.equal(isBuiltInHitSound(name), true);
  }
  for (const name of ["hit.ogg", "Tap", ""]) {
    assert.equal(isBuiltInHitSound(name), false);
  }
});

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

test("hitTimeline applies canonical noteIsFake predicate", () => {
  const excludedValues = [1, "1", " 1 ", true];
  const includedValues = [0, "0", "false", false, 2, -1, undefined, null, "", Number.NaN];
  const notes = [];
  let beat = 1;
  for (const isFake of excludedValues) {
    notes.push({ ...createNote(1, beat, 0), isFake, hitsound: `excluded-${String(isFake)}` });
    beat += 1;
  }
  const expectedSounds = [];
  for (const isFake of includedValues) {
    const label = `included-${String(isFake)}`;
    notes.push({ ...createNote(1, beat, 0), isFake, hitsound: label });
    expectedSounds.push(label);
    beat += 1;
  }
  assert.deepEqual(sounds(chartWith(notes)), expectedSounds);
});

test("hitTimeline keeps inverted, stale, and missing-endTime non-Holds without mutating endTime", () => {
  const invertedTap = { ...createNote(1, 4, 0), endTime: [1, 0, 1] };
  const invertedFlick = { ...createNote(3, 6, 0), endTime: [2, 0, 1] };
  const invertedDrag = { ...createNote(4, 8, 0), endTime: [3, 0, 1] };
  const staleTap = { ...createNote(1, 10, 0), endTime: [30, 0, 1] };
  const missingEndFlick = { ...createNote(3, 12, 0), endTime: undefined };
  const badEndDrag = { ...createNote(4, 14, 0), endTime: [0, 0, 0] };
  const invertedRef = invertedTap.endTime;
  const staleRef = staleTap.endTime;

  const chart = chartWith([
    invertedTap,
    invertedFlick,
    invertedDrag,
    staleTap,
    missingEndFlick,
    badEndDrag,
  ]);
  const entries = hitTimeline(chart, new TempoMap(chart.BPMList));

  assert.deepEqual(entries, [
    { time: 2, sound: "tap" },
    { time: 3, sound: "flick" },
    { time: 4, sound: "drag" },
    { time: 5, sound: "tap" },
    { time: 6, sound: "flick" },
    { time: 7, sound: "drag" },
  ]);
  assert.equal(invertedTap.endTime, invertedRef);
  assert.deepEqual(invertedTap.endTime, [1, 0, 1]);
  assert.deepEqual(invertedFlick.endTime, [2, 0, 1]);
  assert.deepEqual(invertedDrag.endTime, [3, 0, 1]);
  assert.equal(staleTap.endTime, staleRef);
  assert.deepEqual(staleTap.endTime, [30, 0, 1]);
  assert.equal(missingEndFlick.endTime, undefined);
  assert.deepEqual(badEndDrag.endTime, [0, 0, 0]);
});

test("hitTimeline filters reversed or malformed Holds and coerces string note types", () => {
  const sparseEnd = [16, 0, 1];
  delete sparseEnd[1];
  const reversedHold = { ...createNote(2, 12, 0), endTime: [10, 0, 1] };
  const reversedStringHold = { ...createNote(2, 14, 0), type: "2", endTime: [12, 0, 1] };
  const notes = [
    { ...createNote(2, 2, 0), endTime: [4, 0, 1] },
    { ...createNote(2, 4, 0), endTime: [4, 0, 1] },
    { ...createNote(2, 6, 0), startTime: [6, 0, 1], endTime: [6, 0, 2] },
    { ...createNote(2, 8, 0), type: "2", endTime: [10, 0, 1] },
    reversedHold,
    reversedStringHold,
    { ...createNote(2, 16, 0), endTime: undefined },
    { ...createNote(2, 18, 0), endTime: sparseEnd },
    { ...createNote(3, 20, 0), type: "3" },
    { ...createNote(4, 22, 0), type: "4" },
  ];
  const chart = chartWith(notes);
  const entries = hitTimeline(chart, new TempoMap(chart.BPMList), [0.1, 0.25]);

  assert.deepEqual(entries, [
    { time: 1.1, sound: "tap" },
    { time: 2.1, sound: "tap" },
    { time: 3.1, sound: "tap" },
    { time: 4.1, sound: "tap" },
    { time: 10.1, sound: "flick" },
    { time: 11.25, sound: "drag" },
  ]);
  assert.deepEqual(reversedHold.endTime, [10, 0, 1]);
  assert.deepEqual(reversedStringHold.endTime, [12, 0, 1]);
});

test("hitTimeline skips valid v2 noise lines while keeping v1 and malformed noise lines", () => {
  const chart = createChart();
  chart.BPMList = [{ bpm: 120, startTime: [0, 0, 1] }];
  chart.META.offset = 0;

  const standard = createLine("Standard");
  standard.notes = [createNote(1, 2, 0)];

  const noiseV2 = createLine("Noise V2");
  noiseV2._reduxNoiseLine = validNoisePayload();
  noiseV2.notes = [createNote(3, 4, 0)];

  const legacyV1 = createLine("Legacy V1");
  legacyV1._reduxNoiseLine = { version: 1 };
  legacyV1.notes = [createNote(4, 6, 0)];

  const malformedV2 = createLine("Malformed V2");
  malformedV2._reduxNoiseLine = {
    ...validNoisePayload(),
    area: { ...validNoisePayload().area, bottomLeft: { x: -1, y: -1 } },
  };
  malformedV2.notes = [createNote(1, 8, 0)];

  chart.judgeLineList = [standard, noiseV2, legacyV1, malformedV2];
  const tempo = new TempoMap(chart.BPMList);

  assert.deepEqual(hitTimeline(chart, tempo), [
    { time: 1, sound: "tap" },
    { time: 3, sound: "drag" },
    { time: 4, sound: "tap" },
  ]);
  assert.deepEqual(hitTimeline(chart, tempo, [0, 0], 0), [{ time: 1, sound: "tap" }]);
  assert.deepEqual(hitTimeline(chart, tempo, [0, 0], 1), []);
  assert.deepEqual(hitTimeline(chart, tempo, [0, 0], 2), [{ time: 3, sound: "drag" }]);
  assert.deepEqual(hitTimeline(chart, tempo, [0, 0], 3), [{ time: 4, sound: "tap" }]);
  assert.deepEqual(hitTimeline(chart, tempo, [0, 0], 99), []);
});

test("hitTimeline handles null or sparse arrays, missing META, and non-finite tempo values", () => {
  const sparseNotes = new Array(5);
  sparseNotes[0] = null;
  sparseNotes[1] = undefined;
  sparseNotes[3] = createNote(1, 2, 0);
  sparseNotes[4] = { ...createNote(1, 4, 0), startTime: [4, 0, 0] };

  const sparseLines = new Array(5);
  sparseLines[0] = null;
  sparseLines[1] = { notes: null };
  sparseLines[3] = { notes: sparseNotes };
  sparseLines[4] = { notes: [createNote(3, 6, 0)] };

  const chart = {
    BPMList: [{ bpm: 120, startTime: [0, 0, 1] }],
    judgeLineList: sparseLines,
  };
  const customTempo = {
    seconds(beat) {
      return beat[0] === 6 ? Number.NaN : beat[0] * 0.5;
    },
  };

  assert.deepEqual(hitTimeline(chart, customTempo), [{ time: 1, sound: "tap" }]);
  assert.deepEqual(hitTimeline(chart, customTempo, [0, 0], 2), []);
});

test("hitTimeline ignores Array.prototype slots, non-array judgeLineList, and invalid lineIndex", () => {
  const ownLine = createLine("Own");
  ownLine.notes = [createNote(1, 2, 0)];
  const protoLine = createLine("Proto");
  protoLine.notes = [createNote(3, 20, 0)];

  const sparse = new Array(2);
  sparse[1] = ownLine;
  const sparseChart = createChart();
  sparseChart.BPMList = [{ bpm: 120, startTime: [0, 0, 1] }];
  sparseChart.META.offset = 0;
  sparseChart.judgeLineList = sparse;
  const tempo = new TempoMap(sparseChart.BPMList);

  Array.prototype[0] = protoLine;
  try {
    assert.deepEqual(hitTimeline(sparseChart, tempo), [{ time: 1, sound: "tap" }]);
    assert.deepEqual(hitTimeline(sparseChart, tempo, [0, 0], 0), []);
    assert.deepEqual(hitTimeline(sparseChart, tempo, [0, 0], 1), [{ time: 1, sound: "tap" }]);
  } finally {
    delete Array.prototype[0];
  }

  for (const invalidIndex of [-1, 0.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2, 99, "1"]) {
    assert.deepEqual(hitTimeline(sparseChart, tempo, [0, 0], invalidIndex), []);
  }

  const expandoIndex = 2 ** 32;
  const expandoLine = createLine("Expando");
  expandoLine.notes = [createNote(3, 6, 0)];
  sparse[expandoIndex] = expandoLine;
  assert.equal(Object.hasOwn(sparse, expandoIndex), true);
  assert.deepEqual(hitTimeline(sparseChart, tempo), [{ time: 1, sound: "tap" }]);
  assert.deepEqual(hitTimeline(sparseChart, tempo, [0, 0], expandoIndex), []);

  const nonArrayChart = {
    META: { offset: 0 },
    BPMList: [{ bpm: 120, startTime: [0, 0, 1] }],
    judgeLineList: { 0: ownLine, length: 1 },
  };
  assert.deepEqual(hitTimeline(nonArrayChart, tempo), []);
  assert.deepEqual(hitTimeline(nonArrayChart, tempo, [0, 0], 0), []);
});
