/** Canonical note predicates, frozen scoring counts, and cycle-free noise-line settings. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  countScoringNotes,
  createLine,
  createNote,
  isPlayableNoteRange,
  noteScoringWeight,
} from "../../../core/global/chart/chart.ts";
import { noteIsFake } from "../../../core/global/chart/optionalFeatures.ts";
import {
  NOISE_LINE_FIELD,
  cloneNoiseInterval,
  isNoiseLine,
  noiseLineBounds,
  noiseLineSettings,
  validNoiseLineSettings,
} from "../../../core/global/chart/noise/noiseLineSettings.ts";
import {
  NOISE_LINE_FIELD as BARREL_NOISE_LINE_FIELD,
  isNoiseLine as barrelIsNoiseLine,
  noiseLineSettings as barrelNoiseLineSettings,
  setNoiseLineMode,
  validNoiseLineSettings as barrelValidNoiseLineSettings,
} from "../../../core/global/chart/noise/noiseLine.ts";
import { SceneRuntime } from "../../../core/global/chart/runtime/scene.ts";

/** Build a valid version-2 `_reduxNoiseLine` payload with optional overrides. */
function validNoisePayload(overrides = {}) {
  const { area: areaOverrides, ...rest } = overrides;
  return {
    version: 2,
    invert: false,
    area: {
      bottomLeft: { x: -0.5, y: -0.5 },
      topRight: { x: 0.5, y: 0.5 },
      appearTime: [0, 0, 1],
      disappearTime: [16, 0, 1],
      activeIntervals: [{ startTime: [1, 0, 1], endTime: [3, 0, 1], readyFlash: 0.5 }],
      ...areaOverrides,
    },
    ...rest,
  };
}

/** Build a minimal judge-line-like object carrying `_reduxNoiseLine`. */
function lineWithNoise(payload) {
  return { Name: "Noise", notes: [], eventLayers: [], _reduxNoiseLine: payload };
}

test("noteIsFake accepts only values whose numeric conversion equals 1", () => {
  const fakeCases = [
    { isFake: 1 },
    { isFake: "1" },
    { isFake: " 1 " },
    { isFake: true },
    { isFake: [1] },
    { ...createNote(1, [1, 0, 1], 0), isFake: 1 },
    { id: "debug-1", isFake: 1 },
  ];
  for (const note of fakeCases) {
    assert.equal(noteIsFake(note), true);
  }

  const realCases = [
    { isFake: 0 },
    { isFake: "0" },
    { isFake: "false" },
    { isFake: "true" },
    { isFake: false },
    { isFake: 2 },
    { isFake: -1 },
    { isFake: 0.5 },
    { isFake: "" },
    { isFake: null },
    { isFake: undefined },
    {},
    { isFake: Number.NaN },
    { isFake: Number.POSITIVE_INFINITY },
    { isFake: Number.NEGATIVE_INFINITY },
    { isFake: {} },
    { isFake: [0] },
    { isFake: [1, 2] },
    createNote(1, [1, 0, 1], 0),
    { id: "debug-2", isFake: 0 },
    undefined,
    null,
  ];
  for (const note of realCases) {
    assert.equal(noteIsFake(note), false);
  }
});

test("isPlayableNoteRange treats non-Hold notes as point notes without mutating endTime", () => {
  for (const type of [1, 3, 4, "1", undefined]) {
    assert.equal(isPlayableNoteRange({ type, startTime: [2, 0, 1], endTime: [2, 0, 1] }), true);
    assert.equal(isPlayableNoteRange({ type, startTime: [2, 0, 1], endTime: [5, 0, 1] }), true);

    const invertedEnd = [1, 0, 1];
    const invertedNote = { type, startTime: [4, 0, 1], endTime: invertedEnd };
    assert.equal(isPlayableNoteRange(invertedNote), true);
    assert.equal(invertedNote.endTime, invertedEnd);
    assert.deepEqual(invertedNote.endTime, [1, 0, 1]);

    for (const endTime of [undefined, null, 5, [0, 0, 0], "bad"]) {
      assert.equal(isPlayableNoteRange({ type, startTime: [2, 0, 1], endTime }), true);
    }

    assert.equal(isPlayableNoteRange({ type, startTime: [-1, 0, 1], endTime: [-2, 0, 1] }), true);
    assert.equal(isPlayableNoteRange({ type, startTime: [0, -1, 2], endTime: [0, 0, 1] }), true);
  }
});

