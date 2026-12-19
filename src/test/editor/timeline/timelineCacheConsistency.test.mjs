/**
 * Regression coverage for TimelineCache invalidation, overlap sanitization,
 * offscreen cue sentinels, chart-swap bounds, query-bound consistency,
 * prototype-safe multi-line target sets, and clipboard ghost resilience.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createLine, createNote } from "../../../core/global/chart/chart.ts";
import { fromNumber } from "../../../core/global/chart/timing/beat.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { applyChartTransaction } from "../../../core/edit/transaction/preview.ts";
import { TimelineCache } from "../../../frontend/screens/editor/workspace/timeline/drawing/timelineCache.ts";
import {
  draw,
  drawMultiLineNotes,
} from "../../../frontend/screens/editor/workspace/timeline/notes/noteDrawing.ts";

/** Build a pure-Node recording harness for `draw` and `drawMultiLineNotes`. */
function createHarness(chart, overrides = {}) {
  const palette = {
    surface: "#101010",
    bottomValue: "#ffffff",
    noteTap: "#38bdf8",
    noteHold: "#22c55e",
    noteFlick: "#f43f5e",
    noteDrag: "#facc15",
    noteFallback: "#94a3b8",
    selectionHighlightStroke: "#00ff00",
    remoteSelectionHighlight: "#ffcc66",
    overlayInvalidFill: "rgba(255,0,0,0.4)",
    gridMajor: "#333333",
    gridMinor: "#222222",
    gridSubdivisions: [],
    foreground: "#ffffff",
  };
  const fills = [];
  const cueFills = [];
  const skinCalls = [];
  let saveCount = 0;
  let restoreCount = 0;
  const makeContext = (fillSink) => {
    const ctx = {
      fillStyle: "",
      strokeStyle: "",
      shadowColor: "",
      shadowBlur: 0,
      lineWidth: 1,
      globalAlpha: 1,
      filter: "none",
      font: "",
      textAlign: "left",
      save() {
        saveCount += 1;
      },
      restore() {
        restoreCount += 1;
      },
      clearRect() {},
      setTransform() {},
      scale() {},
      translate() {},
      rotate() {},
      transform() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() {},
      setLineDash() {},
      fillText() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      fillRect(x, y, width, height) {
        fillSink.push({ fillStyle: ctx.fillStyle, alpha: ctx.globalAlpha, x, y, width, height });
      },
      strokeRect() {},
    };
    return ctx;
  };
  const makeCanvas = (fillSink) => {
    const ctx = makeContext(fillSink);
    return {
      width: 400,
      height: 600,
      clientWidth: 400,
      clientHeight: 600,
      getBoundingClientRect: () => ({ width: 400, height: 600 }),
      getContext: () => ctx,
    };
  };
  const tempo = new TempoMap(chart.BPMList);
  const cache = overrides.cache ?? new TimelineCache();
  cache.palette = () => palette;
  const noopBatch = {
    begin: () => false,
    beginRetained: () => false,
    finish() {},
    addHold: () => false,
    addHead: () => false,
  };
  const skin = {
    hold: (_ctx, x, head, tail) => {
      skinCalls.push({ kind: "hold", x, head, tail });
      return true;
    },
    head: (_ctx, type, x, y) => {
      skinCalls.push({ kind: "head", type, x, y });
      return true;
    },
  };
  const session = {
    chart,
    lineIndex: 0,
    line: chart.judgeLineList[0],
    notes: chart.judgeLineList[0]?.notes ?? [],
    selection: new Set(),
    multiLineSelection: new Map(),
    notesMode: "single",
    multiLineActive: false,
    multiLineMode: "notes",
    targetLineIndices: chart.judgeLineList.map((_, index) => index),
    contentRevision: 1,
    lastNoteChangeHints: [],
    clipboard: [],
    eventClipboard: [],
    clipboardNoteLines: [],
    ...overrides.session,
  };
  const panelProjection = {
    horizontal: (positionX) => 200 + positionX * 0.1,
    clamp: (horizontal) => horizontal,
  };
  const beatRange = overrides.beatRange ?? (() => [0, 10]);
  const receiver = {
    cache,
    notesCanvas: makeCanvas(fills),
    notesCue: makeCanvas(cueFills),
    notesBackdrop: makeCanvas([]),
    notesGridBatch: noopBatch,
    noteBatch: overrides.noteBatch ?? noopBatch,
    noteSolidBatch: noopBatch,
    remoteSelectedNoteIds: new Set(),
    appearance: {
      skin,
      noteOpacity: 1,
      overlapThreshold: 50,
      clipboardGhostOpacity: 0.5,
      clipboardGhostEnabled: true,
      multiLineNonCurrentOpacity: 0.5,
      multiLineNoteLineNumbers: false,
      subdivisionColors: [],
      ...overrides.appearance,
    },
    gestures: {
      drag: null,
      preview: false,
      overlapMenuOpen: false,
      isNoteOverlapHovered: () => false,
      clipboardPointer: null,
      clipboardMode: { keepTime: true },
      cursorLineIndex: 0,
      ...overrides.gestures,
    },
    viewport: {
      tempo,
      origin: 0,
      gridCount: 4,
      renderNoteScale: 1,
      judgementOffset: 50,
      scaleForArea: () => 50,
      noteFactorForLine: () => 1,
      noteBeatRangeForLine: beatRange,
      notePanelProjectionForLine: () => panelProjection,
      noteWidth: () => 40,
      panelCount: () => (session.notesMode === "single" ? 1 : session.targetLineIndices.length),
      panelWidth: () => 200,
      panelGap: () => 8,
      panelStride: () => 208,
      noteInset: () => 12,
      snapX: false,
      multiLineViewportOffset: () => 0,
      visiblePanelRange: () => [0, Math.max(0, session.targetLineIndices.length - 1)],
      syncMultiLineChrome() {},
      snappedBeatTriple: () => [0, 0, 1],
      ...overrides.viewport,
    },
    getSession: () => session,
    getPreviewSession: () => null,
    visible: () => {
      cache.refreshNotes(session.lineIndex, session.notes);
      return cache.visibleNotes(session.lineIndex, 0, 10);
    },
    movedNote: (note) => note,
    grid() {},
    drawMultiLineGrid() {},
    drawMultiLinePanelLabels() {},
    drawBeatRuler() {},
    drawCurveGhost() {},
    drawEvents() {},
    drawMultiLineNotes(context, width, height) {
      drawMultiLineNotes.call(this, context, width, height);
    },
  };
  return {
    receiver,
    session,
    palette,
    fills,
    cueFills,
    skinCalls,
    context: receiver.notesCanvas.getContext(),
    balance: () => ({ saveCount, restoreCount }),
  };
}

