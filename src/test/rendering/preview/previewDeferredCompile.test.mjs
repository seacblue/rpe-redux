/**
 * End-to-end deferred-compile regression suite covering `SceneRuntime`,
 * `PreviewSceneCollections`, `Preview`, `createEditorFrameRunner`, and
 * `createEditorFrameRuntime` across paused, high-density, low-Hz playback,
 * topology, lifecycle, and noise-line transitions.
 */
/* eslint-disable max-lines -- this integration matrix intentionally keeps all deferred-frame cases together. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve: (s, ctx, next) => next(s.endsWith("?raw") ? s.slice(0, -4) : s, ctx),
  load: (url, ctx, next) => {
    const mod = (source) => ({ format: "module", shortCircuit: true, source });
    return url.endsWith("/noiseField/config.json")
      ? mod(`export default ${readFileSync(fileURLToPath(url), "utf8")};`)
      : url.endsWith(".glsl")
        ? mod(`export default ${JSON.stringify(readFileSync(fileURLToPath(url), "utf8"))};`)
        : url.endsWith(".png")
          ? mod(`export default ${JSON.stringify(url)};`)
          : next(url, ctx);
  },
});

import { EditorSession } from "../../../core/edit/session/session.ts";
import { applyChartTransaction } from "../../../core/edit/transaction/preview.ts";
import {
  createChart,
  createEvent,
  createLine,
  createNote,
} from "../../../core/global/chart/chart.ts";
import { NOISE_LINE_FIELD } from "../../../core/global/chart/noise/noiseLineSettings.ts";
import { scoreAt } from "../../../core/global/chart/runtime/gameScoring.ts";
import { SceneRuntime } from "../../../core/global/chart/runtime/scene.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { createValue } from "../../../core/state/values.ts";
import { createProgressState } from "../../../frontend/chrome/transport/chartProgressState.ts";
import { invalidateCanvasPalette } from "../../../frontend/screens/editor/canvas/palette.ts";
import { linePasses } from "../../../frontend/screens/editor/workspace/preview/drawing/previewLines.ts";
import { PreviewSceneCollections } from "../../../frontend/screens/editor/workspace/preview/scene/sceneCollections.ts";
import {
  createEditorFrameRunner,
  createEditorFrameState,
} from "../../../frontend/screens/editor/workspace/runtime/frame/frame.ts";
import { createEditorFrameRuntime } from "../../../frontend/screens/editor/workspace/runtime/frame/frameRuntime.ts";

const { Preview } =
  await import("../../../frontend/screens/editor/workspace/preview/scene/preview.ts");

const noop = () => {};
const [zero, one, falsy, truthy, nil] = [() => 0, () => 1, () => false, () => true, () => null];
const [drawObj, eq, is] = [{ draw: noop }, assert.deepEqual, assert.equal];
const waitMs = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const fillMap = (names, value = noop) =>
  Object.fromEntries(names.split(" ").map((n) => [n, value]));
const kv = (s) => Object.fromEntries(s.split(",").map((p) => p.split("=")));
const bpmTempo = (bpm = 60) => new TempoMap([{ bpm, startTime: [0, 0, 1] }]);

const CTX_BASE = {
  ...fillMap(
    "setTransform resetTransform clearRect fillRect strokeRect save restore translate rotate scale transform beginPath closePath moveTo lineTo arc rect clip fill stroke drawImage fillText strokeText setLineDash",
  ),
  ...fillMap("globalAlpha lineWidth", 1),
  ...fillMap("fillStyle strokeStyle", "#000"),
  ...kv(
    "globalCompositeOperation=source-over,font=12px sans-serif,textAlign=center,textBaseline=middle,shadowColor=transparent",
  ),
  canvas: null,
  shadowBlur: 0,
  measureText: () => ({ width: 10 }),
};
const DISPLAY_STUB = {
  kind: "dedicated",
  ...fillMap(
    "setViewportClip setPrimaryOpacity setNoteBatchOpacity setShaderVisible setShaderOpacity setOverlayOpacity setOverlayVisible dispose",
  ),
};
const GLOBAL_KEYS =
  "document getComputedStyle window Path2D requestAnimationFrame cancelAnimationFrame".split(" ");
const CANVAS_SIZE = { width: 800, height: 450, clientWidth: 800, clientHeight: 450 };
const CANVAS_RECT = { left: 0, top: 0, right: 800, bottom: 450, width: 800, height: 450 };
const PREVIEW_DEFAULTS = {
  visible: true,
  ...fillMap("applyShaders backgroundEnabled showGameUI showHitEffects", false),
  frameMeasurement: { width: 800, height: 450 },
};
const VISIBILITY_STUB = {
  ...fillMap("atHome documentHidden", falsy),
  ...fillMap("hasDocument windowFocused", truthy),
};
const VIEWPORT_STUB = {
  ...fillMap("setOrigin setPlaybackActive"),
  ...fillMap("beatsPerPixel panelCount", one),
  ...fillMap("positionAt snappedBeat", zero),
  origin: 0,
  visiblePanelRange: () => [0, 1],
};
const DRAWING_BASE = {
  ...fillMap("updateLineInfo completeFirstRender renderTimelineMarkers"),
  ...fillMap("selectionOverlay timelineOverview audioAnalysis", drawObj),
  playbackPending: falsy,
  batchControls: { active: false, sync: noop, follow: noop },
  lineSwitcher: { active: false },
  multiEdit: { drawTimeline: noop },
  trajectoryPanel: { active: false, tick: nil },
  playheadSeconds: zero,
  offsetSeconds: zero,
  authoringRegionVisible: truthy,
};
const [B0, B16, BUDGET] = [[0, 0, 1], [16, 0, 1], { maxLines: 12, maxObjects: 6_000 }];
const pt = (v) => ({ x: v, y: v });
const NOISE_AREA = {
  bottomLeft: pt(-0.5),
  topRight: pt(0.5),
  appearTime: B0,
  disappearTime: B16,
  activeIntervals: [{ startTime: B0, endTime: B16 }],
};
const EMPTY_PASSES = [
  { kind: "hold", depth: 999 },
  { kind: "note", depth: 1000 },
];
const makeValidNoiseLineSettings = (o) => ({ version: 2, invert: false, area: NOISE_AREA, ...o });

/** Build a minimal 2D canvas stub usable by `Preview` in Node.js tests. */
function fakeCanvas() {
  const ctx = { ...CTX_BASE };
  const canvas = {
    ...CANVAS_SIZE,
    style: {},
    getContext: (k) => (k === "2d" ? ctx : null),
    getBoundingClientRect: () => CANVAS_RECT,
  };
  return ((ctx.canvas = canvas), canvas);
}

