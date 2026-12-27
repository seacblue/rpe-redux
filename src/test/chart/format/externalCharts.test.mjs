/**
 * Exchange-format contracts: Phigros official JSON and PhiEdit PEC convert into
 * the RPE chart shape, and the exporters keep the basic notes and line events.
 */
/* eslint-disable max-lines -- format coverage and BPM-factor regression cases share one fixture file. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createLine, createNote } from "../../../core/global/chart/chart.ts";
import { parseExternalChartText } from "../../../core/global/chart/formats/external.ts";
import { serializeOfficialChart } from "../../../core/global/chart/formats/official.ts";
import { SceneRuntime } from "../../../core/global/chart/runtime/scene.ts";
import { serializePecChart } from "../../../core/global/chart/formats/pec.ts";
import { beatValue } from "../../../core/global/chart/timing/beat.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { hitTimeline } from "../../../core/media/hitTimeline.ts";

const OFFICIAL = {
  formatVersion: 3,
  offset: 0.5,
  judgeLineList: [
    {
      bpm: 120,
      notesAbove: [
        { type: 1, time: 0, holdTime: 0, positionX: 0, speed: 1, floorPosition: 0 },
        { type: 3, time: 32, holdTime: 16, positionX: 9, speed: 1, floorPosition: 2.4 },
        { type: 2, time: 64, holdTime: 0, positionX: -9, speed: 2, floorPosition: 4.8 },
        { type: 4, time: 96, holdTime: 0, positionX: 0, speed: 1, floorPosition: 7.2 },
      ],
      notesBelow: [{ type: 1, time: 128, holdTime: 0, positionX: 0, speed: 1, floorPosition: 9.6 }],
      speedEvents: [{ startTime: 0, endTime: 1000, value: 2.4 }],
      judgeLineMoveEvents: [
        { startTime: 0, endTime: 32, start: 0.5, start2: 0.5, end: 0.75, end2: 0.5 },
      ],
      judgeLineRotateEvents: [{ startTime: 0, endTime: 32, start: 0, end: 90 }],
      judgeLineDisappearEvents: [{ startTime: 0, endTime: 32, start: 1, end: 0.5 }],
    },
  ],
};

const PEC = `175
bp 0.000 120.000
cp 0 0 1024 700
cm 0 0 1 512 700 1
cd 0 0 90
ca 0 0 255
cv 0 0 17.111
n1 0 1 0 1 0
# 2.500
& 0.80
n2 0 2 3 0 1 0
# 1.000
& 1.00
n3 0 4 0 1 0
n4 0 5 0 2 1
`;

test("official JSON imports notes, coordinates, time and opacity", () => {
  const parsed = parseExternalChartText(JSON.stringify(OFFICIAL), {
    name: "Official Test",
  });
  assert.equal(parsed?.format, "official");
  const chart = parsed.chart;
  assert.equal(chart.META.name, "Official Test");
  assert.equal(chart.META.offset, 500);
  assert.equal(chart.BPMList[0].bpm, 120);
  const line = chart.judgeLineList[0];
  assert.equal(line.eventLayers[0].moveXEvents[0].start, 0);
  assert.equal(line.eventLayers[0].moveXEvents[0].end, 337.5);
  assert.equal(line.eventLayers[0].moveYEvents[0].start, 0);
  assert.equal(line.eventLayers[0].rotateEvents[0].end, -90);
  assert.equal(line.eventLayers[0].alphaEvents[0].end, 127.5);
  assert.ok(Math.abs(line.eventLayers[0].speedEvents[0].start - 10.8) < 1e-9);
  assert.deepEqual(
    line.notes.map((note) => note.type),
    [1, 2, 4, 3, 1],
  );
  assert.equal(line.notes[1].positionX, 675);
  assert.equal(beatValue(line.notes[1].startTime), 1);
  assert.equal(beatValue(line.notes[1].endTime), 1.5);
  assert.equal(line.notes[2].positionX, -675);
  assert.equal(line.notes[4].above, 2);
});

test("official line BPM is preserved as a relative factor that scales its note timeline", () => {
  const parsed = parseExternalChartText(
    JSON.stringify({
      formatVersion: 3,
      offset: 0,
      judgeLineList: [
        {
          bpm: 120,
          notesAbove: [],
          notesBelow: [],
          speedEvents: [],
          judgeLineMoveEvents: [],
          judgeLineRotateEvents: [],
          judgeLineDisappearEvents: [],
        },
        {
          bpm: 240,
          notesAbove: [{ type: 1, time: 32, holdTime: 0, positionX: 0, speed: 1 }],
          notesBelow: [],
          speedEvents: [],
          judgeLineMoveEvents: [],
          judgeLineRotateEvents: [],
          judgeLineDisappearEvents: [],
        },
      ],
    }),
  ).chart;

  const line = parsed.judgeLineList[1];
  assert.equal(line.bpmfactor, 0.5);
  assert.equal(beatValue(line.notes[0].startTime), 1);

  const scene = new SceneRuntime();
  scene.compile(parsed, new TempoMap(parsed.BPMList));
  assert.equal(scene.lines[1].notes[0].start, 0.25);
  assert.equal(hitTimeline(parsed, new TempoMap(parsed.BPMList))[0].time, 0.25);
  assert.equal(JSON.parse(serializeOfficialChart(parsed).text).judgeLineList[1].bpm, 240);

  const slowerLineChart = structuredClone(parsed);
  slowerLineChart.judgeLineList[1].bpmfactor = 2;
  const slowerScene = new SceneRuntime();
  slowerScene.compile(slowerLineChart, new TempoMap(slowerLineChart.BPMList));
  assert.equal(slowerScene.lines[1].notes[0].start, 1);
});

test("official formatVersion 1 decodes packed X/Y positions", () => {
  const start = Math.round(0.5 * 880) * 1000 + 0.5 * 520;
  const end = Math.round(0.75 * 880) * 1000 + 0.5 * 520;
  const parsed = parseExternalChartText(
    JSON.stringify({
      formatVersion: 1,
      offset: 0,
      judgeLineList: [
        {
          bpm: 120,
          notesAbove: [],
          notesBelow: [],
          speedEvents: [],
          judgeLineMoveEvents: [{ startTime: 0, endTime: 32, start, end }],
          judgeLineRotateEvents: [],
          judgeLineDisappearEvents: [],
        },
      ],
    }),
  ).chart;
  const move = parsed.judgeLineList[0].eventLayers[0].moveXEvents[0];
  assert.equal(move.start, 0);
  assert.equal(move.end, 337.5);
  assert.equal(parsed.judgeLineList[0].eventLayers[0].moveYEvents[0].start, 0);
});

test("official export keeps basic note and line data through a round trip", () => {
  const imported = parseExternalChartText(JSON.stringify(OFFICIAL)).chart;
  const exported = serializeOfficialChart(imported);
  const official = JSON.parse(exported.text);
  assert.equal(official.formatVersion, 3);
  assert.equal(official.offset, 0.5);
  assert.equal(official.judgeLineList.length, 1);
  assert.deepEqual(
    official.judgeLineList[0].notesAbove.map((note) => note.type),
    [1, 3, 2, 4],
  );
  assert.equal(official.judgeLineList[0].notesBelow[0].type, 1);
  assert.equal(official.judgeLineList[0].notesAbove[1].positionX, 9);
  assert.ok(official.judgeLineList[0].speedEvents.length > 0);
  assert.ok(official.judgeLineList[0].judgeLineMoveEvents.length > 0);
});

test("PEC imports line commands, note types and note continuations", () => {
  const parsed = parseExternalChartText(PEC, { name: "PEC Test" });
  assert.equal(parsed?.format, "pec");
  const chart = parsed.chart;
  assert.equal(chart.META.name, "PEC Test");
  assert.equal(chart.META.offset, 0);
  assert.equal(chart.BPMList[0].bpm, 120);
  const line = chart.judgeLineList[0];
  assert.equal(line.eventLayers[0].moveXEvents[0].start, 0);
  assert.equal(line.eventLayers[0].moveXEvents[0].end, -337.5);
  assert.equal(line.eventLayers[0].rotateEvents[0].start, 90);
  assert.equal(line.eventLayers[0].rotateEvents[0].end, 90);
  assert.equal(line.eventLayers[0].alphaEvents[0].start, 255);
  assert.ok(Math.abs(line.eventLayers[0].speedEvents[0].start - 10) < 0.001);
  assert.deepEqual(
    line.notes.map((note) => note.type),
    [1, 2, 3, 4],
  );
  assert.equal(line.notes[0].speed, 2.5);
  assert.equal(line.notes[0].size, 0.8);
  assert.equal(beatValue(line.notes[1].startTime), 2);
  assert.equal(beatValue(line.notes[1].endTime), 3);
  assert.equal(line.notes[3].above, 2);
  assert.equal(line.notes[3].isFake, 1);
});

test("PEC imports legacy alpha fades without an easing token", () => {
  const parsed = parseExternalChartText(`175
bp 0 120
ca 0 0 0
cf 0 0 2 127
ca 0 4 255
`);
  const events = parsed?.chart.judgeLineList[0].eventLayers[0].alphaEvents;
  assert.equal(parsed?.format, "pec");
  assert.equal(events?.[0]?.start, 0);
  assert.equal(events?.[0]?.end, 127);
  assert.equal(events?.[0]?.easingType, 1);
  assert.equal(beatValue(events?.[0]?.endTime), 2);
});

test("PEC export writes the basic command set and survives a re-import", () => {
  const imported = parseExternalChartText(PEC).chart;
  const exported = serializePecChart(imported);
  assert.match(exported.text, /^175/m);
  assert.match(exported.text, /^bp /m);
  assert.match(exported.text, /^cp 0 /m);
  assert.match(exported.text, /^cm 0 /m);
  assert.match(exported.text, /^cd 0 /m);
  assert.match(exported.text, /^ca 0 /m);
  assert.match(exported.text, /^n1 0 /m);
  assert.match(exported.text, /^n2 0 /m);
  assert.match(exported.text, /^n3 0 /m);
  assert.match(exported.text, /^n4 0 /m);
  const roundTrip = parseExternalChartText(exported.text);
  assert.equal(roundTrip?.format, "pec");
  assert.equal(roundTrip.chart.judgeLineList[0].notes.length, 4);
});

test("PEC command text stored under a JSON filename is detected by content", () => {
  const parsed = parseExternalChartText(PEC);
  assert.equal(parsed?.format, "pec");
});

test("RPE JSON is left to the native document path", () => {
  const rpe = JSON.stringify({
    META: { RPEVersion: 170 },
    BPMList: [{ bpm: 120, startTime: [0, 0, 1] }],
    judgeLineList: [],
  });
  assert.equal(parseExternalChartText(rpe), null);
});

/** Build a single-line 120 BPM RPE chart with short [0 -> 2] base events and supplied notes. */
function shortEventChart(notes) {
  const chart = createChart();
  chart.BPMList = [{ bpm: 120, startTime: [0, 0, 1] }];
  chart.META.offset = 0;
  const line = createLine("Export");
  line.eventLayers[0] = {
    moveXEvents: [{ startTime: [0, 0, 1], endTime: [2, 0, 1], start: 0, end: 100, easingType: 1 }],
    moveYEvents: [{ startTime: [0, 0, 1], endTime: [2, 0, 1], start: 0, end: 0, easingType: 1 }],
    rotateEvents: [{ startTime: [0, 0, 1], endTime: [2, 0, 1], start: 0, end: 0, easingType: 1 }],
    alphaEvents: [
      { startTime: [0, 0, 1], endTime: [2, 0, 1], start: 255, end: 255, easingType: 1 },
    ],
    speedEvents: [{ startTime: [0, 0, 1], endTime: [2, 0, 1], start: 10, end: 10, easingType: 1 }],
  };
  line.notes = notes;
  chart.judgeLineList = [line];
  return chart;
}