test("isPlayableNoteRange requires ordered valid beat tuples for Hold notes", () => {
  const validHolds = [
    { type: 2, startTime: [1, 0, 1], endTime: [2, 1, 2] },
    { type: "2", startTime: [1, 0, 1], endTime: [2, 0, 1] },
    { type: 2, startTime: [2, 1, 4], endTime: [2, 1, 4] },
    { type: 2, startTime: [1, 2, 4], endTime: [1, 1, 2] },
    { type: 2, startTime: [0, 3, 2], endTime: [1, 1, 2] },
    { type: 2, startTime: [-2, 0, 1], endTime: [-1, 0, 1] },
    { type: 2, startTime: [0, -1, 2], endTime: [-1, 1, 2] },
  ];
  for (const note of validHolds) {
    assert.equal(isPlayableNoteRange(note), true);
  }

  const invalidHolds = [
    { type: 2, startTime: [3, 0, 1], endTime: [1, 0, 1] },
    { type: 2, startTime: [1, 1, 3], endTime: [1, 1, 4] },
    { type: 2, startTime: [-1, 0, 1], endTime: [-2, 0, 1] },
    { type: "2", startTime: [3, 0, 1], endTime: [2, 0, 1] },
    { type: 2, startTime: 1, endTime: 2 },
    { type: 2, startTime: [1, 0, 1], endTime: 2 },
    { type: 2, startTime: 1, endTime: [2, 0, 1] },
    { type: 2, startTime: [1, 0, 1], endTime: undefined },
    { type: 2, startTime: [1, 0, 1], endTime: null },
    { type: 2, startTime: [1, 0, 1], endTime: [2, 0, 0] },
    { type: 2, startTime: [1, 0, 1], endTime: [2, 0, -1] },
    { type: 2, startTime: [1, 0, 1], endTime: [2.5, 0, 1] },
    { type: 2, startTime: [1, 0, 1], endTime: [Number.NaN, 0, 1] },
    { type: 2, startTime: [1, 0, 1], endTime: [Number.POSITIVE_INFINITY, 0, 1] },
    { type: 2, startTime: [1, 0, 1], endTime: [Number.NEGATIVE_INFINITY, 0, 1] },
    { type: 2, startTime: [1, 0, 1], endTime: [Number.MAX_SAFE_INTEGER + 1, 0, 1] },
    { type: 2, startTime: [1, 0, 1], endTime: ["2", "0", "1"] },
    { type: 2, startTime: [1, 0, 1], endTime: "2:0/1" },
  ];
  for (const note of invalidHolds) {
    assert.equal(isPlayableNoteRange(note), false);
  }
});

test("isPlayableNoteRange rejects missing notes and invalid startTime tuples", () => {
  for (const badNote of [undefined, null, {}, 42, "note"]) {
    assert.equal(isPlayableNoteRange(badNote), false);
  }

  const invalidStartTimes = [
    undefined,
    null,
    0,
    1,
    [],
    [0],
    [0, 0],
    [0, 0, 1, 0],
    [0, 0, 0],
    [0, 0, -1],
    [0.5, 0, 1],
    [0, 0.5, 1],
    [0, 0, 1.5],
    [Number.NaN, 0, 1],
    [Number.POSITIVE_INFINITY, 0, 1],
    [Number.NEGATIVE_INFINITY, 0, 1],
    [Number.MAX_SAFE_INTEGER + 1, 0, 1],
    [Number.MIN_SAFE_INTEGER - 1, 0, 1],
    ["0", "0", "1"],
    "0:0/1",
  ];
  for (const startTime of invalidStartTimes) {
    assert.equal(isPlayableNoteRange({ type: 1, startTime, endTime: [2, 0, 1] }), false);
    assert.equal(isPlayableNoteRange({ type: 2, startTime, endTime: [2, 0, 1] }), false);
  }
});