/** Build a chart with `count` lines each containing `notes` notes. */
function makeMultiLineChart(count, notes = 1, offset = 1, step = 0.01, lineStep = 1) {
  const chart = { ...createChart(), BPMList: [{ bpm: 60, startTime: B0 }] };
  const mkN = (i) =>
    Array.from({ length: notes }, (_u, j) => createNote(1, offset + i * lineStep + j * step, 0));
  chart.judgeLineList = Array.from({ length: count }, (_, i) => ({
    ...createLine(`Line-${i}`),
    notes: mkN(i),
  }));
  return chart;
}

/** Clone `chart` appending one note per judge line at `baseBeat + lineIndex`. */
const appendNoteToAllLines = (c, base) => ({
  ...c,
  judgeLineList: c.judgeLineList.map((l, i) => ({
    ...l,
    notes: [...l.notes, createNote(1, base + i, 0)],
  })),
});

/** Run `fn` with a real `Preview` wired into `createEditorFrameRunner` or `createEditorFrameRuntime`. */
async function withPreviewHarness(options, fn) {
  const saved = Object.fromEntries(GLOBAL_KEYS.map((key) => [key, globalThis[key]]));
  let [frameRuntime, preview] = [null, null];
  try {
    function FakePath2D() {
      Object.assign(this, fillMap("moveTo lineTo closePath"));
    }
    Object.assign(globalThis, {
      document: { documentElement: {}, createElement: fakeCanvas },
      getComputedStyle: () => ({ getPropertyValue: () => "#FFFFFF" }),
      window: { addEventListener: noop },
      Path2D: FakePath2D,
    });
    invalidateCanvasPalette();
    const rafQueue = new Map();
    let nextRafId = 1;
    if (options.stubRaf) {
      globalThis.requestAnimationFrame = (cb) => (rafQueue.set(nextRafId, cb), nextRafId++);
      globalThis.cancelAnimationFrame = (id) => rafQueue.delete(id);
    }
    preview = new Preview(fakeCanvas(), { noteBatch: fakeCanvas(), display: { ...DISPLAY_STUB } });
    Object.assign(preview, PREVIEW_DEFAULTS);
    const chart = options.session?.chart ?? options.chart;
    const tempo = new TempoMap(chart.BPMList);
    const session = options.session ?? {
      chart,
      lineIndex: 0,
      targetLineIndices: [0],
      contentRevision: 1,
      selection: new Set(),
      multiLineActive: false,
      multiLineSelection: new Map(),
      history: { dirty: false },
    };
    const audio = {
      playing: options.playing === true,
      time: 0,
      rate: 1,
      duration: 120,
      awaitingOutput: false,
      update: noop,
      pause() {
        this.playing = false;
      },
    };
    const [getSession, chartSeconds] = [() => session, () => audio.time];
    const timeline = {
      ...fillMap("renderRevision selectionOverlayRevision", 0),
      ...fillMap("draw drawPlayhead autoScroll"),
      ...fillMap("getPreviewSession getPreviewChart", nil),
      notesCanvas: { clientWidth: 800 },
      getSession() {
        return this.getPreviewSession() ?? session;
      },
      movedNote: (n) => n,
      viewport: VIEWPORT_STUB,
      gestures: {
        ...fillMap("drag previewMarquee cursor", null),
        eventInteraction: { drag: null },
      },
    };
    let [inv, runFrame] = [0, null];
    const state = createEditorFrameState();
    const bumpDirty = () => {
      inv += 1;
      state.dirty = true;
    };
    const clk = {
      audio,
      timeline,
      lineSwitcher: drawObj,
      editClock: { advance: noop, seconds: 0 },
      hitSounds: { tick: noop },
      session: getSession,
      tempo: () => tempo,
      chartSeconds,
      drawnSeconds: (s) => s,
      invalidate: bumpDirty,
    };
    const readouts = {
      notes: { livePosition: createValue({ initial: null }) },
      audio,
      playheadAudioSeconds: () => audio.time,
      editClock: { format: () => "00:00" },
      chartInfoVisible: falsy,
      chartInfoPresenter: () => undefined,
      chartSeconds,
      timeline,
      progress: createProgressState(),
    };
    const autosave = {
      clock: { tick: noop },
      session: getSession,
      lastDraftDocument: () => session.chart,
      enabled: falsy,
      seconds: zero,
    };
    const base = {
      visibility: VISIBILITY_STUB,
      clock: clk,
      metrics: { record: noop },
      drawing: {
        ...DRAWING_BASE,
        audio,
        timeline,
        realtimePreview: preview,
      },
      readouts,
      autosave,
      contentRefreshRate: () => options.contentRefreshRate ?? 144,
    };
    if (options.useFrameRuntime) {
      frameRuntime = createEditorFrameRuntime();
      const bump = () => ((inv += 1), frameRuntime.invalidate());
      [preview.invalidate, clk.invalidate] = [bump, bump];
      frameRuntime.install(base);
    } else {
      preview.invalidate = bumpDirty;
      runFrame = createEditorFrameRunner({ ...base, state, schedule: noop });
    }
    const flushRaf = (ts) => {
      const pending = [...rafQueue.entries()];
      rafQueue.clear();
      pending.forEach(([, cb]) => cb(ts));
      return pending.length;
    };
    const dr = (ts) => ((state.dirty = true), runFrame(ts));
    const a = { preview, state, session, tempo, audio, timeline };
    const b = { runFrame, dr, frameRuntime, rafQueue, flushRaf, invalidations: () => inv };
    return await fn({ ...a, ...b });
  } finally {
    frameRuntime?.dispose();
    preview?.dispose();
    invalidateCanvasPalette();
    GLOBAL_KEYS.forEach((k) =>
      saved[k] === undefined ? delete globalThis[k] : (globalThis[k] = saved[k]),
    );
  }
}

