/**
 * Unit and integration tests for headless structured frame-data evaluation,
 * `preview.frameData`, and the Code Cell `cell.frameData` adapter route.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, normalizeChartObjectIds } from "../../../core/global/chart/chart.ts";
import { createMemorySceneAdapter } from "../../../core/global/chart/runtime/sceneAdapter.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { chartFingerprint } from "../../../core/edit/document/chartRevision.ts";
import { createCodeCellAdapter } from "../../../core/edit/codecell/adapter.ts";
import { connectPreviewApi } from "../../../core/edit/preview/api.ts";
import {
  evaluatePreviewFrameData,
  normalizePreviewFrameDataRequest,
  PREVIEW_FRAME_DATA_DEFAULT_FPS,
  PREVIEW_FRAME_DATA_DEFAULT_MAX_FRAMES,
  PREVIEW_FRAME_DATA_MAX_FPS,
  PREVIEW_FRAME_DATA_MAX_FRAMES,
  PREVIEW_FRAME_DATA_MIN_FPS,
  PREVIEW_FRAME_DATA_STAGE_HEIGHT,
  PREVIEW_FRAME_DATA_STAGE_WIDTH,
  worldToNormalizedScreen,
} from "../../../core/edit/preview/frameData.ts";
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

/** Build a rich multi-line fixture chart with tempo changes, parent lines, holds, and extended tracks. */
function buildFixtureChart() {
  const chart = createChart();
  chart.BPMList = [
    { bpm: 120, startTime: [0, 0, 1] },
    { bpm: 240, startTime: [4, 0, 1] },
  ];
  chart.judgeLineList = [
    {
      id: "line-main",
      Name: "Main Line",
      Group: 0,
      Texture: "line.png",
      father: -1,
      isCover: 1,
      zOrder: 0,
      eventLayers: [
        {
          moveXEvents: [ev([0, 0, 1], [4, 0, 1], 0, 675)],
          moveYEvents: [ev([0, 0, 1], [4, 0, 1], 0, 450)],
          rotateEvents: [ev([0, 0, 1], [4, 0, 1], 0, 90)],
          alphaEvents: [ev([0, 0, 1], [4, 0, 1], 255, 255)],
          speedEvents: [ev([0, 0, 1], [8, 0, 1], 10, 10)],
        },
        {
          moveXEvents: [ev([0, 0, 1], [4, 0, 1], 0, 0)],
          moveYEvents: [ev([0, 0, 1], [4, 0, 1], 0, 0)],
          rotateEvents: [ev([0, 0, 1], [4, 0, 1], 0, 0)],
          alphaEvents: [ev([0, 0, 1], [4, 0, 1], 0, 0)],
          speedEvents: [ev([0, 0, 1], [8, 0, 1], 2, 2)],
        },
        {},
        {
          moveXEvents: [ev([0, 0, 1], [4, 0, 1], 0, 0)],
        },
      ],
      extended: {
        scaleXEvents: [ev([0, 0, 1], [4, 0, 1], 1, 2)],
        scaleYEvents: [ev([0, 0, 1], [4, 0, 1], 1, 1)],
        colorEvents: [ev([0, 0, 1], [4, 0, 1], [255, 0, 0], [0, 0, 255])],
        textEvents: [ev([0, 0, 1], [4, 0, 1], "A", "ABC")],
      },
      notes: [
        {
          id: "note-tap-future",
          type: 1,
          startTime: [2, 0, 1],
          endTime: [2, 0, 1],
          positionX: 135,
          above: 1,
          isFake: 0,
          speed: 1,
          size: 1,
          alpha: 255,
          visibleTime: 999999,
        },
        {
          id: "note-hold-active",
          type: 2,
          startTime: [1, 0, 1],
          endTime: [3, 0, 1],
          positionX: -100,
          above: 2,
          isFake: 1,
          speed: 1,
          size: 1.5,
          alpha: 128,
          visibleTime: 999999,
        },
        {
          id: "note-past",
          type: 1,
          startTime: [0, 1, 2],
          endTime: [0, 1, 2],
          positionX: 0,
          above: 1,
          isFake: 0,
          speed: 1,
          size: 1,
          alpha: 255,
          visibleTime: 999999,
        },
        {
          id: "note-zero-alpha",
          type: 1,
          startTime: [2, 0, 1],
          endTime: [2, 0, 1],
          positionX: 50,
          above: 1,
          isFake: 0,
          speed: 1,
          size: 1,
          alpha: 0,
          visibleTime: 999999,
        },
        {
          id: "note-delayed-visible",
          type: 1,
          startTime: [6, 0, 1],
          endTime: [6, 0, 1],
          positionX: 0,
          above: 1,
          isFake: 0,
          speed: 1,
          size: 1,
          alpha: 255,
          visibleTime: 0.25,
        },
      ],
    },
    {
      id: "line-ghost",
      Name: "Ghost Note Line",
      Group: 0,
      Texture: "line.png",
      father: 0,
      rotateWithFather: true,
      isCover: 1,
      zOrder: 1,
      eventLayers: [
        {
          moveXEvents: [ev([0, 0, 1], [8, 0, 1], 100, 100)],
          moveYEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
          rotateEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
          // Zero alpha hides the line bar itself, while notes on it remain visible.
          alphaEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
          speedEvents: [ev([0, 0, 1], [8, 0, 1], 10, 10)],
        },
      ],
      notes: [
        {
          id: "note-on-ghost-line",
          type: 3,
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
      ],
    },
    {
      id: "line-negative-alpha",
      Name: "Hidden Line",
      Group: 0,
      Texture: "line.png",
      father: -1,
      isCover: 1,
      zOrder: 2,
      eventLayers: [
        {
          moveXEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
          moveYEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
          rotateEvents: [ev([0, 0, 1], [8, 0, 1], 0, 0)],
          // Negative alpha hides both the judge line and its notes.
          alphaEvents: [ev([0, 0, 1], [8, 0, 1], -10, -10)],
          speedEvents: [ev([0, 0, 1], [8, 0, 1], 10, 10)],
        },
      ],
      notes: [
        {
          id: "note-on-negative-line",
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
      ],
    },
  ];
  normalizeChartObjectIds(chart);
  const [mainLine, ghostLine, hiddenLine] = chart.judgeLineList;
  const ids = {
    mainLine: mainLine.id,
    ghostLine: ghostLine.id,
    hiddenLine: hiddenLine.id,
    tapFuture: mainLine.notes[0].id,
    holdActive: mainLine.notes[1].id,
    pastNote: mainLine.notes[2].id,
    zeroAlpha: mainLine.notes[3].id,
    delayedVisible: mainLine.notes[4].id,
    ghostNote: ghostLine.notes[0].id,
    hiddenNote: hiddenLine.notes[0].id,
  };
  return { chart, ids };
}

test("worldToNormalizedScreen maps canonical 1350x900 RPE corners and center", () => {
  assert.deepEqual(worldToNormalizedScreen({ x: 0, y: 0 }), { x: 0.5, y: 0.5 });
  assert.deepEqual(worldToNormalizedScreen({ x: -675, y: 450 }), { x: 0, y: 0 });
  assert.deepEqual(worldToNormalizedScreen({ x: 675, y: -450 }), { x: 1, y: 1 });
  assert.deepEqual(worldToNormalizedScreen({ x: 675, y: 450 }), { x: 1, y: 0 });
  assert.deepEqual(worldToNormalizedScreen({ x: -675, y: -450 }), { x: 0, y: 1 });
  // Off-screen coordinates remain unclamped.
  const offscreen = worldToNormalizedScreen({ x: 1350, y: 900 });
  assert.equal(offscreen.x, 1.5);
  assert.equal(offscreen.y, -0.5);
});

test("single-point sampling by seconds and beat resolves world/screen coordinates, parent transforms, deltaSeconds, and defaults", () => {
  const { chart, ids } = buildFixtureChart();
  const tempo = new TempoMap(chart.BPMList);

  // Beat 2 at 120 BPM = 1.0 s.
  const byBeat = evaluatePreviewFrameData({ beat: [2, 0, 1] }, { chart, tempo });
  const bySeconds = evaluatePreviewFrameData({ seconds: 1.0 }, { chart, tempo });

  assert.equal(byBeat.mode, "single");
  assert.equal(byBeat.truncated, false);
  assert.equal(byBeat.visibleOnly, true);
  assert.deepEqual(byBeat.viewport, {
    width: PREVIEW_FRAME_DATA_STAGE_WIDTH,
    height: PREVIEW_FRAME_DATA_STAGE_HEIGHT,
  });
  assert.deepEqual(byBeat.include, ["lines", "notes", "timing"]);
  assert.equal(byBeat.chartFingerprint, chartFingerprint(chart));
  assert.equal(byBeat.frames.length, 1);
  assert.deepEqual(byBeat.frames, bySeconds.frames);

  const frame = byBeat.frames[0];
  assert.equal(frame.seconds, 1.0);
  assert.deepEqual(frame.beat, [2, 0, 1]);
  assert.equal(frame.beatValue, 2);
  assert.equal(frame.bpm, 120);
  assert.equal(frame.events, undefined);

  // Default visibleOnly=true hides line-ghost (alpha 0) and line-negative-alpha (alpha -10).
  assert.equal(frame.lines.length, 1);
  const mainLine = frame.lines[0];
  assert.equal(mainLine.id, ids.mainLine);
  assert.equal(mainLine.lineIndex, 0);
  assert.equal(mainLine.name, "Main Line");
  assert.equal(mainLine.parentId, null);
  assert.ok(Math.abs(mainLine.x - 337.5) < 1e-9);
  assert.ok(Math.abs(mainLine.y - 225) < 1e-9);
  assert.ok(Math.abs(mainLine.screenX - 0.75) < 1e-9);
  assert.ok(Math.abs(mainLine.screenY - 0.25) < 1e-9);
  assert.ok(Math.abs(mainLine.rotation - 45) < 1e-9);
  assert.equal(mainLine.alpha, 255);
  assert.equal(mainLine.speed, 12);
  assert.ok(Math.abs(mainLine.scaleX - 1.5) < 1e-9);
  assert.equal(mainLine.scaleY, 1);
  assert.deepEqual(mainLine.color, [127, 0, 127]);
  assert.equal(mainLine.text, "AB");
  assert.equal(mainLine.visible, true);

  // Visible notes include note-tap-future, note-hold-active, AND note-on-ghost-line (alpha 0 line still shows notes!).
  // Past note, zero-alpha note, delayed-visible note, and note on negative-alpha line are filtered out.
  assert.deepEqual(
    frame.notes.map((entry) => entry.id),
    [ids.tapFuture, ids.holdActive, ids.ghostNote],
  );

  const tap = frame.notes[0];
  assert.equal(tap.lineId, ids.mainLine);
  assert.equal(tap.lineIndex, 0);
  assert.equal(tap.noteIndex, 0);
  assert.equal(tap.type, 1);
  assert.equal(tap.above, true);
  assert.equal(tap.isFake, false);
  assert.equal(tap.startSeconds, 1);
  assert.equal(tap.endSeconds, 1);
  assert.equal(tap.deltaSeconds, 0);
  assert.equal(tap.positionX, 135);
  assert.equal(tap.alpha, 1);
  assert.equal(tap.size, 1);
  assert.equal(tap.visible, true);
  // At beat 2 (delta 0), tap sits on line-main rotated 45 deg at local (135, 0).
  const cos45 = Math.cos(Math.PI / 4);
  const sin45 = Math.sin(Math.PI / 4);
  assert.ok(Math.abs(tap.worldHead.x - (337.5 + 135 * cos45)) < 1e-6);
  assert.ok(Math.abs(tap.worldHead.y - (225 - 135 * sin45)) < 1e-6);
  assert.deepEqual(tap.worldTail, tap.worldHead);
  assert.ok(Math.abs(tap.screenHead.x - (tap.worldHead.x / 1350 + 0.5)) < 1e-9);
  assert.ok(Math.abs(tap.screenHead.y - (0.5 - tap.worldHead.y / 900)) < 1e-9);

  // Active Hold started at beat 1 (0.5 s) and ends at beat 3 (1.5 s): deltaSeconds is negative (-0.5 s), tail differs from head.
  const hold = frame.notes[1];
  assert.equal(hold.type, 2);
  assert.equal(hold.above, false);
  assert.equal(hold.isFake, true);
  assert.equal(hold.startSeconds, 0.5);
  assert.equal(hold.endSeconds, 1.5);
  assert.equal(hold.deltaSeconds, -0.5);
  assert.equal(hold.size, 1.5);
  assert.ok(Math.abs(hold.alpha - 128 / 255) < 1e-9);
  assert.notDeepEqual(hold.worldTail, hold.worldHead);

  // Child line note inherits parent's rotated transform when rotateWithFather=true.
  const ghostNote = frame.notes[2];
  assert.equal(ghostNote.lineId, ids.ghostLine);
  assert.equal(ghostNote.lineIndex, 1);
  assert.equal(ghostNote.deltaSeconds, 0);
  assert.ok(Math.abs(ghostNote.worldHead.x - (337.5 + 100 * cos45)) < 1e-6);
  assert.ok(Math.abs(ghostNote.worldHead.y - (225 - 100 * sin45)) < 1e-6);

  // Check deep immutability.
  assert.equal(Object.isFrozen(byBeat), true);
  assert.equal(Object.isFrozen(byBeat.frames), true);
  assert.equal(Object.isFrozen(frame), true);
  assert.equal(Object.isFrozen(frame.beat), true);
  assert.equal(Object.isFrozen(mainLine.color), true);
  assert.equal(Object.isFrozen(tap.worldHead), true);
  assert.equal(Object.isFrozen(tap.screenHead), true);
});

test("visibleOnly=false includes invisible lines and culled/past notes with accurate visible flags and parentId", () => {
  const { chart, ids } = buildFixtureChart();
  const result = evaluatePreviewFrameData({ seconds: 1.0, visibleOnly: false }, { chart });
  const frame = result.frames[0];
  assert.equal(result.visibleOnly, false);
  assert.deepEqual(
    frame.lines.map((line) => ({ id: line.id, parentId: line.parentId, visible: line.visible })),
    [
      { id: ids.mainLine, parentId: null, visible: true },
      { id: ids.ghostLine, parentId: ids.mainLine, visible: false },
      { id: ids.hiddenLine, parentId: null, visible: false },
    ],
  );

  const byId = new Map(frame.notes.map((note) => [note.id, note]));
  assert.equal(byId.size, 7);
  assert.equal(byId.get(ids.tapFuture)?.visible, true);
  assert.equal(byId.get(ids.holdActive)?.visible, true);
  assert.equal(byId.get(ids.pastNote)?.visible, false);
  assert.equal(byId.get(ids.zeroAlpha)?.visible, false);
  assert.equal(byId.get(ids.delayedVisible)?.visible, false);
  assert.equal(byId.get(ids.delayedVisible)?.deltaSeconds, 1.5);
  assert.equal(byId.get(ids.ghostNote)?.visible, true);
  assert.equal(byId.get(ids.hiddenNote)?.visible, false);
});

test("range sampling supports fps (default and clamped), stepSeconds, stepBeats across BPM changes, and maxFrames truncation", () => {
  const { chart } = buildFixtureChart();

  // Default fps=10 over [0, 1] -> 11 exact samples.
  const defaultFps = evaluatePreviewFrameData({ fromSeconds: 0, toSeconds: 1 }, { chart });
  assert.equal(defaultFps.mode, "range");
  assert.equal(defaultFps.sampling.fps, PREVIEW_FRAME_DATA_DEFAULT_FPS);
  assert.equal(defaultFps.sampling.stepSeconds, null);
  assert.equal(defaultFps.sampling.stepBeats, null);
  assert.equal(defaultFps.sampling.requestedFrames, 11);
  assert.equal(defaultFps.truncated, false);
  assert.equal(defaultFps.frames.length, 11);
  assert.equal(defaultFps.frames[0].seconds, 0);
  assert.equal(defaultFps.frames.at(-1).seconds, 1);

  // fps clamping: 0.2 -> 1, 200 -> 60.
  const lowFps = evaluatePreviewFrameData(
    { fromSeconds: 0, toSeconds: 2, fps: 0.2, include: ["timing"] },
    { chart },
  );
  assert.equal(lowFps.sampling.fps, PREVIEW_FRAME_DATA_MIN_FPS);
  assert.deepEqual(
    lowFps.frames.map((frame) => frame.seconds),
    [0, 1, 2],
  );
  assert.equal(lowFps.frames[0].lines, undefined);
  assert.equal(lowFps.frames[0].notes, undefined);

  const highFps = evaluatePreviewFrameData(
    { fromSeconds: 0, toSeconds: 2, fps: 200, include: ["timing"] },
    { chart },
  );
  assert.equal(highFps.sampling.fps, PREVIEW_FRAME_DATA_MAX_FPS);
  assert.equal(highFps.sampling.maxFrames, PREVIEW_FRAME_DATA_DEFAULT_MAX_FRAMES);
  assert.equal(highFps.sampling.requestedFrames, 121);
  assert.equal(highFps.frames.length, PREVIEW_FRAME_DATA_DEFAULT_MAX_FRAMES);
  assert.equal(highFps.truncated, true);

  // Explicit maxFrames > 240 clamps to 240 without allocating unbounded spans.
  const hugeSpan = evaluatePreviewFrameData(
    { fromSeconds: 0, toSeconds: 100_000, stepSeconds: 0.01, maxFrames: 9999, include: ["timing"] },
    { chart },
  );
  assert.equal(hugeSpan.sampling.maxFrames, PREVIEW_FRAME_DATA_MAX_FRAMES);
  assert.equal(hugeSpan.frames.length, PREVIEW_FRAME_DATA_MAX_FRAMES);
  assert.equal(hugeSpan.truncated, true);
  assert.equal(hugeSpan.sampling.requestedFrames, 10_000_001);

  // Extreme span with a valid minimum step caps requestedFrames to a finite JSON-safe integer.
  const extremeStep = evaluatePreviewFrameData(
    { fromSeconds: 0, toSeconds: 1e12, stepSeconds: 1e-6, maxFrames: 2, include: ["timing"] },
    { chart },
  );
  assert.equal(extremeStep.frames.length, 2);
  assert.equal(Number.isSafeInteger(extremeStep.sampling.requestedFrames), true);
  assert.equal(extremeStep.truncated, true);

  // Beat-range with stepBeats crosses the BPM change at beat 4 (120 -> 240 BPM).
  const byBeatStep = evaluatePreviewFrameData(
    { fromBeat: [3, 0, 1], toBeat: [5, 0, 1], stepBeats: [0, 1, 2], include: ["timing"] },
    { chart },
  );
  assert.equal(byBeatStep.sampling.stepBeats, 0.5);
  assert.deepEqual(
    byBeatStep.frames.map((frame) => ({
      beatValue: frame.beatValue,
      seconds: frame.seconds,
      bpm: frame.bpm,
    })),
    [
      { beatValue: 3, seconds: 1.5, bpm: 120 },
      { beatValue: 3.5, seconds: 1.75, bpm: 120 },
      { beatValue: 4, seconds: 2.0, bpm: 240 },
      { beatValue: 4.5, seconds: 2.125, bpm: 240 },
      { beatValue: 5, seconds: 2.25, bpm: 240 },
    ],
  );

  // Zero-length range returns exactly 1 frame and is not truncated.
  const zeroRange = evaluatePreviewFrameData(
    { fromBeat: 2, toBeat: 2, include: ["timing"] },
    { chart },
  );
  assert.equal(zeroRange.frames.length, 1);
  assert.equal(zeroRange.truncated, false);
  assert.equal(zeroRange.frames[0].seconds, 1);
});

test("filtering supports lineIndices, lineIds, combined intersection, empty arrays, and active events across layers 0..3 plus extended", () => {
  const { chart, ids } = buildFixtureChart();
  const chartWithExtraLayer = structuredClone(chart);
  // Layer 4 sits outside RPE's base layers 0..3 and must never leak into active events.
  chartWithExtraLayer.judgeLineList[0].eventLayers.push({
    moveXEvents: [ev([0, 0, 1], [4, 0, 1], 999, 999)],
  });

  const withEvents = evaluatePreviewFrameData(
    {
      seconds: 1.0,
      lineIndices: [0],
      include: ["lines", "notes", "events", "timing"],
    },
    { chart: chartWithExtraLayer },
  );
  const frame = withEvents.frames[0];
  assert.equal(frame.lines.length, 1);
  assert.ok(frame.notes.every((note) => note.lineIndex === 0));
  assert.ok(Array.isArray(frame.events) && frame.events.length > 0);
  // Layer 4 event (start=999) must NOT appear; only base layers 0..3 and "extended" are included.
  assert.equal(
    frame.events.some((event) => event.eventLayer === 4 || event.start === 999),
    false,
  );
  const moveX = frame.events.find(
    (event) => event.eventType === "moveXEvents" && event.eventLayer === 0,
  );
  assert.ok(moveX);
  assert.ok(Math.abs(moveX.value - 337.5) < 1e-9);
  const layer3MoveX = frame.events.find(
    (event) => event.eventType === "moveXEvents" && event.eventLayer === 3,
  );
  assert.ok(layer3MoveX);
  const colorEvent = frame.events.find(
    (event) => event.eventType === "colorEvents" && event.eventLayer === "extended",
  );
  assert.ok(colorEvent);
  assert.deepEqual(colorEvent.value, [127.5, 0, 127.5]);
  const textEvent = frame.events.find(
    (event) => event.eventType === "textEvents" && event.eventLayer === "extended",
  );
  assert.ok(textEvent);
  assert.equal(textEvent.value, "AB");

  // Filtering by lineIds alone.
  const byId = evaluatePreviewFrameData(
    { seconds: 1.0, visibleOnly: false, lineIds: [ids.ghostLine] },
    { chart },
  );
  assert.deepEqual(
    byId.frames[0].lines.map((line) => line.id),
    [ids.ghostLine],
  );
  assert.deepEqual(
    byId.frames[0].notes.map((note) => note.id),
    [ids.ghostNote],
  );

  // Conjunctive lineIndices + lineIds mismatch yields empty lists.
  const mismatch = evaluatePreviewFrameData(
    { seconds: 1.0, visibleOnly: false, lineIndices: [0], lineIds: [ids.ghostLine] },
    { chart },
  );
  assert.deepEqual(mismatch.frames[0].lines, []);
  assert.deepEqual(mismatch.frames[0].notes, []);

  // Explicit empty lineIndices matches no lines.
  const emptyFilter = evaluatePreviewFrameData(
    { seconds: 1.0, visibleOnly: false, lineIndices: [] },
    { chart },
  );
  assert.deepEqual(emptyFilter.frames[0].lines, []);
  assert.deepEqual(emptyFilter.frames[0].notes, []);

  // Excluding "timing" omits beat/beatValue/bpm while keeping seconds.
  const noTiming = evaluatePreviewFrameData({ seconds: 1.0, include: ["notes"] }, { chart });
  assert.equal(noTiming.frames[0].seconds, 1.0);
  assert.equal(noTiming.frames[0].beat, undefined);
  assert.equal(noTiming.frames[0].bpm, undefined);
  assert.equal(noTiming.frames[0].lines, undefined);
  assert.ok(Array.isArray(noTiming.frames[0].notes));
});

test("evaluatePreviewFrameData supports uncommitted previewId without mutating the live chart or scene cache", () => {
  const { chart, ids } = buildFixtureChart();
  const session = new EditorSession(chart);
  const sharedScene = createMemorySceneAdapter();
  const liveFingerprint = chartFingerprint(session.chart);

  const planned = previewChartTransaction(session, {
    label: "Preview new tap",
    notes: {
      insert: [
        {
          lineId: ids.mainLine,
          note: {
            type: 4,
            startTime: [2, 0, 1],
            endTime: [2, 0, 1],
            positionX: 300,
            above: 1,
            isFake: 0,
            speed: 1,
            size: 1,
            alpha: 255,
            visibleTime: 999999,
          },
        },
      ],
    },
  });
  assert.equal(planned.status, "previewed");
  assert.ok(planned.previewId);

  try {
    const liveData = evaluatePreviewFrameData(
      { beat: [2, 0, 1], lineIndices: [0] },
      { chart: session.chart, scene: sharedScene },
    );
    const previewData = evaluatePreviewFrameData(
      { beat: [2, 0, 1], lineIndices: [0], previewId: planned.previewId },
      { chart: session.chart, scene: sharedScene },
    );

    assert.equal(liveData.chartFingerprint, liveFingerprint);
    assert.notEqual(previewData.chartFingerprint, liveFingerprint);
    assert.equal(previewData.frames[0].notes.length, liveData.frames[0].notes.length + 1);
    assert.ok(
      previewData.frames[0].notes.some((note) => note.type === 4 && note.positionX === 300),
    );
    assert.equal(
      liveData.frames[0].notes.some((note) => note.type === 4 && note.positionX === 300),
      false,
    );

    // Re-sampling the live chart via the shared scene still shows only live notes.
    const liveAfter = evaluatePreviewFrameData(
      { beat: [2, 0, 1], lineIndices: [0] },
      { chart: session.chart, scene: sharedScene },
    );
    assert.equal(liveAfter.frames[0].notes.length, liveData.frames[0].notes.length);
  } finally {
    cancelPreviewTransaction(session, planned.previewId);
  }

  // Expired/cancelled previewId throws RangeError.
  assert.throws(
    () =>
      evaluatePreviewFrameData(
        { beat: [2, 0, 1], previewId: planned.previewId },
        { chart: session.chart },
      ),
    RangeError,
  );
});

test("normalizePreviewFrameDataRequest rejects malformed and contradictory requests with RangeError", () => {
  const invalidRequests = [
    null,
    "seconds",
    {},
    { seconds: Number.NaN },
    { seconds: 1, beat: 2 },
    { seconds: 1, fromSeconds: 0, toSeconds: 2 },
    { fromSeconds: 0 },
    { toSeconds: 2 },
    { fromBeat: 0 },
    { fromSeconds: 2, toSeconds: 1 },
    { fromBeat: [4, 0, 1], toBeat: [2, 0, 1] },
    { fromSeconds: 0, toBeat: 4 },
    { fromSeconds: 0, toSeconds: 2, fps: 10, stepSeconds: 0.2 },
    { fromSeconds: 0, toSeconds: 2, stepSeconds: 0.2, stepBeats: 0.5 },
    { fromSeconds: 0, toSeconds: 2, fps: 0 },
    { fromSeconds: 0, toSeconds: 2, fps: -5 },
    { fromSeconds: 0, toSeconds: 2, stepSeconds: 0 },
    { fromSeconds: 0, toSeconds: 2, stepBeats: [0, 0, 1] },
    { fromSeconds: 0, toSeconds: 2, maxFrames: 0 },
    { fromSeconds: 0, toSeconds: 2, maxFrames: 1.5 },
    { seconds: 1, visibleOnly: "yes" },
    { seconds: 1, include: [] },
    { seconds: 1, include: ["shaders"] },
    { seconds: 1, lineIndices: [-1] },
    { seconds: 1, lineIndices: "0" },
    { seconds: 1, lineIds: [""] },
    { seconds: 1, previewId: "   " },
    { fromSeconds: -1e308, toSeconds: 1e308 },
  ];
  for (const bad of invalidRequests) {
    assert.throws(
      () => normalizePreviewFrameDataRequest(bad),
      RangeError,
      `expected RangeError for ${JSON.stringify(bad)}`,
    );
  }
});

test("public preview.frameData facade validates requests, forwards to host, freezes output, and handles unavailability", async () => {
  const { chart } = buildFixtureChart();
  let receivedSpec = null;
  const dispose = connectPreviewApi({
    snapshot: () => null,
    subscribe: () => () => {},
    frame: async () => {
      throw new Error("unused");
    },
    frameData: async (spec) => {
      receivedSpec = spec;
      return evaluatePreviewFrameData(spec, { chart });
    },
  });
  try {
    const ok = await preview.frameData({ beat: [2, 0, 1], include: ["lines", "timing"] });
    assert.equal(ok.ok, true);
    assert.equal(receivedSpec.mode, "single");
    assert.deepEqual(receivedSpec.beat, [2, 0, 1]);
    assert.equal(ok.value.frames.length, 1);
    assert.equal(Object.isFrozen(ok.value), true);
    assert.equal(Object.isFrozen(ok.value.frames[0]), true);

    // Invalid input fails before reaching host.
    receivedSpec = null;
    const invalidRes = await preview.frameData({ seconds: 1, beat: 2 });
    assert.equal(invalidRes.ok, false);
    assert.equal(invalidRes.error.code, "invalid_request");
    assert.equal(receivedSpec, null);

    // Unknown previewId maps to invalid_request.
    const unknownPreview = await preview.frameData({ seconds: 1, previewId: "missing-preview" });
    assert.equal(unknownPreview.ok, false);
    assert.equal(unknownPreview.error.code, "invalid_request");
  } finally {
    dispose();
  }

  const disconnected = await preview.frameData({ seconds: 1 });
  assert.equal(disconnected.ok, false);
  assert.equal(disconnected.error.code, "unavailable");
});

test("codeCellAdapter handles cell.frameData consent, document checks, validation, abort, and evaluation", async () => {
  const { chart } = buildFixtureChart();
  const revisions = Object.freeze({
    chartFingerprint: chartFingerprint(chart),
    diskSnapshot: null,
    generation: 1,
  });
  const state = () => ({ revisions });

  const disabledAdapter = createCodeCellAdapter({
    state,
    enabled: () => false,
    frameData: async (spec) => evaluatePreviewFrameData(spec, { chart }),
  });
  const disabled = await disabledAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1 },
  });
  assert.equal(disabled.ok, false);
  assert.equal(disabled.error.code, "disabled");

  const noDocAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => false,
    frameData: async (spec) => evaluatePreviewFrameData(spec, { chart }),
  });
  const noDoc = await noDocAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1 },
  });
  assert.equal(noDoc.ok, false);
  assert.equal(noDoc.error.code, "unavailable");

  const liveAdapter = createCodeCellAdapter({
    state,
    hasDocument: () => true,
    frameData: async (spec, signal) => evaluatePreviewFrameData(spec, { chart, signal }),
  });

  const ok = await liveAdapter.handle({
    method: "cell.frameData",
    params: { fromSeconds: 0, toSeconds: 0.5, fps: 10 },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.frames.length, 6);

  const bad = await liveAdapter.handle({
    method: "cell.frameData",
    params: { fromSeconds: 2, toSeconds: 1 },
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, "invalid_request");

  const missingPreview = await liveAdapter.handle({
    method: "cell.frameData",
    params: { seconds: 1, previewId: "missing" },
  });
  assert.equal(missingPreview.ok, false);
  assert.equal(missingPreview.error.code, "invalid_request");

  const controller = new AbortController();
  controller.abort();
  const cancelled = await liveAdapter.handle(
    { method: "cell.frameData", params: { seconds: 1 } },
    controller.signal,
  );
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.error.code, "cancelled");
});