test("refreshNotes invalidates paintOrderedNotes and prevents stale multi-line renders", () => {
  const cache = new TimelineCache();
  const firstNotes = [createNote(1, 5, 0), createNote(2, 2, 0, 4)];
  cache.refreshNotes(0, firstNotes);
  assert.deepEqual(
    cache.paintOrderedNotes(0, 0, 10).map((entry) => [entry.index, entry.item.type]),
    [
      [1, 2],
      [0, 1],
    ],
  );

  const secondNotes = [createNote(2, 5, 0, 6), createNote(1, 2, 0)];
  cache.refreshNotes(0, secondNotes);
  const repainted = cache.paintOrderedNotes(0, 0, 10);
  assert.deepEqual(
    repainted.map((entry) => [entry.index, entry.item.type]),
    [
      [0, 2],
      [1, 1],
    ],
    "non-visual replacement invalidates cached paintOrderedNotes for the same viewport",
  );
  assert.equal(repainted[0].item, secondNotes[0]);
  assert.equal(repainted[1].item, secondNotes[1]);

  // End-to-end drawMultiLineNotes on the same viewport window after replacing line notes.
  const chart = createChart();
  chart.judgeLineList = [{ ...createLine("L0"), notes: [createNote(1, 2, 0)] }];
  const harness = createHarness(chart, {
    session: {
      notesMode: "multi_merged",
      multiLineActive: true,
      multiLineMode: "notes",
      targetLineIndices: [0],
    },
  });
  drawMultiLineNotes.call(harness.receiver, harness.context, 400, 600);
  assert.deepEqual(
    harness.skinCalls.map((call) => call.kind),
    ["head"],
  );

  harness.skinCalls.length = 0;
  harness.fills.length = 0;
  const reversedHold = { ...createNote(2, 4, 0, 6), endTime: fromNumber(1) };
  const flick = createNote(3, 6, 100);
  harness.session.chart = {
    ...chart,
    judgeLineList: [{ ...createLine("L0"), notes: [reversedHold, flick] }],
  };
  harness.session.contentRevision += 1;
  drawMultiLineNotes.call(harness.receiver, harness.context, 400, 600);
  assert.deepEqual(
    harness.skinCalls.map((call) => call.kind),
    ["hold", "head"],
    "multi-line pass paints the updated notes instead of stale cached entries",
  );
  assert.equal(
    harness.fills.filter((fill) => fill.fillStyle === harness.palette.overlayInvalidFill).length,
    1,
    "replaced reversed Hold receives its invalid-range hatch",
  );
});

