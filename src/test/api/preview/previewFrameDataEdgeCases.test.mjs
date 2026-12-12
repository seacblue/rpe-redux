/**
 * Regression and edge-case tests for headless structured frame-data sampling.
 *
 * Covers rational beat stepping, decimal rounding accuracy, safe-integer
 * RangeError boundaries, sub-nanosecond sampling spans, line visibility rules
 * (attachUI, zero scale, noise lines), non-Hold yControl geometry, negative-
 * speed Holds, active text-event start boundaries, negative time ranges,
 * empty charts, and previewId BPM changes.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, normalizeChartObjectIds } from "../../../core/global/chart/chart.ts";
import { noiseLineBounds } from "../../../core/global/chart/noise/noiseLineSettings.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { createCodeCellAdapter } from "../../../core/edit/codecell/adapter.ts";
import { chartFingerprint } from "../../../core/edit/document/chartRevision.ts";
import { connectPreviewApi } from "../../../core/edit/preview/api.ts";
import { evaluatePreviewFrameData } from "../../../core/edit/preview/frameData.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  cancelPreviewTransaction,
  previewChartTransaction,
} from "../../../core/edit/transaction/preview.ts";
import { preview } from "../../../core/api/preview.ts";

/** Build one linear event helper. */
function ev(startTime, endTime, start, end, extra = {}) {
  return {
    startTime,
    endTime,
    start,
    end,
    easingType: 1,
    easingLeft: 0,
    easingRight: 1,
    ...extra,
  };
}

/** Build a constant-120-BPM chart with one visible line at the origin. */
function buildBasicChart() {
  const chart = createChart();
  chart.BPMList = [{ bpm: 120, startTime: [0, 0, 1] }];
  chart.judgeLineList = [
    {
      id: "line-0",
      Name: "Line 0",
      Group: 0,
      Texture: "line.png",
      father: -1,
      isCover: 1,
      zOrder: 0,
      eventLayers: [
        {
          moveXEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
          moveYEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
          rotateEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
          alphaEvents: [ev([0, 0, 1], [8, 0, 1], 255, 255)],
          speedEvents: [ev([0, 0, 1], [8, 0, 1], 10, 10)],
        },
      ],
      notes: [],
    },
  ];
  normalizeChartObjectIds(chart);
  return chart;
}

test("decimal beat rounding avoids off-by-1/10000 drift on 10fps 120BPM and single-point beat queries", () => {
  const chart = buildBasicChart();
  chart.judgeLineList[0].eventLayers[0].moveXEvents = [ev([1, 1, 5], [2, 0, 1], 100, 200)];

  const range = evaluatePreviewFrameData(
    { fromSeconds: 0, toSeconds: 1, include: ["timing"] },
    { chart },
  );
  assert.deepEqual(range.frames[6].beat, [1, 1, 5]);
  assert.equal(range.frames[6].beatValue, 1.2);
  assert.deepEqual(range.frames[7].beat, [1, 2, 5]);
  assert.equal(range.frames[7].beatValue, 1.4);

  // Single-point numeric beat 1.2 lands exactly on [1, 1, 5] and hits the event starting there.
  const single = evaluatePreviewFrameData({ beat: 1.2, include: ["events", "timing"] }, { chart });
  assert.deepEqual(single.frames[0].beat, [1, 1, 5]);
  assert.equal(single.frames[0].beatValue, 1.2);
  assert.equal(single.frames[0].seconds, 0.6);
  const moveX = single.frames[0].events.find((entry) => entry.eventType === "moveXEvents");
  assert.ok(moveX);
  assert.equal(moveX.value, 100);
});