const mapLines = (c, fn) => ({ ...c, judgeLineList: c.judgeLineList.map(fn) });
const compileSync = (s, c, ch, t, chg, b) => (
  s.compile(ch, t, undefined, chg, undefined, b),
  c.update(ch, s, t, chg)
);
const coldCompletionTimes = (c, t, s = new SceneRuntime()) => (
  s.compile(c, t),
  new PreviewSceneCollections().update(c, s, t).completionTimes
);
const applyAllLineEdit = (session, chart, beat, state) => {
  session.chart = appendNoteToAllLines(chart, beat);
  session.contentRevision += 1;
  session.lastChangedLineIndexes = session.chart.judgeLineList.map((_, i) => i);
  if (state) {
    state.dirty = true;
  }
};
const drawDeferred = (preview, chart, tempo, opts = {}) =>
  preview.draw(chart, tempo, 0, 0, new Map(), { deferHeavyFrame: true, ...opts });

test("15-line budgeted compile with re-passed changedLineIndexes converges completionTimes and combo", () => {
  const chart = makeMultiLineChart(15, 1);
  const tempo = new TempoMap(chart.BPMList);
  const [scene, cols] = [new SceneRuntime(), new PreviewSceneCollections()];
  assert.equal(compileSync(scene, cols, chart, tempo).completionTimes.length, 15);
  const edited = appendNoteToAllLines(chart, 30);
  const allIdx = edited.judgeLineList.map((_, i) => i);
  const slice1 = compileSync(scene, cols, edited, tempo, allIdx, BUDGET);
  eq([scene.hasDeferredCompile, slice1.completionTimes.length], [true, 27]);
  // Frame 2 re-passes the identical `allIdx` from `viewSession.lastChangedLineIndexes`.
  const slice2 = compileSync(scene, cols, edited, tempo, allIdx, BUDGET);
  eq([scene.hasDeferredCompile, slice2.completionTimes.length], [false, 30]);
  assert.equal(scoreAt(slice2.completionTimes, Infinity).combo, 30);
  eq(slice2.completionTimes, coldCompletionTimes(edited, tempo));
});

test("both extendNotes and full LineRuntime replacement converge across deferred slices", () => {
  const chart = makeMultiLineChart(15, 2);
  const tempo = new TempoMap(chart.BPMList);
  const [scene, cols] = [new SceneRuntime(), new PreviewSceneCollections()];
  compileSync(scene, cols, chart, tempo);
  const beforeRuntimes = [...scene.lines];
  const edited = mapLines(chart, (l, i) => ({
    ...l,
    notes: i % 2 === 0 ? [...l.notes, createNote(1, 50 + i, 0)] : [createNote(2, 2 + i, 0, 4 + i)],
  }));
  compileSync(scene, cols, edited, tempo, undefined, BUDGET);
  is(scene.hasDeferredCompile, true);
  assert.strictEqual(scene.lines[0], beforeRuntimes[0], "append path reuses LineRuntime in place");
  assert.notStrictEqual(scene.lines[1], beforeRuntimes[1], "replace path allocates new runtime");
  const final = compileSync(scene, cols, edited, tempo, undefined, BUDGET);
  is(scene.hasDeferredCompile, false);
  assert.strictEqual(scene.lines[14], beforeRuntimes[14]);
  eq(final.completionTimes, coldCompletionTimes(edited, tempo));
});

