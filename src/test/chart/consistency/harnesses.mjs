/**
 * Pure-Node DOM-free test harnesses for Preview, paused frame loops, statusbar
 * presenters, timeline drawing/ghost passes, hit effects, and multi-anomaly charts.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { t } from "../../../i18n/index.ts";
import { createEvent } from "../../../core/global/chart/chart.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { createProgressState } from "../../../frontend/chrome/transport/chartProgressState.ts";
import {
  EditorChartInfoPresenter,
  getChartInfoRows,
} from "../../../frontend/chrome/statusbar/chartInfoPresenter.ts";
import { createNotesInspectorState } from "../../../frontend/screens/editor/inspector/notes/model.ts";
import {
  createEditorFrameRunner,
  createEditorFrameState,
} from "../../../frontend/screens/editor/workspace/runtime/frame/frame.ts";
import { TimelineCache } from "../../../frontend/screens/editor/workspace/timeline/drawing/timelineCache.ts";
import { drawCurveGhost } from "../../../frontend/screens/editor/workspace/timeline/notes/curveGhostDrawing.ts";
import { drawMultiLineNotes } from "../../../frontend/screens/editor/workspace/timeline/notes/noteDrawing.ts";

const previewAssetHooks = registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.includes("/noiseField/")) {
      if (url.endsWith("?raw") || url.endsWith(".png")) {
        return { format: "module", shortCircuit: true, source: 'export default "";' };
      }
      if (url.endsWith(".json") && context.importAttributes?.type !== "json") {
        const text = fs.readFileSync(fileURLToPath(url), "utf8");
        return { format: "module", shortCircuit: true, source: `export default ${text};` };
      }
    }
    return nextLoad(url, context);
  },
});

let Preview;
try {
  ({ Preview } =
    await import("../../../frontend/screens/editor/workspace/preview/scene/preview.ts"));
} finally {
  previewAssetHooks.deregister();
}
import {
  IS_FAKE_MATRIX,
  LEGACY_V1_NOISE_SETTINGS,
  appendNoteToLines,
  assertLinePassAfterNotes,
  indexRange,
  makeLineWithNotes,
  makeMultiLineBatchChart,
  makeNoiseLineWithResidualNotes,
  makeNote,
  makeSimpleChart,
} from "./helpers.mjs";

/** Create a minimal fake HTMLCanvasElement with a Proxy 2D context (WebGL2 disabled cleanly). */
export function createFakeCanvas(width = 960, height = 540) {
  const ctx2d = new Proxy(
    {
      canvas: null,
      font: "",
      fillStyle: "",
      strokeStyle: "",
      globalAlpha: 1,
      lineWidth: 1,
      textAlign: "left",
      textBaseline: "alphabetic",
      filter: "none",
      measureText: (text) => ({ width: String(text).length * 8 }),
      createLinearGradient: () => ({ addColorStop() {} }),
    },
    {
      get(target, prop) {
        if (prop in target) {
          return target[prop];
        }
        return () => {};
      },
    },
  );
  const canvas = {
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    style: {},
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width,
      height,
      right: width,
      bottom: height,
    }),
    getContext: (kind) => (kind === "2d" ? ctx2d : null),
    addEventListener() {},
    removeEventListener() {},
  };
  ctx2d.canvas = canvas;
  return canvas;
}

/** Create a minimal fake PreviewDisplay surface for pure-Node `Preview` runs. */
export function createFakeDisplay() {
  return {
    kind: "dedicated",
    setViewportClip() {},
    setPrimaryOpacity() {},
    setNoteBatchOpacity() {},
    setShaderVisible() {},
    setShaderOpacity() {},
    setOverlayOpacity() {},
    setOverlayVisible() {},
    dispose() {},
  };
}

/**
 * Temporarily install minimal `document` and `getComputedStyle` globals for running
 * real `Preview` instances in Node, restoring (or deleting) previous globals cleanly
 * for both synchronous and Promise-returning callbacks.
 */