test("official export anchors non-Hold notes at startTime without reading or mutating endTime", () => {
  const invertedTap = { ...createNote(1, 8, 0), endTime: [1, 0, 1] };
  const staleDrag = { ...createNote(4, 2, 0), endTime: [40, 0, 1] };
  const missingEndFlick = { ...createNote(3, 4, 0), endTime: undefined };
  const malformedEndFlick = { ...createNote(3, 5, 0), endTime: [0, 0, 0] };
  const throwingTap = { ...createNote(1, 6, 0) };
  Object.defineProperty(throwingTap, "endTime", {
    enumerable: true,
    get() {
      throw new Error("official export must not read non-Hold endTime");
    },
  });
  const invertedRef = invertedTap.endTime;
  const staleRef = staleDrag.endTime;

  const exported = serializeOfficialChart(
    shortEventChart([invertedTap, staleDrag, missingEndFlick, malformedEndFlick, throwingTap]),
  );
  const official = JSON.parse(exported.text);
  const line = official.judgeLineList[0];

  assert.deepEqual(
    line.notesAbove.map((note) => ({ type: note.type, time: note.time, holdTime: note.holdTime })),
    [
      { type: 1, time: 256, holdTime: 0 },
      { type: 2, time: 64, holdTime: 0 },
      { type: 4, time: 128, holdTime: 0 },
      { type: 4, time: 160, holdTime: 0 },
      { type: 1, time: 192, holdTime: 0 },
    ],
  );
  const maxEventEnd = Math.max(...line.judgeLineMoveEvents.map((event) => event.endTime));
  assert.equal(
    maxEventEnd,
    256,
    "events should cover trailing beat 8 without inflating to beat 40",
  );

  assert.equal(invertedTap.endTime, invertedRef);
  assert.deepEqual(invertedTap.endTime, [1, 0, 1]);
  assert.equal(staleDrag.endTime, staleRef);
  assert.deepEqual(staleDrag.endTime, [40, 0, 1]);
  assert.equal(missingEndFlick.endTime, undefined);
  assert.deepEqual(malformedEndFlick.endTime, [0, 0, 0]);
});