test("deferred zOrder (line 0, line 14, tie-breaker) and father edits finalize order, passes, and world pose", () => {
  const chart = makeMultiLineChart(15, 1);
  chart.judgeLineList[0].zOrder = 10;
  chart.judgeLineList[2].eventLayers[0].moveXEvents = [createEvent(120, 120, 0, 100)];
  const tempo = new TempoMap(chart.BPMList);
  const [scene, cols] = [new SceneRuntime(), new PreviewSceneCollections()];
  compileSync(scene, cols, chart, tempo);
  is(scene.order.at(-1), 0);
  const tieChart = mapLines(chart, (l, i) => ({
    ...l,
    zOrder: i === 0 ? 0 : l.zOrder,
    notes: [...l.notes, createNote(1, 40 + i, 0)],
  }));
  compileSync(scene, cols, tieChart, tempo, undefined, BUDGET);
  is(scene.hasDeferredCompile, true);
  const tieSnap = compileSync(scene, cols, tieChart, tempo, undefined, BUDGET);
  eq([scene.hasDeferredCompile, scene.order[0]], [false, 0]);
  eq(tieSnap.passes, linePasses(tieChart.judgeLineList, scene.order));
  const deferredChart = mapLines(tieChart, (l, i) => ({
    ...l,
    ...(i === 14 ? { zOrder: -50 } : i === 13 ? { father: 2 } : {}),
    notes: [...l.notes, createNote(1, 80 + i, 0)],
  }));
  const midSnap = compileSync(scene, cols, deferredChart, tempo, undefined, BUDGET);
  eq([scene.hasDeferredCompile, midSnap.passes[0].index], [true, 0]);
  const endSnap = compileSync(scene, cols, deferredChart, tempo, undefined, BUDGET);
  eq([scene.hasDeferredCompile, scene.order[0]], [false, 14]);
  eq(endSnap.passes, linePasses(deferredChart.judgeLineList, scene.order));
  is(scene.sample(1)[13].x, 120, "deferred father edit composes parent transform");
});

test("PreviewSceneCollections handles 0-line charts, internal tempo changes, and noise toggles", () => {
  const emptyChart = { ...createChart(), judgeLineList: [] };
  const [tempo1, tempo2] = [bpmTempo(60), bpmTempo(120)];
  const [scene, cols] = [new SceneRuntime(), new PreviewSceneCollections()];
  const emptySnap = compileSync(scene, cols, emptyChart, tempo1);
  eq([emptySnap.passes, emptySnap.simultaneous?.size], [EMPTY_PASSES, 0]);
  const chart = makeMultiLineChart(2, 1, 2);
  chart.judgeLineList[1].notes = [createNote(1, 2, 0)];
  const snap1 = compileSync(scene, cols, chart, tempo1);
  eq([snap1.simultaneous?.size, snap1.completionTimes], [2, [2, 2]]);
  eq(compileSync(scene, cols, chart, tempo2).completionTimes, [1, 1]);
  const noiseChart = mapLines(chart, (l, i) =>
    i === 0 ? { ...l, [NOISE_LINE_FIELD]: makeValidNoiseLineSettings() } : l,
  );
  eq(compileSync(scene, cols, noiseChart, tempo2, [0]).completionTimes, [1]);
});

test("paused createEditorFrameRunner with real Preview continues deferred compile and halts cleanly", async () => {
  const chart = makeMultiLineChart(15, 1);
  await withPreviewHarness({ chart }, async ({ preview: p, state, session, runFrame }) => {
    const unsub = p.observeGeometry(noop);
    try {
      runFrame(100);
      eq([p.completionTimes.length, state.dirty], [15, false]);
      applyAllLineEdit(session, chart, 30, state);
      const revBefore = p.invalidationRevision;
      runFrame(200);
      eq([p.scene.hasDeferredCompile, p.completionTimes.length, state.dirty], [true, 27, true]);
      assert.ok(p.invalidationRevision > revBefore);
      assert.notEqual(p.getCollisionGeometry(), null);
      eq([p.scene.hasDeferredCompile, p.completionTimes.length], [true, 27]);
      runFrame(216);
      eq([p.scene.hasDeferredCompile, p.completionTimes.length, state.dirty], [false, 30, false]);
      const paintedAfterConverge = state.paintedFrames;
      runFrame(716);
      is(state.paintedFrames, paintedAfterConverge);
    } finally {
      unsub();
    }
  });
});

test("paused createEditorFrameRuntime and EditorFrameScheduler queue zero extra rAF after final slice", async () => {
  const chart = makeMultiLineChart(15, 1);
  const opts = { chart, useFrameRuntime: true, stubRaf: true };
  await withPreviewHarness(
    opts,
    async ({ preview: p, session, frameRuntime: fr, rafQueue: rq, flushRaf }) => {
      fr.invalidate();
      is(rq.size, 1);
      flushRaf(100);
      eq([p.completionTimes.length, rq.size], [15, 0]);
      applyAllLineEdit(session, chart, 30);
      fr.invalidate();
      is(rq.size, 1);
      flushRaf(200);
      eq([p.scene.hasDeferredCompile, p.completionTimes.length, rq.size], [true, 27, 1]);
      flushRaf(216);
      eq([p.scene.hasDeferredCompile, p.completionTimes.length, rq.size], [false, 30, 0]);
    },
  );
});