test("rational stepBeats preserves exact beat triples across tuplets and negative beat windows", () => {
  const chart = buildBasicChart();
  const thirds = evaluatePreviewFrameData(
    { fromBeat: [0, 0, 1], toBeat: [1, 0, 1], stepBeats: [0, 1, 3], include: ["timing"] },
    { chart },
  );
  assert.equal(thirds.truncated, false);
  assert.equal(thirds.sampling.requestedFrames, 4);
  assert.deepEqual(
    thirds.frames.map((frame) => frame.beat),
    [
      [0, 0, 1],
      [0, 1, 3],
      [0, 2, 3],
      [1, 0, 1],
    ],
  );
  assert.ok(Math.abs(thirds.frames[1].seconds - 1 / 6) < 1e-12);
  assert.ok(Math.abs(thirds.frames[2].seconds - 1 / 3) < 1e-12);

  // Negative range with exact rational step.
  const neg = evaluatePreviewFrameData(
    { fromBeat: [-1, 1, 2], toBeat: [0, 1, 2], stepBeats: [0, 1, 2], include: ["timing"] },
    { chart },
  );
  assert.deepEqual(
    neg.frames.map((frame) => ({ beat: frame.beat, seconds: frame.seconds })),
    [
      { beat: [-1, 1, 2], seconds: -0.25 },
      { beat: [0, 0, 1], seconds: 0 },
      { beat: [0, 1, 2], seconds: 0.25 },
    ],
  );
});

test("tiny range spans respect the microsecond step floor without duplicating endpoints or overshooting toSeconds", () => {
  const chart = buildBasicChart();

  const twoUs = evaluatePreviewFrameData(
    { fromSeconds: 0, toSeconds: 2e-6, stepSeconds: 1e-6, include: ["timing"] },
    { chart },
  );
  assert.equal(twoUs.sampling.requestedFrames, 3);
  assert.deepEqual(
    twoUs.frames.map((frame) => frame.seconds),
    [0, 1e-6, 2e-6],
  );
  assert.equal(
    twoUs.frames.every((frame) => frame.seconds <= twoUs.sampling.toSeconds),
    true,
  );

  // Sub-microsecond stepSeconds and sub-1/10000 stepBeats are rejected instead of duplicating timestamps.
  assert.throws(
    () =>
      evaluatePreviewFrameData(
        { fromSeconds: 0, toSeconds: 2e-9, stepSeconds: 1e-9, include: ["timing"] },
        { chart },
      ),
    RangeError,
  );
  assert.throws(
    () =>
      evaluatePreviewFrameData(
        { fromSeconds: 0, toSeconds: 1, stepSeconds: 1e-300, maxFrames: 2, include: ["timing"] },
        { chart },
      ),
    RangeError,
  );
  assert.throws(
    () =>
      evaluatePreviewFrameData(
        { fromBeat: 0, toBeat: 1, stepBeats: 1e-6, maxFrames: 2, include: ["timing"] },
        { chart },
      ),
    RangeError,
  );
});

test("evaluatePreviewFrameData enforces the maxTotalObjects circuit breaker and periodic AbortSignal checks", () => {
  const chart = buildBasicChart();
  for (let index = 0; index < 40; index += 1) {
    chart.judgeLineList[0].notes.push({
      id: `bulk-note-${index}`,
      type: 1,
      startTime: [1, index, 40],
      endTime: [1, index, 40],
      positionX: (index - 20) * 10,
      above: 1,
      isFake: 0,
      speed: 1,
      alpha: 255,
      size: 1,
      visibleTime: 999999,
      yOffset: 0,
    });
  }
  chart.judgeLineList[0].numOfNotes = chart.judgeLineList[0].notes.length;

  let thrown = null;
  try {
    evaluatePreviewFrameData(
      { fromSeconds: 0, toSeconds: 2, fps: 10, visibleOnly: false, include: ["lines", "notes"] },
      { chart, maxTotalObjects: 50 },
    );
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown instanceof RangeError);
  assert.equal(thrown.code, "too_large");

  // Periodic AbortSignal check aborts mid-evaluation even if the signal fires during sampling.
  let reads = 0;
  const lazyAbortSignal = {
    get aborted() {
      reads += 1;
      return reads >= 3;
    },
    reason: "cancelled mid-range",
  };
  assert.throws(
    () =>
      evaluatePreviewFrameData(
        { fromSeconds: 0, toSeconds: 2, fps: 10, visibleOnly: false, include: ["lines", "notes"] },
        { chart, signal: lazyAbortSignal },
      ),
    (error) => error instanceof Error && error.name === "AbortError",
  );
});