test("noteScoringWeight and countScoringNotes preserve the legacy RPE non-Hold contract", () => {
  assert.equal(noteScoringWeight({ type: 1 }), 1);
  assert.equal(noteScoringWeight({ type: 3 }), 1);
  assert.equal(noteScoringWeight({ type: 4 }), 1);
  assert.equal(noteScoringWeight({ type: 1, isFake: 1 }), 1);
  assert.equal(noteScoringWeight({ type: 1, startTime: [4, 0, 1], endTime: [1, 0, 1] }), 1);
  assert.equal(noteScoringWeight(undefined), 1);

  assert.equal(noteScoringWeight({ type: 2 }), 0);
  assert.equal(noteScoringWeight({ type: 2, isFake: 1 }), 0);
  assert.equal(noteScoringWeight({ type: 2, startTime: [4, 0, 1], endTime: [1, 0, 1] }), 0);

  assert.equal(countScoringNotes(undefined), 0);
  assert.equal(countScoringNotes([]), 0);
  assert.equal(
    countScoringNotes([
      createNote(1, [0, 0, 1], 0),
      createNote(3, [1, 0, 1], 0),
      createNote(4, [2, 0, 1], 0),
      { ...createNote(1, [3, 0, 1], 0), isFake: 1 },
      { ...createNote(4, [4, 0, 1], 0), endTime: [1, 0, 1] },
      createNote(2, [5, 0, 1], 0, [6, 0, 1]),
      { ...createNote(2, [7, 0, 1], 0, [8, 0, 1]), isFake: 1 },
    ]),
    5,
  );
});

test("noiseLineSettings reads valid version-2 settings, caches by payload, and isolates beat tuples", () => {
  const normal = setNoiseLineMode(createLine("NormalNoise"), "normal", true);
  const inverted = setNoiseLineMode(createLine("InvertedNoise"), "inverted", true);
  assert.equal(isNoiseLine(normal), true);
  assert.equal(validNoiseLineSettings(normal), true);
  assert.equal(noiseLineSettings(normal)?.invert, false);
  assert.equal(isNoiseLine(inverted), true);
  assert.equal(validNoiseLineSettings(inverted), true);
  assert.equal(noiseLineSettings(inverted)?.invert, true);

  const raw = validNoisePayload({
    invert: true,
    area: {
      appearTime: [4, 0, 1],
      disappearTime: [4, 0, 1],
      activeIntervals: [
        { startTime: [1, 0, 1], endTime: [1, 0, 1] },
        { startTime: [2, 0, 1], endTime: [3, 0, 1], readyFlash: true },
        { startTime: [4, 0, 1], endTime: [5, 0, 1], readyFlash: false },
        { startTime: [6, 0, 1], endTime: [7, 0, 1], readyFlash: 0 },
        { startTime: [8, 0, 1], endTime: [9, 0, 1], readyFlash: 0.5 },
      ],
    },
  });
  const line = lineWithNoise(raw);
  const first = noiseLineSettings(line);
  assert.ok(first);
  assert.equal(first.version, 2);
  assert.equal(first.invert, true);
  assert.equal(isNoiseLine(line), true);
  assert.equal(validNoiseLineSettings(line), true);

  assert.equal(noiseLineSettings(line), first);
  assert.equal(noiseLineSettings({ ...line }), first);

  raw.area.appearTime[0] = 99;
  raw.area.disappearTime[0] = 99;
  raw.area.activeIntervals[0].startTime[0] = 99;
  raw.area.activeIntervals[0].endTime[0] = 99;
  assert.deepEqual(first.area.appearTime, [4, 0, 1]);
  assert.deepEqual(first.area.disappearTime, [4, 0, 1]);
  assert.deepEqual(first.area.activeIntervals[0].startTime, [1, 0, 1]);
  assert.deepEqual(first.area.activeIntervals[0].endTime, [1, 0, 1]);

  const replaced = { ...line, _reduxNoiseLine: validNoisePayload({ invert: false }) };
  const second = noiseLineSettings(replaced);
  assert.ok(second);
  assert.notEqual(second, first);
  assert.equal(second.invert, false);

  const invalidated = { ...replaced, _reduxNoiseLine: validNoisePayload({ invert: "yes" }) };
  assert.equal(noiseLineSettings(invalidated), null);
  assert.equal(isNoiseLine(invalidated), false);
  assert.equal(validNoiseLineSettings(invalidated), false);
});

test("noiseLineSettings ignores legacy v1 and unknown versions while keeping them valid", () => {
  const unknownPayloads = [
    {
      version: 1,
      invert: true,
      area: {
        bottomLeft: { x: -250, y: -150 },
        topRight: { x: 250, y: 150 },
        appearTime: [0, 0, 1],
        disappearTime: [10, 0, 1],
        activeIntervals: [],
      },
    },
    { version: 3 },
    { version: "2" },
    {},
  ];
  for (const payload of unknownPayloads) {
    const line = lineWithNoise(payload);
    assert.equal(noiseLineSettings(line), null);
    assert.equal(isNoiseLine(line), false);
    assert.equal(validNoiseLineSettings(line), true);
  }
});