test("official export preserves Hold durations for numeric, stringified, zero-length, and reversed Holds", () => {
  const normalHold = { ...createNote(2, 2, 0), endTime: [5, 0, 1] };
  const stringHold = { ...createNote(2, 1, 0), type: "2", endTime: [3, 0, 1] };
  const zeroHold = { ...createNote(2, 4, 0), endTime: [4, 0, 1] };
  const reversedHold = { ...createNote(2, 8, 0), endTime: [2, 0, 1] };

  const exported = serializeOfficialChart(
    shortEventChart([normalHold, stringHold, zeroHold, reversedHold]),
  );
  const official = JSON.parse(exported.text);
  const line = official.judgeLineList[0];

  assert.deepEqual(
    line.notesAbove.map((note) => ({ type: note.type, time: note.time, holdTime: note.holdTime })),
    [
      { type: 3, time: 64, holdTime: 96 },
      { type: 3, time: 32, holdTime: 64 },
      { type: 3, time: 128, holdTime: 0 },
      { type: 3, time: 256, holdTime: 0 },
    ],
  );
  const maxEventEnd = Math.max(...line.judgeLineMoveEvents.map((event) => event.endTime));
  assert.equal(maxEventEnd, 256);
  assert.deepEqual(reversedHold.endTime, [2, 0, 1]);
});