test("out-of-safe-integer beats and timestamps throw RangeError and map to invalid_request across facades", async () => {
  const chart = buildBasicChart();
  const outOfRangeRequests = [
    { beat: 1e16 },
    { beat: [Number.MAX_SAFE_INTEGER, 1, 1] },
    { beat: [Number.MIN_SAFE_INTEGER, -1, 2] },
    { seconds: 1e16 },
    { fromSeconds: 0, toSeconds: 1e16, stepSeconds: 1e16 },
    { fromBeat: 0, toBeat: 1, stepBeats: [Number.MAX_SAFE_INTEGER, 1, 1] },
  ];

  for (const request of outOfRangeRequests) {
    assert.throws(
      () => evaluatePreviewFrameData(request, { chart }),
      RangeError,
      `expected RangeError for ${JSON.stringify(request)}`,
    );
  }

  const dispose = connectPreviewApi({
    snapshot: () => null,
    subscribe: () => () => {},
    frame: async () => {
      throw new Error("unused");
    },
    frameData: async (spec) => evaluatePreviewFrameData(spec, { chart }),
  });
  try {
    for (const request of outOfRangeRequests) {
      const result = await preview.frameData(request);
      assert.equal(result.ok, false);
      assert.equal(result.error.code, "invalid_request");
    }
  } finally {
    dispose();
  }

  const adapter = createCodeCellAdapter({
    state: () => ({
      revisions: { chartFingerprint: chartFingerprint(chart), diskSnapshot: null, generation: 1 },
    }),
    hasDocument: () => true,
    frameData: async (spec, signal) => evaluatePreviewFrameData(spec, { chart, signal }),
  });
  for (const request of outOfRangeRequests) {
    const response = await adapter.handle({ method: "cell.frameData", params: request });
    assert.equal(response.ok, false);
    assert.equal(response.error.code, "invalid_request");
  }
});

test("line visibility filters attachUI, zero scaleX/scaleY, and noise lines; rotateWithFather=false keeps child rotation independent", () => {
  const chart = buildBasicChart();
  chart.judgeLineList[0].eventLayers[0].moveXEvents = [ev([0, 0, 1], [8, 0, 1], 100, 100)];
  chart.judgeLineList[0].eventLayers[0].rotateEvents = [ev([0, 0, 1], [8, 0, 1], 90, 90)];
  chart.judgeLineList.push(
    {
      id: "line-attach-ui",
      Name: "UI Line",
      Group: 0,
      Texture: "line.png",
      father: -1,
      attachUI: "combo",
      isCover: 1,
      zOrder: 0,
      eventLayers: [
        {
          alphaEvents: [ev([0, 0, 1], [8, 0, 1], 255, 255)],
          speedEvents: [ev([0, 0, 1], [8, 0, 1], 10, 10)],
        },
      ],
      notes: [],
    },
    {
      id: "line-zero-scale-x",
      Name: "Zero ScaleX",
      Group: 0,
      Texture: "line.png",
      father: -1,
      isCover: 1,
      zOrder: 0,
      eventLayers: [
        {
          alphaEvents: [ev([0, 0, 1], [8, 0, 1], 255, 255)],
          speedEvents: [ev([0, 0, 1], [8, 0, 1], 10, 10)],
        },
      ],
      extended: {
        scaleXEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
      },
      notes: [],
    },
    {
      id: "line-zero-scale-y",
      Name: "Zero ScaleY",
      Group: 0,
      Texture: "line.png",
      father: -1,
      isCover: 1,
      zOrder: 0,
      eventLayers: [
        {
          alphaEvents: [ev([0, 0, 1], [8, 0, 1], 255, 255)],
          speedEvents: [ev([0, 0, 1], [8, 0, 1], 10, 10)],
        },
      ],
      extended: {
        scaleYEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
      },
      notes: [],
    },
    {
      id: "line-noise",
      Name: "Noise Area",
      Group: 0,
      Texture: "line.png",
      father: -1,
      isCover: 1,
      zOrder: 0,
      _reduxNoiseLine: {
        version: 2,
        invert: false,
        area: {
          ...noiseLineBounds(),
          appearTime: [0, 0, 1],
          disappearTime: [8, 0, 1],
          activeIntervals: [{ startTime: [0, 0, 1], endTime: [4, 0, 1], readyFlash: 0.5 }],
        },
      },
      eventLayers: [
        {
          alphaEvents: [ev([0, 0, 1], [8, 0, 1], 255, 255)],
          speedEvents: [ev([0, 0, 1], [8, 0, 1], 10, 10)],
        },
      ],
      notes: [],
    },
    {
      id: "line-child-unrotated",
      Name: "Child Without Rotation Inheritance",
      Group: 0,
      Texture: "line.png",
      father: 0,
      rotateWithFather: false,
      isCover: 1,
      zOrder: 0,
      eventLayers: [
        {
          moveXEvents: [ev([0, 0, 1], [8, 0, 1], 50, 50)],
          moveYEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
          rotateEvents: [ev([0, 0, 1], [8, 0, 1], 15, 15)],
          alphaEvents: [ev([0, 0, 1], [8, 0, 1], 255, 255)],
          speedEvents: [ev([0, 0, 1], [8, 0, 1], 10, 10)],
        },
      ],
      notes: [],
    },
  );
  normalizeChartObjectIds(chart);

  const visibleOnly = evaluatePreviewFrameData(
    { seconds: 1, visibleOnly: true, include: ["lines"] },
    { chart },
  );
  assert.deepEqual(
    visibleOnly.frames[0].lines.map((line) => line.lineIndex),
    [0, 5],
  );

  // Child inherits parent's rotated position (100, 0) + R(90 deg)*(50, 0) = (100, -50),
  // but keeps its own rotation (15 deg) because rotateWithFather is false.
  const child = visibleOnly.frames[0].lines[1];
  assert.equal(child.parentId, chart.judgeLineList[0].id);
  assert.ok(Math.abs(child.x - 100) < 1e-6);
  assert.ok(Math.abs(child.y - -50) < 1e-6);
  assert.ok(Math.abs(child.rotation - 15) < 1e-9);

  const all = evaluatePreviewFrameData(
    { seconds: 1, visibleOnly: false, include: ["lines"] },
    { chart },
  );
  assert.deepEqual(
    all.frames[0].lines.map((line) => line.visible),
    [true, false, false, false, false, true],
  );
});