export function withFakePreviewDom(run) {
  const hadDoc = Object.hasOwn(globalThis, "document");
  const hadStyle = Object.hasOwn(globalThis, "getComputedStyle");
  const prevDoc = globalThis.document;
  const prevStyle = globalThis.getComputedStyle;
  globalThis.document = {
    documentElement: {},
    createElement: () => createFakeCanvas(),
  };
  globalThis.getComputedStyle = () => ({
    getPropertyValue: () => "#ffffff",
  });
  const restore = () => {
    if (hadDoc) {
      globalThis.document = prevDoc;
    } else {
      delete globalThis.document;
    }
    if (hadStyle) {
      globalThis.getComputedStyle = prevStyle;
    } else {
      delete globalThis.getComputedStyle;
    }
  };
  try {
    const result = run({ createFakeCanvas, createFakeDisplay });
    if (result && typeof result.then === "function") {
      return result.finally(restore);
    }
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

/**
 * Construct a real `Preview` configured for Node execution with `visible = true`
 * and `invalidate` assigned so the 12-line / 6,000-object compile budget is active.
 */
export function createConfiguredPreview(onInvalidate = () => {}) {
  const canvas = createFakeCanvas(960, 540);
  const preview = new Preview(canvas, {
    noteBatch: createFakeCanvas(960, 540),
    shader: null,
    overlay: null,
    display: createFakeDisplay(),
  });
  preview.visible = true;
  preview.applyShaders = false;
  preview.showHitEffects = false;
  preview.frameMeasurement = { width: 960, height: 540 };
  preview.invalidate = onInvalidate;
  return preview;
}

/**
 * Wire a real `Preview` into `createEditorFrameRunner` while paused (`audio.playing === false`)
 * to verify paused deferred-compile continuation and clean termination.
 */
export function createPausedFrameHarness({
  chart,
  tempo,
  preview,
  sessionRevision = 0,
  changedLineIndexes,
  chartSeconds = 0,
}) {
  const state = createEditorFrameState();
  const progress = createProgressState();
  const notes = createNotesInspectorState();
  const session = {
    chart,
    lineIndex: 0,
    targetLineIndices: [0],
    selection: new Set(),
    selectionRevision: 0,
    selectionProjectionRevision: 0,
    multiLineActive: false,
    multiLineMode: "notes",
    multiLineSelection: new Map(),
    contentRevision: sessionRevision,
    lastChangedLineIndexes: changedLineIndexes,
    lastNoteChangeHints: undefined,
    editSeconds: 0,
    history: { contentRevision: sessionRevision, dirty: false },
  };
  const scheduled = [];
  const audio = {
    playing: false,
    time: chartSeconds,
    rate: 1,
    duration: 60,
    awaitingOutput: false,
    update() {},
    pause() {},
  };
  const timeline = {
    renderRevision: 0,
    selectionOverlayRevision: 0,
    rectangleSelection: () => null,
    sweepSelection: () => null,
    notesCanvas: { clientWidth: 800 },
    autoScroll() {},
    draw() {},
    drawPlayhead() {},
    getSession: () => session,
    getPreviewSession: () => null,
    getPreviewChart: () => null,
    movedNote: (note) => note,
    gestures: {
      drag: null,
      cursor: null,
      eventInteraction: { drag: null },
      previewMarquee: null,
      previewRefresh() {},
    },
    viewport: {
      origin: 0,
      setOrigin() {
        return false;
      },
      setPlaybackActive() {},
      beatsPerPixel: () => 0.01,
      panelCount: () => 1,
      visiblePanelRange: () => [0, 1],
      positionAt: () => 0,
      snappedBeat: () => [0, 0, 1],
    },
  };
  let wakes = 0;
  const invalidate = () => {
    state.dirty = true;
    wakes += 1;
  };
  preview.invalidate = invalidate;

  let overlayDraws = 0;
  const runFrame = createEditorFrameRunner({
    state,
    visibility: {
      atHome: () => false,
      hasDocument: () => true,
      documentHidden: () => false,
      windowFocused: () => true,
    },
    clock: {
      audio,
      timeline,
      lineSwitcher: { draw() {} },
      editClock: { advance() {}, seconds: 0 },
      hitSounds: { tick() {} },
      session: () => session,
      tempo: () => tempo,
      chartSeconds: () => audio.time,
      drawnSeconds: (seconds) => seconds,
      invalidate,
    },
    drawing: {
      audio,
      playbackPending: () => false,
      timeline,
      batchControls: { active: false, sync() {}, follow() {} },
      lineSwitcher: { active: false },
      multiEdit: { drawTimeline() {} },
      selectionOverlay: {
        draw() {
          overlayDraws += 1;
        },
      },
      timelineOverview: { draw() {} },
      renderTimelineMarkers() {},
      trajectoryPanel: { active: false, tick: () => null },
      audioAnalysis: { draw() {} },
      realtimePreview: preview,
      playheadSeconds: () => audio.time,
      offsetSeconds: () => 0,
      updateLineInfo() {},
      completeFirstRender() {},
      authoringRegionVisible: () => true,
    },
    readouts: {
      notes,
      audio,
      playheadAudioSeconds: () => audio.time,
      editClock: { format: () => "00:00" },
      chartInfoVisible: () => false,
      chartInfoPresenter: () => undefined,
      chartSeconds: () => audio.time,
      timeline,
      progress,
    },
    autosave: {
      clock: { tick() {} },
      session: () => session,
      lastDraftDocument: () => session.chart,
      enabled: () => false,
      seconds: () => 0,
    },
    metrics: { record() {} },
    contentRefreshRate: () => 60,
    schedule: (continuous, hidden, playing) => {
      scheduled.push({ continuous, hidden, playing });
    },
  });
  return {
    state,
    session,
    audio,
    timeline,
    runFrame,
    scheduled,
    getWakes: () => wakes,
    getOverlayDraws: () => overlayDraws,
    invalidate,
  };
}

/**
 * Build the canonical 6-line multi-anomaly chart fixture covering F7, F8, F9, F10
 * simultaneously on one deterministic 120 BPM chart (0.5 s/beat, offset = 0).
 */
export function makeMultiAnomalyChart(options = {}) {
  const vt = options.visibleTime;
  const noteExtra = vt === undefined ? {} : { visibleTime: vt };

  // Line 0: Standard — Range & Hold Anomalies
  const normalTap = makeNote(1, [1, 0, 1], [1, 0, 1], noteExtra);
  const invertedTap = makeNote(1, [2, 0, 1], [0, 1, 2], noteExtra);
  const invertedDrag = makeNote(4, [3, 0, 1], [1, 0, 1], noteExtra);
  const invertedFlick = makeNote(3, [4, 0, 1], [2, 0, 1], noteExtra);
  const staleTap = makeNote(1, [5, 0, 1], [50, 0, 1], noteExtra);
  const normalHold = makeNote(2, [6, 0, 1], [8, 0, 1], noteExtra);
  const zeroHold = makeNote(2, [9, 0, 1], [9, 0, 1], noteExtra);
  const reversedHold = makeNote(2, [10, 0, 1], [7, 0, 1], noteExtra);
  const partnerAtReversedBeat = makeNote(1, [10, 0, 1], [10, 0, 1], noteExtra);
  const line0 = makeLineWithNotes("Standard Range Anomalies", [
    normalTap,
    invertedTap,
    invertedDrag,
    invertedFlick,
    staleTap,
    normalHold,
    zeroHold,
    reversedHold,
    partnerAtReversedBeat,
  ]);

  // Line 1: Full 11-value isFake matrix + positive Holds ("0" vs "1") + fake partner at beat 9
  const fakeMatrixNotes = IS_FAKE_MATRIX.map((entry, idx) =>
    makeNote(1, [12 + idx, 0, 1], [12 + idx, 0, 1], { ...noteExtra, isFake: entry.value }),
  );
  const holdStringZeroFake = makeNote(2, [23, 0, 1], [25, 0, 1], { ...noteExtra, isFake: "0" });
  const holdStringOneFake = makeNote(2, [26, 0, 1], [28, 0, 1], { ...noteExtra, isFake: "1" });
  const fakePartnerAtZeroHoldBeat = makeNote(1, [9, 0, 1], [9, 0, 1], {
    ...noteExtra,
    isFake: 1,
  });
  const line1 = makeLineWithNotes("Full isFake Matrix", [
    ...fakeMatrixNotes,
    holdStringZeroFake,
    holdStringOneFake,
    fakePartnerAtZeroHoldBeat,
  ]);

  // Line 2: Valid v2 Noise Line (normal) with residual notes (beat 1 matches normalTap!)
  const noise2Tap = makeNote(1, [1, 0, 1], [1, 0, 1], noteExtra);
  const noise2Hold = makeNote(2, [6, 0, 1], [8, 0, 1], noteExtra);
  const noise2ReversedHold = makeNote(2, [11, 0, 1], [9, 0, 1], noteExtra);
  const line2 = makeNoiseLineWithResidualNotes(
    "normal",
    [noise2Tap, noise2Hold, noise2ReversedHold],
    "Valid v2 Noise Normal",
  );

  // Line 3: Valid v2 Noise Line (inverted) with residual Tap at beat 2
  const noise3Tap = makeNote(1, [2, 0, 1], [2, 0, 1], noteExtra);
  const line3 = makeNoiseLineWithResidualNotes("inverted", [noise3Tap], "Valid v2 Noise Inverted");

  // Line 4: Legacy v1 Noise Line (ordinary playable line!)
  const v1Tap = makeNote(1, [29, 0, 1], [29, 0, 1], noteExtra);
  const line4 = makeLineWithNotes("Legacy v1 Noise", [v1Tap], {
    _reduxNoiseLine: structuredClone(LEGACY_V1_NOISE_SETTINGS),
  });

  // Line 5: Malformed v2 Noise Line (missing area -> ordinary playable line!)
  const malformedV2Tap = makeNote(1, [30, 0, 1], [30, 0, 1], noteExtra);
  const line5 = makeLineWithNotes("Malformed v2 Noise", [malformedV2Tap], {
    _reduxNoiseLine: { version: 2, invert: false },
  });

  const chart = makeSimpleChart([line0, line1, line2, line3, line4, line5], 120, {
    META: {
      name: "Multi Anomaly Consistency Fixture",
      charter: "Consistency Tester",
      composer: "RPE Suite",
      level: "IN Lv.15",
      background: "bg.png",
      song: "song.ogg",
      offset: 0,
      numOfNotes: 999,
    },
  });
  const tempo = new TempoMap(chart.BPMList);
  return {
    chart,
    tempo,
    refs: {
      normalTap,
      invertedTap,
      invertedDrag,
      invertedFlick,
      staleTap,
      normalHold,
      zeroHold,
      reversedHold,
      partnerAtReversedBeat,
      fakeMatrixNotes,
      holdStringZeroFake,
      holdStringOneFake,
      fakePartnerAtZeroHoldBeat,
      noise2Tap,
      noise2Hold,
      noise2ReversedHold,
      noise3Tap,
      v1Tap,
      malformedV2Tap,
    },
  };
}

/** Read published statusbar chart-info items into a Map keyed by item `key`. */
export function readStatusBarMap() {
  const rows = getChartInfoRows();
  assert.equal(rows.length, 1, "Expected exactly one statusbar chart info row");
  return new Map(rows[0].items.map((item) => [item.key, item.text]));
}

/** Assert all 5 statusbar count labels locale-independently using `t(...)`. */
export function assertStatusBarCounts({ notes, events, lines, totalNotes, totalEvents }) {
  const items = readStatusBarMap();
  assert.equal(items.get("notes"), t("chrome.statusBar.notes", { count: notes }));
  assert.equal(items.get("events"), t("chrome.statusBar.events", { count: events }));
  assert.equal(items.get("lines"), t("chrome.statusBar.lines", { count: lines }));
  assert.equal(items.get("totalNotes"), t("chrome.statusBar.totalNotes", { count: totalNotes }));
  assert.equal(items.get("totalEvents"), t("chrome.statusBar.totalEvents", { count: totalEvents }));
}

/** Run a callback with a fresh `EditorChartInfoPresenter`, disposing unconditionally in `finally`. */
export async function withStatusBarPresenter(run) {
  const presenter = new EditorChartInfoPresenter();
  try {
    return await run(presenter);
  } finally {
    presenter.dispose();
  }
}

/** Create a recording 2D canvas context capturing drawing ops and `fillStyle` on `fillRect`. */
export function recordingContext() {
  const calls = [];
  const ctx = {
    calls,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    globalAlpha: 1,
    filter: "none",
    font: "",
    textAlign: "left",
    save() {
      calls.push({ name: "save", args: [] });
    },
    restore() {
      calls.push({ name: "restore", args: [] });
    },
    beginPath() {
      calls.push({ name: "beginPath", args: [] });
    },
    moveTo(...args) {
      calls.push({ name: "moveTo", args });
    },
    lineTo(...args) {
      calls.push({ name: "lineTo", args });
    },
    stroke() {
      calls.push({ name: "stroke", args: [] });
    },
    setLineDash(...args) {
      calls.push({ name: "setLineDash", args });
    },
    fillRect(...args) {
      calls.push({ name: "fillRect", args, fillStyle: ctx.fillStyle });
    },
    strokeRect(...args) {
      calls.push({ name: "strokeRect", args, strokeStyle: ctx.strokeStyle });
    },
    fillText(...args) {
      calls.push({ name: "fillText", args });
    },
    translate(...args) {
      calls.push({ name: "translate", args });
    },
    rotate(...args) {
      calls.push({ name: "rotate", args });
    },
    transform(...args) {
      calls.push({ name: "transform", args });
    },
  };
  return ctx;
}

/** Standard mock timeline palette shared by `drawCurveGhost` and `drawMultiLineNotes`. */
export const MOCK_TIMELINE_PALETTE = Object.freeze({
  surface: "#000000",
  bottomValue: "#ffffff",
  noteTap: "#111111",
  noteHold: "#222222",
  noteFlick: "#333333",
  noteDrag: "#444444",
  noteFallback: "#555555",
  selectionHighlightStroke: "#00ff00",
  remoteSelectionHighlight: "#0088ff",
  overlayInvalidFill: "rgba(255,0,0,0.45)",
});

/** Build a mock `TimelineCurveGhostReceiver` for `drawCurveGhost.call(receiver, ctx)`. */
export function ghostReceiver(notes, skin) {
  return {
    gestures: { curveGhost: () => notes },
    cache: { palette: () => MOCK_TIMELINE_PALETTE },
    appearance: { skin },
    viewport: {
      noteHorizontal: (x) => 200 + (x ?? 0),
      noteWidth: () => 60,
      clampNoteHorizontal: (horizontal) => horizontal,
      vertical: (beat) => 1000 - beat * 100,
    },
  };
}

/**
 * Build a pure-Node receiver for `drawMultiLineNotes.call(receiver, ctx, width, height)`
 * capturing drawn heads, drawn holds, and invalid-range overlays.
 */
export function makeMultiLineDrawingReceiver(chart, tempo, options = {}) {
  const bottomBeat = options.bottomBeat ?? 0;
  const topBeat = options.topBeat ?? 30;
  const targetLineIndices = options.targetLineIndices ?? [0];
  const lineIndex = options.lineIndex ?? targetLineIndices[0] ?? 0;
  const selection = options.selection ?? new Set();
  const drag = options.drag ?? null;
  const cache = new TimelineCache();
  cache.palette = () => MOCK_TIMELINE_PALETTE;
  const drawnHeads = [];
  const drawnHolds = [];
  const session = {
    chart,
    lineIndex,
    targetLineIndices,
    multiLineActive: true,
    multiLineMode: "notes",
    notesMode: "multi_merged",
    contentRevision: options.contentRevision ?? 1,
    selection,
    multiLineSelection: new Map([[lineIndex, selection]]),
  };
  const receiver = {
    getSession: () => session,
    cache,
    gestures: {
      overlapMenuOpen: false,
      drag,
      preview: false,
      isNoteOverlapHovered: () => false,
    },
    appearance: {
      noteOpacity: 1,
      skin: null,
      multiLineNonCurrentOpacity: 1,
      overlapThreshold: 0.001,
      multiLineNoteLineNumbers: false,
    },
    viewport: {
      tempo,
      origin: bottomBeat,
      judgementOffset: 40,
      gridCount: options.gridCount ?? 4,
      panelCount: () => 1,
      visiblePanelRange: () => [0, 0],
      noteFactorForLine: () => 1,
      noteBeatRangeForLine: () => [bottomBeat, topBeat],
      scaleForArea: () => 100,
      notePanelProjectionForLine: () => ({
        horizontal: (x) => 200 + (x ?? 0),
        clamp: (horizontal) => horizontal,
      }),
      noteWidth: () => 60,
    },
    noteBatch: {
      addHold(_skin, _hl, x, vertical, _x2, endVertical, width) {
        drawnHolds.push({ x, vertical, endVertical, width });
        return true;
      },
      addHead(_skin, type, _hl, x, vertical, width) {
        drawnHeads.push({ type, x, vertical, width });
        return true;
      },
    },
    noteSolidBatch: {
      addHold: () => false,
      addHead: () => false,
    },
    movedNote: options.movedNote ?? ((note) => note),
    remoteSelectedNoteIds: new Set(),
  };
  return { receiver, cache, drawnHeads, drawnHolds };
}

/** Run one `drawMultiLineNotes` pass over `chart` and return its cache, recording ctx, and drawn counts. */
export function drawMultiLinePass(chart, tempo, options = {}) {
  const result = makeMultiLineDrawingReceiver(chart, tempo, options);
  const ctx = recordingContext();
  drawMultiLineNotes.call(result.receiver, ctx, 400, 800);
  return { ...result, ctx };
}

/** Build a `PreviewHitEffectSurface` and `PreviewFrame` for `drawHitEffects(surface, frame)`. */
export function makeHitEffectSurfaceAndFrame(scene, options = {}) {
  const pictures = [];
  const bursts = [];
  const surface = {
    skin: {
      particleFrameCount: 4,
      hitFxDuration: options.hitFxDuration ?? 0.4,
      tinted: (name) => name,
    },
    noteSize: 1,
    hitEffectScale: 1,
    effectsSince: options.effectsSince ?? 0,
    showHitParticles: options.showHitParticles ?? false,
    defaultParticleColor: [255, 255, 255],
    hitStateCache: new Map(),
  };
  const makeFrame = (seconds, effectTime, nextScene = scene) => ({
    context: {
      drawImage: (...args) => pictures.push(args),
      fillRect: (...args) => bursts.push(args),
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      globalAlpha: 1,
      fillStyle: "",
    },
    scene: nextScene,
    order: nextScene.order,
    seconds,
    effectTime,
    width: 200,
    height: 200,
    scale: 1,
    scaleX: 1,
    scaleY: 1,
  });
  return { surface, makeFrame, pictures, bursts };
}

/** Helper to attach a constant-offset `moveXEvents` track onto `line` (returning a fresh line). */
export function withMoveX(line, xValue) {
  const baseLayer = line.eventLayers?.[0] ?? {};
  return {
    ...line,
    eventLayers: [
      {
        ...baseLayer,
        moveXEvents: [createEvent(xValue, xValue, [0, 0, 1], [100, 0, 1])],
      },
      ...(line.eventLayers?.slice(1) ?? []),
    ],
  };
}

/** Count `fillRect` calls painted with `MOCK_TIMELINE_PALETTE.overlayInvalidFill`. */
export function countInvalidOverlays(ctx) {
  return ctx.calls.filter(
    (call) =>
      call.name === "fillRect" && call.fillStyle === MOCK_TIMELINE_PALETTE.overlayInvalidFill,
  ).length;
}

/** Run `drawCurveGhost` with a recording skin and return head, hold, and total draw counts. */
export function countGhostDraws(notes) {
  let heads = 0;
  let holds = 0;
  drawCurveGhost.call(
    ghostReceiver(notes, {
      head: () => {
        heads += 1;
        return true;
      },
      hold: () => {
        holds += 1;
        return true;
      },
    }),
    recordingContext(),
  );
  return { heads, holds, total: heads + holds };
}

/** Run a budgeted `Preview.draw` batch-append edit on `lineCount` lines and return frame count & completion count. */
export function runPreviewBatchConvergence(lineCount) {
  return withFakePreviewDom(() => {
    const { chart, tempo } = makeMultiLineBatchChart(lineCount, 1);
    const preview = createConfiguredPreview();
    preview.draw(chart, tempo, 0, 0);
    const { nextChart, changedLineIndexes } = appendNoteToLines(chart, indexRange(lineCount), 30);
    let frames = 0;
    do {
      preview.draw(nextChart, tempo, 0, 0, new Map(), { changedLineIndexes });
      frames += 1;
    } while (preview.scene.hasDeferredCompile && frames < 10);
    return { frames, completionCount: preview.completionTimes.length };
  });
}

/** Verify deferred `zOrder = 2000` on `targetIndex` of a 15-line batch edit updates `preview.passes`. */
export function assertDeferredZOrderPasses(targetIndex) {
  withFakePreviewDom(() => {
    const { chart, tempo } = makeMultiLineBatchChart(15, 1);
    const preview = createConfiguredPreview();
    preview.draw(chart, tempo, 0, 0);
    const nextLines = chart.judgeLineList.map((line, idx) => {
      const app = { ...line, notes: [...line.notes, makeNote(1, 30 + idx)] };
      return idx === targetIndex ? { ...app, zOrder: 2000 } : app;
    });
    const nextChart = { ...chart, judgeLineList: nextLines };
    const changed = indexRange(15);
    preview.draw(nextChart, tempo, 0, 0, new Map(), { changedLineIndexes: changed });
    assert.equal(preview.scene.hasDeferredCompile, true);
    preview.draw(nextChart, tempo, 0, 0, new Map(), { changedLineIndexes: changed });
    assert.equal(preview.scene.hasDeferredCompile, false);
    assertLinePassAfterNotes(preview.passes, targetIndex, `target=${targetIndex}`);
  });
}

/** Run a callback inside `withFakePreviewDom` with a primed 15-line Preview and a 15-line batch edit ready. */
export function withDeferred15LinePreview(run) {
  return withFakePreviewDom(() => {
    const { chart, tempo } = makeMultiLineBatchChart(15, 1);
    const preview = createConfiguredPreview();
    preview.draw(chart, tempo, 0, 0);
    const { nextChart, changedLineIndexes } = appendNoteToLines(chart, indexRange(15), 20);
    return run({ preview, tempo, nextChart, changedLineIndexes });
  });
}