test("paused >5000-note chart bypasses deferHeavyFrame and timelineOnlyInvalidation on slice 2", async () => {
  const chart = makeMultiLineChart(15, 340, 1000);
  await withPreviewHarness(
    { chart },
    async ({ preview: p, state, session, timeline, runFrame }) => {
      runFrame(100);
      eq([p.lastFrame !== null, p.completionTimes.length], [true, 5100]);
      applyAllLineEdit(session, chart, 2000, state);
      runFrame(200);
      await waitMs(0);
      eq([p.scene.hasDeferredCompile, state.dirty], [true, true]);
      timeline.renderRevision += 1;
      runFrame(216);
      eq([p.scene.hasDeferredCompile, p.completionTimes.length, state.dirty], [false, 5115, false]);
    },
  );
});

test("playing mode with 1 Hz contentRefreshRate finishes deferred compile on consecutive frames", async () => {
  const chart = makeMultiLineChart(15, 1);
  const opts = { chart, playing: true, contentRefreshRate: 1 };
  await withPreviewHarness(opts, async ({ preview: p, state, session, audio, runFrame }) => {
    runFrame(100);
    is(p.completionTimes.length, 15);
    applyAllLineEdit(session, chart, 30, state);
    audio.time = 1.1;
    runFrame(1200);
    eq([p.scene.hasDeferredCompile, p.completionTimes.length], [true, 27]);
    audio.time = 1.116;
    runFrame(1216);
    eq([p.scene.hasDeferredCompile, p.completionTimes.length], [false, 30]);
  });
});

test("valid v2 noise lines stay excluded across deferred slices and prepareScene resets collections", async () => {
  const chart = makeMultiLineChart(15, 1);
  const v2 = makeValidNoiseLineSettings();
  chart.judgeLineList[1] = { ...chart.judgeLineList[1], [NOISE_LINE_FIELD]: v2 };
  chart.judgeLineList[2] = { ...chart.judgeLineList[2], [NOISE_LINE_FIELD]: { version: 1 } };
  chart.judgeLineList[14] = { ...chart.judgeLineList[14], [NOISE_LINE_FIELD]: v2 };
  await withPreviewHarness({ chart }, async ({ preview: p, session, tempo, runFrame, dr }) => {
    runFrame(100);
    is(p.completionTimes.length, 13);
    session.chart = mapLines(chart, (line, i) => {
      const next = { ...line, notes: [...line.notes, createNote(1, 30 + i, 0)] };
      if (i === 14) {
        delete next[NOISE_LINE_FIELD];
      }
      return next;
    });
    session.contentRevision += 1;
    session.lastChangedLineIndexes = session.chart.judgeLineList.map((_, i) => i);
    dr(200);
    is(p.scene.hasDeferredCompile, true);
    runFrame(216);
    eq([p.scene.hasDeferredCompile, p.completionTimes.length], [false, 28]);
    const nextTempo = bpmTempo(120);
    await p.prepareScene(session.chart, nextTempo);
    eq([p.completionTimes.length, p.passes.length], [0, 0]);
    p.draw(session.chart, nextTempo, 0, 0);
    eq([p.completionTimes.length, p.completionTimes[0]], [28, nextTempo.seconds(1)]);
    assert.notEqual(nextTempo.seconds(1), tempo.seconds(1));
  });
});