test("official export skips only canonical noteIsFake notes", () => {
  const skippedValues = [1, "1", true];
  const keptValues = [0, "0", "false", "true", false, 2, undefined, null];
  const mixedNotes = [];
  let beat = 1;
  for (const isFake of skippedValues) {
    mixedNotes.push({ ...createNote(1, beat, 0), isFake });
    beat += 1;
  }
  const keptTimes = [];
  for (const isFake of keptValues) {
    mixedNotes.push({ ...createNote(1, beat, 0), isFake });
    keptTimes.push(beat * 32);
    beat += 1;
  }

  const mixed = serializeOfficialChart(shortEventChart(mixedNotes));
  const mixedOfficial = JSON.parse(mixed.text);
  assert.deepEqual(
    mixedOfficial.judgeLineList[0].notesAbove.map((note) => note.time),
    keptTimes,
  );
  assert.ok(
    mixed.warnings.some((warning) => warning.includes("Fake notes were skipped")),
    "canonical fake notes should emit the skip warning",
  );

  const nonFakeOnly = serializeOfficialChart(
    shortEventChart([
      { ...createNote(1, 1, 0), isFake: "0" },
      { ...createNote(1, 2, 0), isFake: "false" },
      { ...createNote(1, 3, 0), isFake: 2 },
    ]),
  );
  assert.equal(JSON.parse(nonFakeOnly.text).judgeLineList[0].notesAbove.length, 3);
  assert.ok(
    !nonFakeOnly.warnings.some((warning) => warning.includes("Fake notes were skipped")),
    "non-canonical isFake values must not trigger the fake-note skip warning",
  );
});

test("PEC export encodes fake flag via canonical noteIsFake", () => {
  const cases = [
    [1, "1"],
    ["1", "1"],
    [true, "1"],
    [0, "0"],
    ["0", "0"],
    ["false", "0"],
    ["true", "0"],
    [false, "0"],
    [2, "0"],
    [undefined, "0"],
    [null, "0"],
  ];
  const notes = cases.map(([isFake], index) => ({ ...createNote(1, index + 1, 0), isFake }));
  const exported = serializePecChart(shortEventChart(notes));
  const noteLines = exported.text.split("\n").filter((line) => line.startsWith("n1 "));

  assert.equal(noteLines.length, cases.length);
  assert.deepEqual(
    noteLines.map((line) => line.trim().split(/\s+/).at(-1)),
    cases.map(([, flag]) => flag),
  );
});

test("PEC export anchors non-Hold notes without reading endTime and handles stringified Holds", () => {
  const invertedTap = { ...createNote(1, 8, 0), endTime: [1, 0, 1] };
  const staleDrag = { ...createNote(4, 2, 0), endTime: [40, 0, 1] };
  const missingEndFlick = { ...createNote(3, 4, 0), endTime: undefined };
  const throwingFlick = { ...createNote(3, 5, 0) };
  Object.defineProperty(throwingFlick, "endTime", {
    enumerable: true,
    get() {
      throw new Error("PEC export must not read non-Hold endTime");
    },
  });
  const stringHold = { ...createNote(2, 1, 0), type: "2", endTime: [3, 0, 1] };

  const exported = serializePecChart(
    shortEventChart([invertedTap, staleDrag, missingEndFlick, throwingFlick, stringHold]),
  );
  const lines = exported.text.split("\n");
  const noteLines = lines.filter((line) => /^n[1-4]\s/.test(line));

  assert.deepEqual(
    noteLines.map((line) => line.trim().split(/\s+/)),
    [
      ["n1", "0", "8", "0", "1", "0"],
      ["n4", "0", "2", "0", "1", "0"],
      ["n3", "0", "4", "0", "1", "0"],
      ["n3", "0", "5", "0", "1", "0"],
      ["n2", "0", "1", "3", "0", "1", "0"],
    ],
  );
  const moveEndBeats = lines
    .filter((line) => line.startsWith("cm 0 "))
    .map((line) => Number(line.trim().split(/\s+/)[3]));
  assert.equal(Math.max(...moveEndBeats), 9, "PEC maxBeat should be 8 + 1, not 2 + 1 or 40 + 1");
  assert.deepEqual(invertedTap.endTime, [1, 0, 1]);
  assert.deepEqual(staleDrag.endTime, [40, 0, 1]);
  assert.equal(missingEndFlick.endTime, undefined);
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
      disappearTime: [2, 0, 1],
      activeIntervals: [{ startTime: [0, 0, 1], endTime: [2, 0, 1] }],
    },
  };
}