test("non-Hold notes keep worldTail equal to worldHead under yControl and negative-speed Holds obey isCover", () => {
  const chart = buildBasicChart();
  chart.judgeLineList[0].yControl = [
    { x: 0, y: 2, easing: 1 },
    { x: 9999999, y: 2, easing: 1 },
  ];
  chart.judgeLineList[0].sizeControl = [
    { x: 0, size: 1.2, easing: 1 },
    { x: 9999999, size: 1.2, easing: 1 },
  ];
  chart.judgeLineList[0].notes = [
    {
      id: "tap-yctrl",
      type: 1,
      startTime: [2, 0, 1],
      endTime: [2, 0, 1],
      positionX: 0,
      above: 1,
      isFake: 0,
      speed: 1,
      size: 1,
      alpha: 255,
      visibleTime: 999999,
    },
    {
      id: "neg-hold",
      type: 2,
      startTime: [2, 0, 1],
      endTime: [4, 0, 1],
      positionX: 0,
      above: 1,
      isFake: 0,
      speed: -1,
      size: 1,
      alpha: 255,
      visibleTime: 999999,
    },
  ];
  normalizeChartObjectIds(chart);

  const cover1 = evaluatePreviewFrameData({ beat: [1, 0, 1], visibleOnly: true }, { chart });
  const tap = cover1.frames[0].notes.find((note) => note.type === 1);
  assert.ok(tap);
  assert.equal(tap.worldHead.y, 1200);
  assert.deepEqual(tap.worldTail, tap.worldHead);
  assert.deepEqual(tap.screenTail, tap.screenHead);
  // Both head and tail of neg-hold are behind the covering line before start, so isCover=1 hides it.
  assert.equal(
    cover1.frames[0].notes.some((note) => note.type === 2),
    false,
  );

  // With isCover=0, the negative-speed Hold becomes visible before start.
  const uncovered = structuredClone(chart);
  uncovered.judgeLineList[0].isCover = 0;
  const cover0 = evaluatePreviewFrameData(
    { beat: [1, 0, 1], visibleOnly: true },
    { chart: uncovered },
  );
  const hold = cover0.frames[0].notes.find((note) => note.type === 2);
  assert.ok(hold);
  assert.notDeepEqual(hold.worldTail, hold.worldHead);
});