test("noiseLineSettings rejects absent, primitive, and malformed version-2 payloads", () => {
  const missingOrNonObject = [
    undefined,
    null,
    42,
    "line",
    true,
    {},
    { _reduxNoiseLine: undefined },
    { _reduxNoiseLine: null },
    { _reduxNoiseLine: false },
    { _reduxNoiseLine: 2 },
    { _reduxNoiseLine: "bad" },
  ];
  for (const line of missingOrNonObject) {
    assert.equal(noiseLineSettings(line), null);
    assert.equal(isNoiseLine(line), false);
    assert.equal(validNoiseLineSettings(line), false);
  }

  const sparseIntervals = new Array(1);
  const malformedV2Payloads = [
    validNoisePayload({ invert: 1 }),
    validNoisePayload({ invert: "true" }),
    validNoisePayload({ invert: undefined }),
    { version: 2, invert: false },
    { version: 2, invert: false, area: null },
    { version: 2, invert: false, area: "area" },
    validNoisePayload({ area: { bottomLeft: null } }),
    validNoisePayload({ area: { bottomLeft: "corner" } }),
    validNoisePayload({ area: { topRight: null } }),
    validNoisePayload({ area: { topRight: 1 } }),
    validNoisePayload({ area: { bottomLeft: { x: -1, y: -0.5 } } }),
    validNoisePayload({ area: { bottomLeft: { x: -0.5, y: -1 } } }),
    validNoisePayload({ area: { topRight: { x: 1, y: 0.5 } } }),
    validNoisePayload({ area: { topRight: { x: 0.5, y: 1 } } }),
    validNoisePayload({ area: { appearTime: [0, 0, 0] } }),
    validNoisePayload({ area: { appearTime: [0.5, 0, 1] } }),
    validNoisePayload({ area: { appearTime: [0, 0] } }),
    validNoisePayload({ area: { disappearTime: [0, 0, -1] } }),
    validNoisePayload({ area: { appearTime: [5, 0, 1], disappearTime: [2, 0, 1] } }),
    validNoisePayload({ area: { activeIntervals: null } }),
    validNoisePayload({ area: { activeIntervals: {} } }),
    validNoisePayload({ area: { activeIntervals: sparseIntervals } }),
    validNoisePayload({ area: { activeIntervals: [null] } }),
    validNoisePayload({ area: { activeIntervals: ["bad"] } }),
    validNoisePayload({
      area: { activeIntervals: [{ startTime: [4, 0, 1], endTime: [2, 0, 1] }] },
    }),
    validNoisePayload({
      area: { activeIntervals: [{ startTime: [1, 0, 0], endTime: [2, 0, 1] }] },
    }),
    validNoisePayload({
      area: { activeIntervals: [{ startTime: [1, 0, 1], endTime: [2, 0, 1], readyFlash: -0.1 }] },
    }),
    validNoisePayload({
      area: {
        activeIntervals: [{ startTime: [1, 0, 1], endTime: [2, 0, 1], readyFlash: Number.NaN }],
      },
    }),
    validNoisePayload({
      area: {
        activeIntervals: [
          { startTime: [1, 0, 1], endTime: [2, 0, 1], readyFlash: Number.POSITIVE_INFINITY },
        ],
      },
    }),
    validNoisePayload({
      area: {
        activeIntervals: [
          { startTime: [1, 0, 1], endTime: [2, 0, 1], readyFlash: Number.NEGATIVE_INFINITY },
        ],
      },
    }),
    validNoisePayload({
      area: { activeIntervals: [{ startTime: [1, 0, 1], endTime: [2, 0, 1], readyFlash: null }] },
    }),
    validNoisePayload({
      area: { activeIntervals: [{ startTime: [1, 0, 1], endTime: [2, 0, 1], readyFlash: "0.5" }] },
    }),
    validNoisePayload({
      area: { activeIntervals: [{ startTime: [1, 0, 1], endTime: [2, 0, 1], readyFlash: {} }] },
    }),
  ];
  for (const payload of malformedV2Payloads) {
    const line = lineWithNoise(payload);
    assert.equal(noiseLineSettings(line), null);
    assert.equal(isNoiseLine(line), false);
    assert.equal(validNoiseLineSettings(line), false);
  }
});