test("official and PEC exports skip sparse, null, undefined, and malformed-startTime note entries", () => {
  const sparse = new Array(5);
  sparse[0] = null;
  sparse[1] = undefined;
  sparse[2] = { ...createNote(1, 2, 0), startTime: [0, 0, 0] };
  sparse[4] = createNote(1, 2, 0);
  const chart = shortEventChart(sparse);

  const official = JSON.parse(serializeOfficialChart(chart).text);
  assert.deepEqual(
    official.judgeLineList[0].notesAbove.map((note) => ({
      type: note.type,
      time: note.time,
      holdTime: note.holdTime,
    })),
    [{ type: 1, time: 64, holdTime: 0 }],
  );

  const pec = serializePecChart(chart);
  const noteLines = pec.text
    .split("\n")
    .filter((line) => /^n[1-4]\s/.test(line))
    .map((line) => line.trim().split(/\s+/));
  assert.deepEqual(noteLines, [["n1", "0", "2", "0", "1", "0"]]);
});

test("official and PEC exports ignore residual notes on valid v2 noise lines when computing duration", () => {
  const chart = shortEventChart([createNote(1, 2, 0)]);

  const noiseV2 = createLine("Noise V2");
  noiseV2.eventLayers[0] = structuredClone(chart.judgeLineList[0].eventLayers[0]);
  noiseV2._reduxNoiseLine = validNoisePayload();
  noiseV2.notes = [createNote(1, 100, 0)];
  chart.judgeLineList.push(noiseV2);

  const officialResult = serializeOfficialChart(chart);
  const official = JSON.parse(officialResult.text);
  assert.equal(official.judgeLineList.length, 1);
  assert.equal(
    Math.max(...official.judgeLineList[0].judgeLineMoveEvents.map((event) => event.endTime)),
    64,
    "v2 noise-line residual note at beat 100 must not inflate official export duration beyond beat 2",
  );

  const pecResult = serializePecChart(chart);
  const pecMoveEnds = pecResult.text
    .split("\n")
    .filter((line) => line.startsWith("cm 0 "))
    .map((line) => Number(line.trim().split(/\s+/)[3]));
  assert.equal(
    Math.max(...pecMoveEnds),
    3,
    "v2 noise-line residual note at beat 100 must not inflate PEC export maxBeat beyond 2 + 1",
  );

  // Legacy v1 and malformed v2 noise lines remain standard exported lines.
  const legacyChart = shortEventChart([createNote(1, 2, 0)]);
  const legacyV1 = createLine("Legacy V1");
  legacyV1.eventLayers[0] = structuredClone(legacyChart.judgeLineList[0].eventLayers[0]);
  legacyV1._reduxNoiseLine = { version: 1 };
  legacyV1.notes = [createNote(1, 6, 0)];
  const badV2 = createLine("Malformed V2");
  badV2.eventLayers[0] = structuredClone(legacyChart.judgeLineList[0].eventLayers[0]);
  badV2._reduxNoiseLine = {
    ...validNoisePayload(),
    area: { ...validNoisePayload().area, bottomLeft: { x: -1, y: -1 } },
  };
  badV2.notes = [createNote(1, 8, 0)];
  legacyChart.judgeLineList.push(legacyV1, badV2);

  const legacyOfficial = JSON.parse(serializeOfficialChart(legacyChart).text);
  assert.equal(legacyOfficial.judgeLineList.length, 3);
  assert.equal(
    Math.max(...legacyOfficial.judgeLineList[0].judgeLineMoveEvents.map((event) => event.endTime)),
    256,
  );
  const legacyPecMoveEnds = serializePecChart(legacyChart)
    .text.split("\n")
    .filter((line) => line.startsWith("cm 0 "))
    .map((line) => Number(line.trim().split(/\s+/)[3]));
  assert.equal(Math.max(...legacyPecMoveEnds), 9);
});