test("Preview.prepareScene cancels deferHeavyFrame, aborts superseded/cleared/disposed prepares, and guards dispose", async () => {
  const chartOld = makeMultiLineChart(15, 340, 1000);
  const chartOldEdited = appendNoteToAllLines(chartOld, 2000);
  const [chart30, chartNew] = [makeMultiLineChart(30, 2, 1), makeMultiLineChart(3, 2, 1)];
  const [tempo1, tempo2] = [bpmTempo(60), bpmTempo(120)];
  await withPreviewHarness({ chart: chartOld }, async ({ preview: p, invalidations: inv }) => {
    const emptyState = (i) => eq([p.scene.chart, p.scene.lines.length, inv()], [null, 0, i]);
    p.draw(chartOld, tempo1, 0, 0);
    is(p.completionTimes.length, 5100);
    // Pre-armed `deferHeavyFrame` cancels at entry; one armed mid-prepare cancels at publish.
    drawDeferred(p, chartOldEdited, tempo1);
    let [midPrepareDraws, armed] = [0, false];
    const origDraw = p.draw.bind(p);
    p.draw = (...args) => ((midPrepareDraws += 1), origDraw(...args));
    await p.prepareScene(chart30, tempo2, (c, t) => {
      if (!armed && c === t) {
        armed = true;
        origDraw(chartOldEdited, tempo1, 0, 0, new Map(), { deferHeavyFrame: true });
      }
    });
    p.draw = origDraw;
    await waitMs(15);
    const [chOk, tpOk] = [p.scene.chart === chart30, p.scene.tempo === tempo2];
    eq([midPrepareDraws, chOk, tpOk, p.completionTimes.length], [0, true, true, 0]);
    p.draw(chart30, tempo2, 0, 0);
    eq([p.completionTimes.length, p.completionTimes[0]], [60, tempo2.seconds(1)]);
    // Overlapping `prepareScene(chart30)` superseded by `prepareScene(chartNew)` + `draw(chartNew)`.
    const progressA = [];
    const pA = p.prepareScene(chart30, tempo1, (c, t) => progressA.push([c, t]));
    await p.prepareScene(chartNew, tempo2);
    p.draw(chartNew, tempo2, 0, 0);
    const invBeforeSettle = inv();
    await pA;
    eq([progressA.length, p.scene.chart === chartNew, p.scene.tempo === tempo2], [1, true, true]);
    eq([p.completionTimes.length, inv()], [6, invBeforeSettle]);
    // `clearDocument()` mid-prepare and inside final-slice `onProgress` never resurrect `this.scene`.
    const pClear = p.prepareScene(chart30, tempo1);
    p.clearDocument();
    const invClear = inv();
    await pClear;
    emptyState(invClear);
    await p.prepareScene(chartNew, tempo2, (c, t) => (c === t ? p.clearDocument() : undefined));
    emptyState(invClear);
    // `dispose()` cancels queued `deferHeavyFrame`, aborts `prepareScene`, and ignores later calls.
    p.draw(chartOld, tempo1, 0, 0);
    drawDeferred(p, chartOldEdited, tempo1);
    const pDispose = p.prepareScene(chart30, tempo1);
    p.dispose();
    const invDispose = inv();
    await pDispose;
    await p.prepareScene(chartNew, tempo2);
    p.draw(chartNew, tempo2, 0, 0);
    await waitMs(15);
    emptyState(invDispose);
  });
});

test("frameReusable cancels deferred scrubs/undos while deferred selection and getCollisionGeometry stay coherent", async () => {
  const dense = makeMultiLineChart(11, 500, 0.1, 0.001, 0);
  dense.judgeLineList.forEach(
    (l) => (l.eventLayers[0].alphaEvents = [createEvent(255, 255, 0, 10)]),
  );
  await withPreviewHarness({ chart: dense }, async ({ preview: p, audio, tempo, runFrame, dr }) => {
    runFrame(100);
    is(p.lastFrame?.seconds, 0);
    audio.time = 0.05;
    dr(116);
    is(p.lastFrame?.seconds, 0, "0.05 scrub must defer on dense chart");
    audio.time = 0;
    dr(120);
    await waitMs(25);
    is(p.lastFrame?.seconds, 0, "cancelled 0.05 timer must not overwrite 0");
    drawDeferred(p, dense, tempo, { selectedLines: [0, 1] });
    eq(p.selectedLines, [0]);
    await waitMs(25);
    eq(p.selectedLines, [0, 1]);
    drawDeferred(p, dense, tempo, { selectedLines: [0] });
    drawDeferred(p, dense, tempo, { selectedLines: [0, 1] });
    await waitMs(25);
    eq(p.selectedLines, [0, 1]);
  });
  const chartA = makeMultiLineChart(15, 340, 1000);
  const chartB = appendNoteToAllLines(chartA, 2000);
  const tempo = new TempoMap(chartA.BPMList);
  await withPreviewHarness({ chart: chartA }, async ({ preview: p }) => {
    p.draw(chartA, tempo, 0, 0);
    is(p.completionTimes.length, 5100);
    drawDeferred(p, chartB, tempo);
    drawDeferred(p, chartA, tempo);
    await waitMs(25);
    eq([p.scene.chart === chartA, p.completionTimes.length], [true, 5100]);
    drawDeferred(p, chartB, tempo);
    assert.notEqual(p.getCollisionGeometry(), null);
    await waitMs(25);
    eq([p.scene.chart === chartB, p.completionTimes.length], [true, 5112]);
    p.draw(chartB, tempo, 0, 0);
    eq([p.scene.hasDeferredCompile, p.completionTimes.length], [false, 5115]);
  });
});