test("noiseLine re-exports match noiseLineSettings and helpers load cleanly beside SceneRuntime", () => {
  assert.equal(NOISE_LINE_FIELD, "_reduxNoiseLine");
  assert.equal(BARREL_NOISE_LINE_FIELD, NOISE_LINE_FIELD);
  assert.equal(barrelNoiseLineSettings, noiseLineSettings);
  assert.equal(barrelIsNoiseLine, isNoiseLine);
  assert.equal(barrelValidNoiseLineSettings, validNoiseLineSettings);

  const boundsA = noiseLineBounds();
  const boundsB = noiseLineBounds();
  assert.deepEqual(boundsA, {
    bottomLeft: { x: -0.5, y: -0.5 },
    topRight: { x: 0.5, y: 0.5 },
  });
  assert.notEqual(boundsA, boundsB);
  assert.notEqual(boundsA.bottomLeft, boundsB.bottomLeft);
  assert.notEqual(boundsA.topRight, boundsB.topRight);

  const sourceInterval = { startTime: [1, 0, 1], endTime: [2, 1, 2], readyFlash: 0.25 };
  const cloned = cloneNoiseInterval(sourceInterval);
  assert.deepEqual(cloned, sourceInterval);
  assert.notEqual(cloned, sourceInterval);
  assert.notEqual(cloned.startTime, sourceInterval.startTime);
  assert.notEqual(cloned.endTime, sourceInterval.endTime);

  assert.equal(typeof SceneRuntime, "function");
});

/** Construct a 3-element sparse array with holes at omitted indices. */
function sparseBeat(entries) {
  const beat = new Array(3);
  for (const [index, value] of Object.entries(entries)) {
    beat[Number(index)] = value;
  }
  return beat;
}

test("isPlayableNoteRange rejects sparse beat tuples cleanly without throwing", () => {
  const sparseBeats = [
    sparseBeat({ 2: 1 }),
    sparseBeat({ 0: 0, 2: 1 }),
    sparseBeat({ 1: 0, 2: 1 }),
  ];
  assert.equal(Object.hasOwn(sparseBeats[0], 0), false);
  assert.equal(Object.hasOwn(sparseBeats[1], 1), false);
  assert.equal(Object.hasOwn(sparseBeats[2], 0), false);

  for (const badBeat of sparseBeats) {
    assert.equal(isPlayableNoteRange({ type: 1, startTime: badBeat, endTime: [2, 0, 1] }), false);
    assert.equal(isPlayableNoteRange({ type: 2, startTime: badBeat, endTime: [2, 0, 1] }), false);
    assert.equal(isPlayableNoteRange({ type: 2, startTime: [0, 0, 1], endTime: badBeat }), false);
    assert.equal(isPlayableNoteRange({ type: 1, startTime: [0, 0, 1], endTime: badBeat }), true);
  }
});

test("noiseLineSettings rejects sparse beat tuples in appearTime, disappearTime, and intervals", () => {
  const sparseBeats = [
    sparseBeat({ 2: 1 }),
    sparseBeat({ 0: 0, 2: 1 }),
    sparseBeat({ 1: 0, 2: 1 }),
  ];
  for (const badBeat of sparseBeats) {
    const payloads = [
      validNoisePayload({ area: { appearTime: badBeat, disappearTime: [16, 0, 1] } }),
      validNoisePayload({ area: { appearTime: [0, 0, 1], disappearTime: badBeat } }),
      validNoisePayload({
        area: { activeIntervals: [{ startTime: badBeat, endTime: [3, 0, 1] }] },
      }),
      validNoisePayload({
        area: { activeIntervals: [{ startTime: [1, 0, 1], endTime: badBeat }] },
      }),
    ];
    for (const payload of payloads) {
      const line = lineWithNoise(payload);
      assert.equal(noiseLineSettings(line), null);
      assert.equal(isNoiseLine(line), false);
      assert.equal(validNoiseLineSettings(line), false);
    }
  }
});