test("official and PEC exports coerce padded note types consistently and reject prototype keys", () => {
  const paddedTap = { ...createNote(1, 1, 0), type: " 1 " };
  const paddedHold = { ...createNote(2, 2, 0), type: " 2 ", endTime: [4, 0, 1] };
  const unknownTypes = [
    { ...createNote(1, 50, 0), type: "toString", endTime: [80, 0, 1] },
    { ...createNote(1, 51, 0), type: "__proto__", endTime: [81, 0, 1] },
    { ...createNote(1, 52, 0), type: "constructor", endTime: [82, 0, 1] },
    { ...createNote(1, 53, 0), type: true, endTime: [83, 0, 1] },
    { ...createNote(1, 54, 0), type: [2], endTime: [84, 0, 1] },
    { ...createNote(1, 55, 0), type: 99, endTime: [85, 0, 1] },
    { ...createNote(1, 56, 0), type: "", endTime: [86, 0, 1] },
  ];
  const chart = shortEventChart([paddedTap, paddedHold, ...unknownTypes]);

  const officialExport = serializeOfficialChart(chart);
  const official = JSON.parse(officialExport.text);
  const officialLine = official.judgeLineList[0];
  assert.deepEqual(
    officialLine.notesAbove.map((note) => ({
      type: note.type,
      time: note.time,
      holdTime: note.holdTime,
    })),
    [
      { type: 1, time: 32, holdTime: 0 },
      { type: 3, time: 64, holdTime: 64 },
    ],
  );
  assert.equal(
    Math.max(...officialLine.judgeLineMoveEvents.map((event) => event.endTime)),
    128,
    "unknown and prototype-key notes must not inflate official export duration",
  );
  assert.ok(officialExport.warnings.includes("A note with an unknown type was skipped."));

  const pecExport = serializePecChart(chart);
  assert.ok(!pecExport.text.includes("function toString"));
  assert.ok(!pecExport.text.includes("native code"));
  const pecLines = pecExport.text.split("\n");
  const pecNotes = pecLines
    .filter((line) => /^n[1-4]\s/.test(line))
    .map((line) => line.trim().split(/\s+/));
  assert.deepEqual(pecNotes, [
    ["n1", "0", "1", "0", "1", "0"],
    ["n2", "0", "2", "4", "0", "1", "0"],
  ]);
  const pecMoveEnds = pecLines
    .filter((line) => line.startsWith("cm 0 "))
    .map((line) => Number(line.trim().split(/\s+/)[3]));
  assert.equal(
    Math.max(...pecMoveEnds),
    5,
    "unknown and prototype-key notes must not inflate PEC export maxBeat beyond 4 + 1",
  );
  assert.ok(pecExport.warnings.includes("A note with an unknown type was skipped."));
});

test("official and PEC exports clamp malformed, missing, or sparse Hold endTime without throwing", () => {
  const sparseEnd = new Array(3);
  sparseEnd[0] = 5;
  sparseEnd[2] = 1;
  const missingEndHold = { ...createNote(2, 2, 0), endTime: undefined };
  const invalidEndHold = { ...createNote(2, 3, 0), endTime: [0, 0, 0] };
  const sparseEndHold = { ...createNote(2, 4, 0), endTime: sparseEnd };
  const chart = shortEventChart([missingEndHold, invalidEndHold, sparseEndHold]);

  const official = JSON.parse(serializeOfficialChart(chart).text);
  assert.deepEqual(
    official.judgeLineList[0].notesAbove.map((note) => ({
      type: note.type,
      time: note.time,
      holdTime: note.holdTime,
    })),
    [
      { type: 3, time: 64, holdTime: 0 },
      { type: 3, time: 96, holdTime: 0 },
      { type: 3, time: 128, holdTime: 0 },
    ],
  );

  const pecNotes = serializePecChart(chart)
    .text.split("\n")
    .filter((line) => /^n[1-4]\s/.test(line))
    .map((line) => line.trim().split(/\s+/));
  assert.deepEqual(pecNotes, [
    ["n2", "0", "2", "2", "0", "1", "0"],
    ["n2", "0", "3", "3", "0", "1", "0"],
    ["n2", "0", "4", "4", "0", "1", "0"],
  ]);
  assert.equal(missingEndHold.endTime, undefined);
  assert.deepEqual(invalidEndHold.endTime, [0, 0, 0]);
});