test("noteOverlapRanks and drawing stay safe on holes, nullish, malformed beats, and prototype pollution", () => {
  let nonHoldEndReads = 0;
  const tapA = createNote(1, 2, 0);
  const tapB = createNote(1, 2, 10);
  Object.defineProperty(tapB, "endTime", {
    configurable: true,
    get() {
      nonHoldEndReads += 1;
      throw new Error("non-Hold endTime must not be read");
    },
  });
  const malformedStart = { ...createNote(1, 2, 5), startTime: [1, 0, 0] };
  const nanPos = { ...createNote(1, 2, 5), positionX: Number.NaN };
  const notes = [];
  notes[0] = tapA;
  notes[2] = null;
  notes[3] = undefined;
  notes[4] = malformedStart;
  notes[5] = nanPos;
  notes[6] = tapB;

  Object.defineProperty(Array.prototype, 1, {
    value: createNote(1, 2, 5),
    configurable: true,
    writable: true,
  });
  try {
    const cache = new TimelineCache();
    const ranks = cache.noteOverlapRanks(notes, 50);
    assert.equal(ranks.get(0), 0);
    assert.equal(ranks.get(6), 1);
    assert.equal(ranks.size, 2, "holes, polluted prototype slots, and invalid notes are excluded");
    assert.equal(nonHoldEndReads, 0);

    // End-to-end single-line and multi-line draw with default overlapThreshold = 50.
    const drawChart = createChart();
    drawChart.judgeLineList[0].notes = [null, malformedStart, createNote(1, 2, 0)];
    const single = createHarness(drawChart);
    draw.call(single.receiver, 0);
    assert.equal(single.skinCalls.length, 1);

    const multi = createHarness(drawChart, {
      session: {
        notesMode: "multi_merged",
        multiLineActive: true,
        multiLineMode: "notes",
        targetLineIndices: [0],
      },
    });
    drawMultiLineNotes.call(multi.receiver, multi.context, 400, 600);
    assert.equal(multi.skinCalls.length, 1);
  } finally {
    delete Array.prototype[1];
  }
});

test("draw handles sparse notes and offscreen malformed notes without crashes or phantom cues", () => {
  const sparseNotes = [];
  sparseNotes[1] = createNote(1, 2, 0);
  const sparseChart = createChart();
  sparseChart.judgeLineList[0].notes = sparseNotes;
  const sparseHarness = createHarness(sparseChart);
  draw.call(sparseHarness.receiver, 0);
  assert.equal(sparseHarness.skinCalls.length, 1);
  assert.equal(sparseHarness.cueFills.length, 0);

  // Offscreen malformed note at [0, 10] must not emit a phantom cue at beat 0.
  const malformedChart = createChart();
  malformedChart.judgeLineList[0].notes = [{ ...createNote(1, 1, 99999), startTime: [1, 0, 0] }];
  const malformedHarness = createHarness(malformedChart);
  draw.call(malformedHarness.receiver, 0);
  assert.equal(malformedHarness.skinCalls.length, 0);
  assert.equal(malformedHarness.cueFills.length, 0, "no phantom offscreen cue for malformed note");

  // Non-finite beat range skips cue drawing without failing on -Infinity sentinel comparisons.
  const nonFiniteHarness = createHarness(sparseChart, {
    beatRange: () => [Number.NEGATIVE_INFINITY, 10],
  });
  draw.call(nonFiniteHarness.receiver, 0);
  assert.equal(nonFiniteHarness.cueFills.length, 0);
});