test("PreviewSceneCollections stays aligned with compiled orderLines across mismatches, sparse slots, and bad hints", () => {
  const tempo = bpmTempo(60);
  const [chart2, chart5] = [makeMultiLineChart(2, 1, 1), makeMultiLineChart(5, 1, 1)];
  chart2.judgeLineList[0].zOrder = 10;
  const [scene, cols] = [new SceneRuntime(), new PreviewSceneCollections()];
  const line0Depth = (s) => s.passes.find((p) => p.kind === "line" && p.index === 0)?.depth;
  const passLines = (s) => s.passes.filter((p) => p.kind === "line").map((p) => p.index);
  const passesOf = (c) => linePasses(c.judgeLineList, scene.order);
  const checkSnap = (s, c, n) => eq([s.completionTimes.length, s.passes], [n, passesOf(c)]);
  compileSync(scene, cols, chart2, tempo);
  const growSnap = cols.update(chart5, scene, tempo);
  is(line0Depth(growSnap), 10);
  checkSnap(growSnap, chart2, 2);
  const freshGrow = new PreviewSceneCollections().update(chart5, scene, tempo);
  eq([line0Depth(freshGrow), freshGrow.completionTimes.length], [10, 2]);
  checkSnap(compileSync(scene, cols, chart5, tempo), chart5, 5);
  checkSnap(cols.update(chart2, scene, tempo), chart5, 5);
  checkSnap(compileSync(scene, cols, chart2, tempo), chart2, 2);
  scene.clear();
  const clearedSnap = cols.update(chart2, scene, tempo);
  eq([clearedSnap.completionTimes.length, clearedSnap.passes], [0, EMPTY_PASSES]);
  checkSnap(compileSync(scene, cols, chart2, tempo), chart2, 2);
  const synth = (c, ord, oLines, lines = []) =>
    new PreviewSceneCollections().update(c, { lines, order: ord, orderLines: oLines }, tempo);
  const checkOrd = (ord, exp) => {
    const s = synth(chart5, ord, chart2.judgeLineList, scene.lines);
    eq([line0Depth(s), passLines(s)], [10, exp]);
  };
  checkOrd([0, 1, 3], [1, 0]);
  checkOrd([0, 1, 99], [1, 0]);
  checkOrd([0, 1, 0], [1, 0, 0]);
  const sparse = [];
  sparse[1] = chart2.judgeLineList[0];
  eq(passLines(synth(chart2, [0, 1], [chart2.judgeLineList[0], undefined])), [0]);
  eq(passLines(synth(chart2, [0, 1], sparse)), [1]);
  const sim = makeMultiLineChart(2, 1, 2, 0.01, 0);
  const [simC, simS] = [new PreviewSceneCollections(), new SceneRuntime()];
  const sz = (c, idx, hints) => simC.update(c, simS, tempo, idx, hints).simultaneous?.size;
  const h = (lineIndex, kind = "visual", overlapChanged = false, noteIndexes = [0]) => ({
    lineIndex,
    noteIndexes,
    kind,
    overlapChanged,
  });
  simS.compile(sim, tempo);
  is(sz(sim), 2);
  const [l0, l1] = sim.judgeLineList;
  const [dupH, vis1] = [[undefined, h(0, "timing", true), h(0)], [h(1)]];
  const shift0 = { ...sim, judgeLineList: [{ ...l0, notes: [createNote(1, 3, 0)] }, l1] };
  eq([sz(shift0, [0.5], dupH), sz(sim)], [0, 2]);
  eq([sz({ ...sim, judgeLineList: [l0, undefined] }, [0.5], dupH), sz(sim, [1], vis1)], [0, 2]);
  eq([sz({ ...sim, judgeLineList: [l0, { ...l1, notes: [] }] }), sz(sim, [1], vis1)], [0, 2]);
  // Stale same-length timing `"visual"` hint updates `simultaneous`; sparse Hold `endTime` never throws.
  eq([sz(shift0, [0], [h(0)]), sz(sim)], [0, 2]);
  const holdN = createNote(2, 2, 0, 4);
  const holdC = { ...sim, judgeLineList: [{ ...l0, notes: [holdN] }, l1] };
  const spBeat = Object.assign(new Array(3), { 0: 4, 2: 1 });
  const spHoldC = {
    ...sim,
    judgeLineList: [{ ...l0, notes: [{ ...holdN, endTime: spBeat }] }, l1],
  };
  assert.doesNotThrow(() => (sz(holdC), sz(spHoldC, [0], [h(0)]), sz(holdC, [0], [h(0)])));
  // Duplicate `"visual"` hints union-merge `noteIndexes` so index 0 timing edits are not shadowed by index 1.
  const sim2 = makeMultiLineChart(2, 2, 2, 2, 0);
  const [simC2, simS2] = [new PreviewSceneCollections(), new SceneRuntime()];
  simS2.compile(sim2, tempo);
  is(simC2.update(sim2, simS2, tempo).simultaneous?.size, 4);
  const [m0, m1] = sim2.judgeLineList;
  const moved0Vis1 = {
    ...sim2,
    judgeLineList: [{ ...m0, notes: [createNote(1, 7, 0), { ...m0.notes[1], positionX: 99 }] }, m1],
  };
  const merged = [h(0, "visual", false, [0]), h(0, "visual", false, [1])];
  is(simC2.update(moved0Vis1, simS2, tempo, [0], merged).simultaneous?.size, 2);
});