test("official and PEC exports handle sparse, null, parented-across-hole, and non-array judgeLineList", () => {
  const baseLine = shortEventChart([createNote(1, 2, 0)]).judgeLineList[0];

  // null + sparse hole + valid line
  const nullAndHole = new Array(3);
  nullAndHole[0] = null;
  nullAndHole[2] = structuredClone(baseLine);
  const nullHoleChart = shortEventChart([]);
  nullHoleChart.judgeLineList = nullAndHole;

  const officialNullHole = JSON.parse(serializeOfficialChart(nullHoleChart).text);
  assert.equal(officialNullHole.judgeLineList.length, 1);
  assert.deepEqual(
    officialNullHole.judgeLineList[0].notesAbove.map((note) => note.time),
    [64],
  );
  const pecNullHoleNotes = serializePecChart(nullHoleChart)
    .text.split("\n")
    .filter((line) => /^n[1-4]\s/.test(line))
    .map((line) => line.trim().split(/\s+/));
  assert.deepEqual(pecNullHoleNotes, [["n1", "0", "2", "0", "1", "0"]]);
  assert.equal(nullAndHole[0], null);
  assert.equal(Object.hasOwn(nullAndHole, 1), false);

  // hole-only sparse array (no null slots)
  const holeOnly = new Array(3);
  holeOnly[2] = structuredClone(baseLine);
  const holeOnlyChart = shortEventChart([]);
  holeOnlyChart.judgeLineList = holeOnly;
  assert.equal(JSON.parse(serializeOfficialChart(holeOnlyChart).text).judgeLineList.length, 1);
  assert.deepEqual(
    serializePecChart(holeOnlyChart)
      .text.split("\n")
      .filter((line) => /^n[1-4]\s/.test(line))
      .map((line) => line.trim().split(/\s+/)),
    [["n1", "0", "2", "0", "1", "0"]],
  );

  // sparse array with father reference across a missing slot
  const parent = structuredClone(baseLine);
  parent.eventLayers[0].moveXEvents = [
    { startTime: [0, 0, 1], endTime: [2, 0, 1], start: 337.5, end: 337.5, easingType: 1 },
  ];
  parent.notes = [];
  const child = structuredClone(baseLine);
  child.father = 0;
  child.eventLayers[0].moveXEvents = [
    { startTime: [0, 0, 1], endTime: [2, 0, 1], start: 0, end: 0, easingType: 1 },
  ];
  const parentedSparse = new Array(3);
  parentedSparse[0] = parent;
  parentedSparse[2] = child;
  const parentedChart = shortEventChart([]);
  parentedChart.judgeLineList = parentedSparse;

  const parentedOfficial = serializeOfficialChart(parentedChart);
  const parentedOfficialJson = JSON.parse(parentedOfficial.text);
  assert.equal(parentedOfficialJson.judgeLineList.length, 2);
  assert.ok(
    parentedOfficial.warnings.includes("Parented lines were flattened into world-space events."),
  );
  assert.equal(parentedOfficialJson.judgeLineList[1].judgeLineMoveEvents[0].start, 0.75);
  assert.equal(parentedOfficialJson.judgeLineList[1].notesAbove[0].time, 64);

  const parentedPec = serializePecChart(parentedChart);
  const childPecCp = parentedPec.text.split("\n").find((line) => line.startsWith("cp 1 "));
  assert.ok(childPecCp, "child line should emit PEC position commands");
  assert.equal(Number(childPecCp.trim().split(/\s+/)[3]), 1536);
  assert.equal(Object.hasOwn(parentedSparse, 1), false);

  // non-array judgeLineList
  const nonArrayChart = shortEventChart([]);
  nonArrayChart.judgeLineList = {};
  assert.deepEqual(JSON.parse(serializeOfficialChart(nonArrayChart).text).judgeLineList, []);
  const nonArrayPecLines = serializePecChart(nonArrayChart)
    .text.split("\n")
    .filter((line) => /^(?:c[pmdrafv]|n[1-4])\s/.test(line));
  assert.deepEqual(nonArrayPecLines, []);
});

test("official and PEC exports ignore Array.prototype pollution in sparse judgeLineList", () => {
  const ownLine = shortEventChart([createNote(1, 2, 0)]).judgeLineList[0];
  const protoLine = shortEventChart([createNote(1, 50, 0)]).judgeLineList[0];
  const sparse = new Array(2);
  sparse[0] = ownLine;
  const chart = shortEventChart([]);
  chart.judgeLineList = sparse;

  Array.prototype[1] = protoLine;
  try {
    const official = JSON.parse(serializeOfficialChart(chart).text);
    assert.equal(official.judgeLineList.length, 1);
    assert.deepEqual(
      official.judgeLineList[0].notesAbove.map((note) => note.time),
      [64],
    );
    assert.equal(
      Math.max(...official.judgeLineList[0].judgeLineMoveEvents.map((event) => event.endTime)),
      64,
    );

    const pecLines = serializePecChart(chart).text.split("\n");
    const pecNotes = pecLines
      .filter((line) => /^n[1-4]\s/.test(line))
      .map((line) => line.trim().split(/\s+/));
    assert.deepEqual(pecNotes, [["n1", "0", "2", "0", "1", "0"]]);
    assert.ok(!pecLines.some((line) => /^(?:c[pmdrafv]|n[1-4])\s+1\b/.test(line)));
  } finally {
    delete Array.prototype[1];
  }
});