test("noteLinesInBeatRange rebuilds when swapping charts with matching contentRevision", () => {
  const chartA = createChart();
  chartA.judgeLineList = [
    { ...createLine("A0"), notes: [createNote(1, 2, 0)] },
    { ...createLine("A1"), notes: [createNote(1, 3, 0)] },
  ];
  const chartB = createChart();
  chartB.judgeLineList = [
    { ...createLine("B0"), notes: [createNote(1, 20, 0)] },
    { ...createLine("B1"), notes: [createNote(1, 30, 0)] },
  ];
  const cache = new TimelineCache();

  assert.deepEqual(cache.noteLinesInBeatRange(chartA, 0, 10, 1).indices, [0, 1]);
  assert.deepEqual(
    cache.noteLinesInBeatRange(chartB, 18, 32, 1).indices,
    [0, 1],
    "chart swap with identical contentRevision rebuilds the line range index",
  );
  assert.deepEqual(cache.noteLinesInBeatRange(chartB, 0, 10, 1).indices, []);
});

test("TimelineCache queries agree on inverted/NaN bounds, gridCount key normalization, and noteRenderData index guards", () => {
  const chart = createChart();
  const reversedHold = { ...createNote(2, 4, 0, 6), endTime: fromNumber(2) };
  const notes = [createNote(1, 2, 0), reversedHold];
  chart.judgeLineList[0].notes = notes;
  const tempo = new TempoMap(chart.BPMList);
  const cache = new TimelineCache();
  cache.refreshNotes(0, notes);

  for (const [bottom, top] of [
    [5, 2],
    [Number.NaN, 10],
    [0, Number.NaN],
    [Number.NaN, Number.NaN],
  ]) {
    assert.equal(cache.hasNotesInBeatRange(0, bottom, top), false);
    assert.deepEqual(cache.noteLinesInBeatRange(chart, bottom, top).indices, []);
    assert.deepEqual(cache.noteEntriesInRange(0, bottom, top), []);
    assert.deepEqual(cache.visibleNotes(0, bottom, top), []);
    assert.deepEqual(cache.paintOrderedNotes(0, bottom, top), []);
  }

  // Non-finite gridCount normalizes to 1 and shares the gridCount=1 cache entry.
  const gridOne = cache.noteRenderDataSet(notes, tempo, 1, 1);
  assert.strictEqual(cache.noteRenderDataSet(notes, tempo, 1, Number.NaN), gridOne);
  assert.strictEqual(cache.noteRenderDataSet(notes, tempo, 1, Number.POSITIVE_INFINITY), gridOne);
  assert.strictEqual(cache.noteRenderDataSet(notes, tempo, 1, 0), gridOne);

  // Non-integer or string keys like "length" must return the invalid sentinel, never dataSet.length.
  for (const badIndex of ["length", -1, 1.5, Number.NaN, 99]) {
    const entry = cache.noteRenderData(notes, tempo, 1, 4, badIndex);
    assert.deepEqual(entry, {
      start: Number.NEGATIVE_INFINITY,
      end: Number.NEGATIVE_INFINITY,
      startSeconds: 0,
      endSeconds: 0,
      invalid: true,
    });
  }
});

test("drawMultiLineNotes ignores polluted sparse targetLineIndices and clipboard ghosts skip non-finite positionX", () => {
  const chart = createChart();
  chart.judgeLineList = [
    { ...createLine("L0"), notes: [createNote(1, 2, -100), createNote(1, 3, 100)] },
    { ...createLine("L1"), notes: [] },
    { ...createLine("L2"), notes: [createNote(1, 4, 0)] },
  ];
  const sparseTargets = [];
  sparseTargets[0] = 2;
  sparseTargets.length = 5;

  Object.defineProperty(Array.prototype, 4, {
    value: 0,
    configurable: true,
    writable: true,
  });
  try {
    const multi = createHarness(chart, {
      session: {
        notesMode: "multi_merged",
        multiLineActive: true,
        multiLineMode: "notes",
        targetLineIndices: sparseTargets,
      },
    });
    drawMultiLineNotes.call(multi.receiver, multi.context, 400, 600);
    assert.equal(
      multi.skinCalls.length,
      1,
      "only line 2 renders; polluted Array.prototype[4] never leaks line 0",
    );
  } finally {
    delete Array.prototype[4];
  }

  // Clipboard ghost with non-finite positionX must skip cleanly without throwing or leaking context.save().
  const ghostChart = createChart();
  ghostChart.judgeLineList[0].notes = [createNote(1, 2, 0)];
  const ghostHarness = createHarness(ghostChart, {
    session: {
      clipboard: [{ ...createNote(1, 3, 0), positionX: Number.NaN }, createNote(1, 4, 0)],
      clipboardNoteLines: [0, 0],
    },
    gestures: {
      clipboardPointer: { x: 200, y: 200 },
      clipboardMode: { keepTime: true },
      cursorLineIndex: 0,
    },
  });
  draw.call(ghostHarness.receiver, 0);
  assert.equal(
    ghostHarness.skinCalls.length,
    2,
    "valid clipboard ghost and real chart note render after skipping NaN-positionX ghost",
  );
  const { saveCount, restoreCount } = ghostHarness.balance();
  assert.equal(saveCount, restoreCount, "context.save() and context.restore() remain balanced");
});