test("noiseLineSettings uses exact rational beat comparison for high-precision ordering", () => {
  const greater = [2, 1, Number.MAX_SAFE_INTEGER];
  const lesser = [2, 0, 1];

  const reversedPayloads = [
    validNoisePayload({ area: { appearTime: greater, disappearTime: lesser } }),
    validNoisePayload({
      area: { activeIntervals: [{ startTime: greater, endTime: lesser }] },
    }),
  ];
  for (const payload of reversedPayloads) {
    const line = lineWithNoise(payload);
    assert.equal(noiseLineSettings(line), null);
    assert.equal(isNoiseLine(line), false);
    assert.equal(validNoiseLineSettings(line), false);
  }

  const orderedLine = lineWithNoise(
    validNoisePayload({
      area: {
        appearTime: lesser,
        disappearTime: greater,
        activeIntervals: [
          { startTime: lesser, endTime: greater },
          { startTime: greater, endTime: greater },
        ],
      },
    }),
  );
  const parsed = noiseLineSettings(orderedLine);
  assert.ok(parsed);
  assert.equal(isNoiseLine(orderedLine), true);
  assert.equal(validNoiseLineSettings(orderedLine), true);
  assert.deepEqual(parsed.area.appearTime, lesser);
  assert.deepEqual(parsed.area.disappearTime, greater);
  assert.deepEqual(parsed.area.activeIntervals, [
    { startTime: lesser, endTime: greater },
    { startTime: greater, endTime: greater },
  ]);
});

test("noiseLineSettings and validNoiseLineSettings resist single-read and single-pass TOCTOU", () => {
  let fieldReads = 0;
  const switchingLine = {
    get _reduxNoiseLine() {
      fieldReads += 1;
      return fieldReads === 1 ? validNoisePayload({ invert: "INVALID" }) : validNoisePayload();
    },
  };
  assert.equal(validNoiseLineSettings(switchingLine), false);
  assert.equal(fieldReads, 1);

  let versionReads = 0;
  const switchingVersionPayload = {
    ...validNoisePayload(),
    get version() {
      versionReads += 1;
      return versionReads === 1 ? 2 : 1;
    },
  };
  assert.equal(validNoiseLineSettings(lineWithNoise(switchingVersionPayload)), true);
  assert.equal(versionReads, 1);

  let startTimeReads = 0;
  let endTimeReads = 0;
  let flashReads = 0;
  const getterInterval = {
    get startTime() {
      startTimeReads += 1;
      return startTimeReads === 1 ? [1, 0, 1] : "CORRUPTED";
    },
    get endTime() {
      endTimeReads += 1;
      return endTimeReads === 1 ? [2, 0, 1] : [0, 0, 1];
    },
    get readyFlash() {
      flashReads += 1;
      return flashReads === 1 ? 0.5 : -1;
    },
  };
  const getterLine = lineWithNoise(
    validNoisePayload({ area: { activeIntervals: [getterInterval] } }),
  );
  const getterSettings = noiseLineSettings(getterLine);
  assert.ok(getterSettings);
  assert.equal(startTimeReads, 1);
  assert.equal(endTimeReads, 1);
  assert.equal(flashReads, 1);
  assert.deepEqual(getterSettings.area.activeIntervals, [
    { startTime: [1, 0, 1], endTime: [2, 0, 1], readyFlash: 0.5 },
  ]);

  let indexZeroReads = 0;
  const backingIntervals = [{ startTime: [1, 0, 1], endTime: [2, 0, 1] }];
  const proxiedIntervals = new Proxy(backingIntervals, {
    get(target, prop, receiver) {
      if (prop === "0") {
        indexZeroReads += 1;
        return indexZeroReads === 1 ? target[0] : { startTime: [99, 0, 1], endTime: [1, 0, 1] };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  const proxiedLine = lineWithNoise(
    validNoisePayload({ area: { activeIntervals: proxiedIntervals } }),
  );
  const proxiedSettings = noiseLineSettings(proxiedLine);
  assert.ok(proxiedSettings);
  assert.equal(indexZeroReads, 1);
  assert.deepEqual(proxiedSettings.area.activeIntervals, [
    { startTime: [1, 0, 1], endTime: [2, 0, 1] },
  ]);

  let beatZeroReads = 0;
  const proxiedAppearBeat = new Proxy([1, 0, 1], {
    get(target, prop, receiver) {
      if (prop === "0") {
        beatZeroReads += 1;
        return beatZeroReads === 1 ? 1 : 99;
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  const beatProxyLine = lineWithNoise(
    validNoisePayload({ area: { appearTime: proxiedAppearBeat, disappearTime: [2, 0, 1] } }),
  );
  const beatProxySettings = noiseLineSettings(beatProxyLine);
  assert.ok(beatProxySettings);
  assert.equal(beatZeroReads, 1);
  assert.deepEqual(beatProxySettings.area.appearTime, [1, 0, 1]);
});