test("active textEvents evaluate cleanly at their start boundary, reversed events are ignored, and empty charts / negative seconds / previewId BPM edits work", () => {
  const chart140 = buildBasicChart();
  chart140.BPMList = [{ bpm: 140, startTime: [0, 0, 1] }];
  chart140.judgeLineList[0].eventLayers[0].moveXEvents.push(ev([3, 0, 1], [1, 0, 1], 999, 999));
  chart140.judgeLineList[0].extended = {
    textEvents: [ev([1, 0, 1], [2, 0, 1], "Hello", "Hello")],
  };
  const tempo140 = new TempoMap(chart140.BPMList);

  const atBoundary = evaluatePreviewFrameData(
    { seconds: tempo140.seconds([1, 0, 1]) - 1e-11, include: ["events"] },
    { chart: chart140, tempo: tempo140 },
  );
  const textEvent = atBoundary.frames[0].events.find((entry) => entry.eventType === "textEvents");
  assert.ok(textEvent);
  assert.equal(textEvent.value, "Hello");
  assert.equal(
    atBoundary.frames[0].events.some((entry) => entry.start === 999),
    false,
  );

  // Empty chart with negative time window.
  const emptyChart = createChart();
  emptyChart.BPMList = [{ bpm: 120, startTime: [0, 0, 1] }];
  emptyChart.judgeLineList = [];
  const negativeWindow = evaluatePreviewFrameData(
    { fromSeconds: -1, toSeconds: 0.5, fps: 2 },
    { chart: emptyChart },
  );
  assert.deepEqual(
    negativeWindow.frames.map((frame) => frame.seconds),
    [-1, -0.5, 0, 0.5],
  );
  assert.equal(
    negativeWindow.frames.every((frame) => frame.lines.length === 0 && frame.notes.length === 0),
    true,
  );

  // Uncommitted previewId that changes BPMList evaluates with the previewed tempo map.
  const baseChart = buildBasicChart();
  const session = new EditorSession(baseChart);
  const planned = previewChartTransaction(session, {
    label: "Double BPM",
    timing: {
      bpmList: [{ bpm: 240, startTime: [0, 0, 1] }],
    },
  });
  assert.equal(planned.status, "previewed");
  assert.ok(planned.previewId);
  try {
    const live = evaluatePreviewFrameData(
      { beat: [2, 0, 1], include: ["timing"] },
      { chart: session.chart },
    );
    const previewed = evaluatePreviewFrameData(
      { beat: [2, 0, 1], include: ["timing"], previewId: planned.previewId },
      { chart: session.chart },
    );
    assert.equal(live.frames[0].bpm, 120);
    assert.equal(live.frames[0].seconds, 1);
    assert.equal(previewed.frames[0].bpm, 240);
    assert.equal(previewed.frames[0].seconds, 0.5);
  } finally {
    cancelPreviewTransaction(session, planned.previewId);
  }
});

test("codeCellAdapter deeply freezes cell.frameData payloads returned by a custom host", async () => {
  const chart = buildBasicChart();
  const mutablePayload = structuredClone(evaluatePreviewFrameData({ seconds: 0 }, { chart }));
  const adapter = createCodeCellAdapter({
    state: () => ({
      revisions: { chartFingerprint: chartFingerprint(chart), diskSnapshot: null, generation: 1 },
    }),
    hasDocument: () => true,
    frameData: async () => mutablePayload,
  });

  const response = await adapter.handle({
    method: "cell.frameData",
    params: { seconds: 0 },
  });
  assert.equal(response.ok, true);
  assert.equal(Object.isFrozen(response.value), true);
  assert.equal(Object.isFrozen(response.value.frames), true);
  assert.equal(Object.isFrozen(response.value.frames[0]), true);
  assert.equal(Object.isFrozen(response.value.frames[0].lines[0].color), true);
});