test("official and PEC exports coerce non-finite note.positionX to 0", () => {
  const chart = shortEventChart([
    { ...createNote(1, 1, 0), positionX: Number.NaN },
    { ...createNote(1, 2, 0), positionX: Number.POSITIVE_INFINITY },
    { ...createNote(1, 3, 0), positionX: Number.NEGATIVE_INFINITY },
    { ...createNote(1, 4, 0), positionX: "bad" },
    { ...createNote(1, 5, 0), positionX: 675 },
  ]);

  const officialResult = serializeOfficialChart(chart);
  assert.ok(!officialResult.text.includes('"positionX":null'));
  const officialNotes = JSON.parse(officialResult.text).judgeLineList[0].notesAbove;
  assert.deepEqual(
    officialNotes.map((note) => note.positionX),
    [0, 0, 0, 0, 9],
  );

  const pecResult = serializePecChart(chart);
  assert.ok(!/\b(?:NaN|Infinity)\b/.test(pecResult.text));
  const pecX = pecResult.text
    .split("\n")
    .filter((line) => /^n1\s/.test(line))
    .map((line) => line.trim().split(/\s+/)[3]);
  assert.deepEqual(pecX, ["0", "0", "0", "0", "1024"]);
});

test("official and PEC exports handle non-array line.notes without throwing or mutating", () => {
  for (const badNotes of [{}, "abc", 42]) {
    const chart = shortEventChart([]);
    chart.judgeLineList[0].notes = badNotes;
    Object.freeze(chart.judgeLineList[0]);
    Object.freeze(chart.judgeLineList);
    Object.freeze(chart);

    const official = JSON.parse(serializeOfficialChart(chart).text);
    assert.equal(official.judgeLineList.length, 1);
    assert.deepEqual(official.judgeLineList[0].notesAbove, []);
    assert.deepEqual(official.judgeLineList[0].notesBelow, []);

    const pecLines = serializePecChart(chart).text.split("\n");
    assert.ok(pecLines.some((line) => /^cp 0\b/.test(line)));
    assert.deepEqual(
      pecLines.filter((line) => /^n[1-4]\s/.test(line)),
      [],
    );
    assert.equal(chart.judgeLineList[0].notes, badNotes);
  }
});

test("official and PEC exports preserve prototypes, non-enumerable props, and lazy getters with non-array notes", () => {
  const baseParent = shortEventChart([]).judgeLineList[0];
  baseParent.eventLayers[0].moveXEvents = [
    { startTime: [0, 0, 1], endTime: [2, 0, 1], start: 337.5, end: 337.5, easingType: 1 },
  ];
  const child = shortEventChart([createNote(1, 1, 0)]).judgeLineList[0];
  child.father = 0;
  child.eventLayers[0].moveXEvents = [
    { startTime: [0, 0, 1], endTime: [2, 0, 1], start: 0, end: 0, easingType: 1 },
  ];
  const chartOf = (lines) => Object.assign(shortEventChart([]), { judgeLineList: lines });
  const trapDesc = {
    enumerable: true,
    get() {
      throw new Error("unrelated getter invoked");
    },
  };
  const sameExports = (actual, expected) => {
    assert.equal(serializeOfficialChart(actual).text, serializeOfficialChart(expected).text);
    assert.equal(serializePecChart(actual).text, serializePecChart(expected).text);
  };

  const protoOk = Object.assign(Object.create(baseParent), { notes: [] });
  const protoBad = Object.assign(Object.create(baseParent), { notes: {} });
  class VirtualLine {
    constructor(notes) {
      this.notes = notes;
    }
    get eventLayers() {
      return baseParent.eventLayers;
    }
  }
  sameExports(chartOf([protoBad]), chartOf([protoOk]));
  sameExports(chartOf([protoBad, child]), chartOf([protoOk, child]));
  sameExports(chartOf([new VirtualLine({})]), chartOf([new VirtualLine([])]));

  const makeHiddenLine = (notesValue) =>
    Object.defineProperties(
      { Name: "Hidden", bpmfactor: 1, father: -1, zOrder: 0, notes: notesValue },
      { eventLayers: { value: baseParent.eventLayers, enumerable: false }, _trap: trapDesc },
    );
  const badNotes = {};
  const badLine = makeHiddenLine(badNotes);
  const badChart = Object.defineProperty(Object.create(shortEventChart([])), "_trap", trapDesc);
  badChart.judgeLineList = [badLine];
  sameExports(badChart, chartOf([makeHiddenLine([])]));
  assert.equal(badLine.notes, badNotes);
});