test("a pending Hold uses the same X precision as its committed batch render", () => {
  const chart = createChart();
  const positionX = 123.456789;
  chart.judgeLineList[0].notes = [createNote(2, 2, positionX, 4)];
  const batchCalls = [];
  const batch = {
    begin: () => true,
    beginRetained: () => false,
    finish() {},
    addHold: (_skin, _highlight, headX, _headY, _tailX, _tailY) => {
      // NoteBatch packs logical coordinates into Float32Array instance data.
      batchCalls.push(Number(new Float32Array([headX])[0]));
      return true;
    },
    addHead: () => true,
  };
  const harness = createHarness(chart, {
    noteBatch: batch,
    gestures: {
      pendingHold: { beat: [2, 0, 1], positionX, lineIndex: 0 },
      cursor: { x: 300, y: 100 },
    },
    viewport: {
      snappedBeat: () => 4,
    },
  });

  draw.call(harness.receiver, 0);

  assert.equal(batchCalls.length, 2, "the committed and pending Holds enter the GPU batch");
  assert.equal(harness.skinCalls.length, 0, "the pending Hold does not bypass the batch");
  assert.equal(
    batchCalls[0],
    batchCalls[1],
    "the pending ghost must share the committed batch's X precision",
  );
});

test("a clipboard Hold ghost and its committed note share the batch X precision", () => {
  const chart = createChart();
  const positionX = -321.987654;
  chart.judgeLineList[0].notes = [createNote(2, 2, positionX, 4)];
  const batchCalls = [];
  const batch = {
    begin: () => true,
    beginRetained: () => false,
    finish() {},
    addHold: (_skin, _highlight, headX) => {
      batchCalls.push(Number(new Float32Array([headX])[0]));
      return true;
    },
    addHead: () => true,
  };
  const harness = createHarness(chart, {
    noteBatch: batch,
    session: {
      clipboard: [createNote(2, 2, positionX, 4)],
      clipboardNoteLines: [0],
      clipboardRelativePlacement: true,
    },
    gestures: {
      clipboardPointer: { x: 200, y: 200 },
      clipboardMode: { keepTime: true },
      cursorLineIndex: 0,
    },
    viewport: {
      snappedBeatTriple: () => [2, 0, 1],
    },
  });

  draw.call(harness.receiver, 0);

  assert.equal(batchCalls.length, 2, "the clipboard ghost and committed Hold both enter the batch");
  assert.equal(harness.skinCalls.length, 0, "the clipboard ghost does not bypass the batch");
  assert.equal(
    batchCalls[0],
    batchCalls[1],
    "the clipboard ghost must share the committed note's X precision",
  );
});

test("a transaction-updated Hold is rendered from the same packed X coordinate", () => {
  const chart = createChart();
  const original = createNote(2, 2, -12, 4);
  chart.judgeLineList[0].notes = [original];
  const session = new EditorSession(chart);
  const positionX = 456.789123;
  const result = applyChartTransaction(session, {
    notes: { update: [{ id: original.id, patch: { positionX } }] },
  });
  assert.equal(result.status, "committed");

  const batchCalls = [];
  const batch = {
    begin: () => true,
    beginRetained: () => false,
    finish() {},
    addHold: (_skin, _highlight, headX) => {
      batchCalls.push(Number(new Float32Array([headX])[0]));
      return true;
    },
    addHead: () => true,
  };
  const harness = createHarness(session.chart, { noteBatch: batch });

  draw.call(harness.receiver, 0);

  assert.deepEqual(
    batchCalls,
    [Number(new Float32Array([200 + positionX * 0.1])[0])],
    "transaction output must reach the canonical note batch without another X conversion",
  );
});