test("Preview invalidates single-step noteChangeHints across coalesced, preview-proposal, colliding-rev, and hidden paths", async () => {
  const at = (b) => ({ startTime: [b, 0, 1], endTime: [b, 0, 1] });
  const upd = (s, list) => applyChartTransaction(s, { notes: { update: list } });
  const runS = (c, fn) => withPreviewHarness({ session: new EditorSession(c) }, fn);
  const idOf = (s, li = 0, ni = 0) => s.chart.judgeLineList[li].notes[ni].id;
  const stOf = (p, li = 0) => p.scene.lines[li].notes[0].start;
  const vHint1 = [{ lineIndex: 0, noteIndexes: [1], kind: "visual", overlapChanged: false }];
  const patchN0 = (c, ni, patch) => {
    const [first, ...rest] = c.judgeLineList;
    const notes = first.notes.map((n, i) => (i === ni ? { ...n, ...patch } : n));
    return { ...c, judgeLineList: [{ ...first, notes }, ...rest] };
  };
  // Coalesced `deferHeavyFrame`: timing then visual edit on dense chart updates timing, combo, and simultaneous.
  const dense = makeMultiLineChart(15, 340, 1000, 0.01, 0);
  dense.judgeLineList[0].notes[0] = createNote(1, 2, 0);
  dense.judgeLineList[1].notes[0] = createNote(1, 2, 0);
  await runS(dense, async ({ preview: p, session: s, runFrame: rf, dr }) => {
    rf(100);
    upd(s, [{ id: idOf(s), patch: at(5) }]);
    dr(116);
    upd(s, [{ id: idOf(s), patch: { positionX: 200 } }]);
    dr(120);
    await waitMs(30);
    const l1n0 = s.chart.judgeLineList[1].notes[0];
    eq([stOf(p), scoreAt(p.completionTimes, 3).combo, p.simultaneous.has(l1n0)], [5, 1, false]);
  });
  // Budgeted deferred compile + visual edit on deferred line 14 updates line 14 timing and combo.
  const c15 = makeMultiLineChart(15, 1, 2, 0.01, 0);
  await runS(c15, async ({ preview: p, session: s, runFrame: rf, dr }) => {
    rf(100);
    upd(
      s,
      s.chart.judgeLineList.map((l) => ({ id: l.notes[0].id, patch: at(5) })),
    );
    dr(200);
    is(p.scene.hasDeferredCompile, true);
    upd(s, [{ id: idOf(s, 14), patch: { positionX: 150 } }]);
    rf(216);
    const combo = scoreAt(p.completionTimes, 3).combo;
    eq([p.scene.hasDeferredCompile, stOf(p, 14), combo], [false, 5, 0]);
  });
  // Skipped `documentRevision` (two commits before next paint) updates `completionTimes` and `simultaneous`.
  const c2 = makeMultiLineChart(2, 1, 2, 0.01, 0);
  await runS(c2, async ({ preview: p, session: s, runFrame: rf, dr }) => {
    rf(100);
    eq([p.completionTimes, p.simultaneous.size], [[2, 2], 2]);
    upd(s, [{ id: idOf(s), patch: at(5) }]);
    upd(s, [{ id: idOf(s), patch: { positionX: 111 } }]);
    dr(116);
    eq([stOf(p), p.completionTimes, p.simultaneous.size], [5, [2, 5], 0]);
  });
  // Transient preview proposals (`rev 0`, cancel `1->0->1`, drag->session, foreign `prepareScene`) reset step hints.
  const expLive = [2, [2, 2, 4, 4], 4];
  for (const mode of ["chart", "session", "cancel", "dragSession", "prepareSession"]) {
    const base2 = makeMultiLineChart(2, 2, 2, 2, 0);
    await runS(base2, async ({ preview: p, session: s, tempo, timeline: tl, runFrame: rf, dr }) => {
      const vis1 = (positionX) => upd(s, [{ id: idOf(s, 0, 1), patch: { positionX } }]);
      if (mode === "prepareSession") {
        await p.prepareScene(s.chart, tempo);
      } else {
        rf(100);
        eq([p.completionTimes, p.simultaneous.size], [[2, 2, 4, 4], 4]);
      }
      if (mode === "cancel") {
        vis1(150);
        dr(116);
      } else if (mode === "dragSession") {
        const drag = patchN0(s.chart, 0, at(3));
        tl.getPreviewChart = () => drag;
        dr(150);
        tl.getPreviewChart = nil;
      }
      const prop = patchN0(s.chart, 0, at(5));
      if (mode === "chart") {
        tl.getPreviewChart = () => prop;
      } else {
        const previewSession = new EditorSession(prop);
        tl.getPreviewSession = () => previewSession;
      }
      dr(200);
      is(stOf(p), 5);
      [tl.getPreviewChart, tl.getPreviewSession] = [nil, nil];
      if (mode !== "cancel") {
        vis1(200);
      }
      dr(216);
      eq([stOf(p), p.completionTimes, p.simultaneous.size], expLive);
      if (mode === "cancel") {
        assert.notEqual(p.getCollisionGeometry(), null);
        let sawHint = false;
        const origCompile = p.scene.compile.bind(p.scene);
        p.scene.compile = (...args) => ((sawHint = args[4] !== undefined), origCompile(...args));
        vis1(250);
        dr(232);
        p.scene.compile = origCompile;
        is(sawHint, true);
      }
    });
  }
  // Hidden (`visible = false`) deferred edit timer preserves `pendingFrame` until visible again.
  const pair2 = makeMultiLineChart(2, 2, 2, 2, 0);
  await withPreviewHarness({ chart: pair2 }, async ({ preview: p, tempo }) => {
    p.draw(pair2, tempo, 0, 0);
    const moved = patchN0(pair2, 0, at(5));
    const vis = patchN0(moved, 1, { positionX: 222 });
    drawDeferred(p, moved, tempo);
    p.visible = false;
    await waitMs(20);
    p.visible = true;
    p.draw(vis, tempo, 0, 0, new Map(), { changedLineIndexes: [0], noteChangeHints: vHint1 });
    eq([stOf(p), p.completionTimes, p.simultaneous.size], [5, [2, 4, 4, 5], 2]);
  });
});
