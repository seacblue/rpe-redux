/** Timeline render caches project invalid durations without changing source indexes. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  createChart,
  createEvent,
  createLine,
  createNote,
} from "../../../core/global/chart/chart.ts";
import { fromNumber } from "../../../core/global/chart/timing/beat.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import {
  checkedNotes,
  isTimelineNoteRenderable,
  readTimelineBeatValue,
  timelineNoteRenderRangeInto,
  timelineRenderRange,
  timelineRenderRangeInto,
} from "../../../core/edit/timeline/model.ts";
import { refreshNoteIndex } from "../../../core/edit/timeline/noteIndex.ts";
import { TimelineCache } from "../../../frontend/screens/editor/workspace/timeline/drawing/timelineCache.ts";
import {
  draw,
  drawMultiLineNotes,
} from "../../../frontend/screens/editor/workspace/timeline/notes/noteDrawing.ts";

test("timeline render ranges can reuse one target without changing projection", () => {
  const target = { start: 99, end: 99, invalid: true };
  const first = timelineRenderRangeInto(fromNumber(2), fromNumber(5), 4, target);
  assert.equal(first, target);
  assert.deepEqual(first, { start: 2, end: 5, invalid: false });

  const second = timelineRenderRangeInto(fromNumber(8), fromNumber(8), 4, target);
  assert.equal(second, target);
  assert.deepEqual(second, { start: 8, end: 8.25, invalid: true });
});

test("event render queries keep source indexes and project reversed events", () => {
  const chart = createChart();
  const reversed = createEvent(0, 1, 4, 2);
  const valid = createEvent(1, 2, 3, 5);
  const cache = new TimelineCache();

  assert.deepEqual(
    cache.eventEntries(chart, [reversed, valid], 0, 10, 11).map((entry) => entry.index),
    [0, 1],
  );
  assert.equal(cache.eventEntries(chart, [reversed, valid], 0, 10, 11)[0].start, 4);
  assert.equal(cache.eventEntries(chart, [reversed, valid], 0, 10, 11)[0].end, 4 + 1 / 11);
});

test("a zero-length hooked event still reports an invalid range", () => {
  const chart = createChart();
  const hooked = { ...createEvent(0, 0, 4, 4), inst: 1 };
  const cache = new TimelineCache();
  const [entry] = cache.eventEntries(chart, [hooked], 0, 10, 11);

  assert.equal(entry.start, 4);
  assert.equal(entry.end, 4 + 1 / 11);
  assert.equal(entry.invalid, true);
  assert.equal(timelineRenderRange(hooked.startTime, hooked.endTime, 11).invalid, true);
});

test("a reversed hooked event still reports an invalid range", () => {
  const chart = createChart();
  const reversed = { ...createEvent(0, 0, 5, 4), inst: 1 };
  const [entry] = new TimelineCache().eventEntries(chart, [reversed], 0, 10, 11);

  assert.equal(entry.invalid, true);
});

test("event render range cache follows grid density changes", () => {
  const chart = createChart();
  const reversed = createEvent(0, 1, 4, 2);
  const cache = new TimelineCache();

  assert.equal(cache.eventEntries(chart, [reversed], 0, 10, 4)[0].end, 4.25);
  assert.equal(cache.eventEntries(chart, [reversed], 0, 10, 8)[0].end, 4.125);
});

test("cached event entries match direct range projection", () => {
  const chart = createChart();
  const events = [createEvent(0, 1, 8, 4), createEvent(1, 2, 0, 3), createEvent(2, 3, 5, 5)];
  const cache = new TimelineCache();

  for (const gridCount of [1, 4, 16]) {
    const actual = cache
      .eventEntries(chart, events, -1, 12, gridCount)
      .map(({ index, start, end, invalid }) => ({ index, start, end, invalid }));
    const expected = events.map((event, index) => {
      const range = timelineRenderRange(event.startTime, event.endTime, gridCount);
      return { index, start: range.start, end: range.end, invalid: range.invalid };
    });
    assert.deepEqual(actual, expected);
  }
});

test("event lane ranges follow a replaced track under one chart identity", () => {
  const chart = createChart();
  const cache = new TimelineCache();
  const types = ["moveXEvents"];
  const event = createEvent(0, 100, 0, 4);
  const layer = { moveXEvents: [event] };

  const first = cache.events(chart, "0:false:0", types, layer);
  assert.equal(first.ranges[0].get(0).max, 100);

  // A paged document keeps the facade chart object; the replaced array is the
  // only signal that the derived lane range is stale.
  const edited = { ...event, end: 200 };
  const replaced = { moveXEvents: [edited] };
  const second = cache.events(chart, "0:false:0", types, replaced);
  assert.equal(second.ranges[0].get(0).max, 200);

  const reused = cache.events(chart, "0:false:0", types, replaced);
  assert.equal(reused, second, "an unchanged source array reuses the compiled lane");
});

test("note render queries project reversed holds without renumbering valid notes", () => {
  const reversed = createNote(2, 8, 0, 10);
  reversed.endTime = fromNumber(4);
  const valid = createNote(2, 2, 0, 3);
  const notes = [reversed, valid];
  const cache = new TimelineCache();
  cache.refreshNotes(0, notes);

  assert.deepEqual(
    cache.visibleNotes(0, 0, 10).map((entry) => entry.index),
    [1, 0],
  );
});

test("visual note array replacements reuse timing and non-overlap render caches", () => {
  const chart = createChart();
  const first = createNote(1, 0, 4);
  chart.judgeLineList[0].notes = [first];
  const cache = new TimelineCache();
  const tempo = new TempoMap(chart.BPMList);

  cache.refreshNotes(0, chart.judgeLineList[0].notes);
  const beforeData = cache.noteRenderDataSet(cache.noteIndex(0).notes, tempo, 1, 4);
  const beforeOverlap = cache.noteOverlapRanks(cache.noteIndex(0).notes, 0.01);

  const changed = { ...first, color: [1, 2, 3, 4] };
  cache.refreshNotes(0, [changed], {
    lineIndex: 0,
    noteIndexes: [0],
    kind: "visual",
    overlapChanged: false,
  });
  const afterData = cache.noteRenderDataSet(cache.noteIndex(0).notes, tempo, 1, 4);
  const afterOverlap = cache.noteOverlapRanks(cache.noteIndex(0).notes, 0.01);

  assert.strictEqual(afterData, beforeData);
  assert.strictEqual(afterOverlap, beforeOverlap);
  assert.equal(cache.noteIndex(0).index.rebuildCount, 1);
  assert.equal(cache.noteIndex(0).index.incrementalUpdateCount, 0);
});

test("merged note range queries return only lines that overlap the window", () => {
  const chart = createChart();
  chart.judgeLineList = [createLine("early"), createLine("late"), createLine("hold")];
  chart.judgeLineList[0].notes = [createNote(1, 0, 0)];
  chart.judgeLineList[1].notes = [createNote(1, 10, 0)];
  chart.judgeLineList[2].notes = [createNote(2, -1, 0, 1)];
  const cache = new TimelineCache();

  const query = cache.noteLinesInBeatRange(chart, -0.25, 0.25);

  assert.deepEqual(query.indices, [0, 2]);
  assert.equal(query.marks[0], query.generation);
  assert.notEqual(query.marks[1], query.generation);
  assert.equal(query.marks[2], query.generation);
});

test("merged note range queries reuse unchanged line sources after a chart replacement", () => {
  const chart = createChart();
  chart.judgeLineList = [createLine("early"), createLine("late")];
  chart.judgeLineList[0].notes = [createNote(1, 0, 0)];
  chart.judgeLineList[1].notes = [createNote(1, 10, 0)];
  const cache = new TimelineCache();
  cache.noteLinesInBeatRange(chart, -0.25, 0.25);

  const moved = { ...chart.judgeLineList[0], notes: [createNote(1, 20, 0)] };
  const replacement = { ...chart, judgeLineList: [moved, chart.judgeLineList[1]] };
  assert.deepEqual(cache.noteLinesInBeatRange(replacement, -0.25, 0.25).indices, []);
  assert.deepEqual(cache.noteLinesInBeatRange(replacement, 19.75, 20.25).indices, [0]);
});

test("merged note range queries reuse intervals for visual-only X changes", () => {
  const chart = createChart();
  chart.judgeLineList = [createLine("early"), createLine("late")];
  chart.judgeLineList[0].notes = [createNote(1, 0, 0)];
  chart.judgeLineList[1].notes = [createNote(1, 10, 0)];
  const cache = new TimelineCache();
  cache.noteLinesInBeatRange(chart, -0.25, 0.25);
  const rebuilt = cache.noteIndex(0).index.rebuildCount;

  const moved = { ...chart.judgeLineList[0].notes[0], positionX: 300 };
  const replacement = {
    ...chart,
    judgeLineList: [{ ...chart.judgeLineList[0], notes: [moved] }, chart.judgeLineList[1]],
  };
  cache.setNoteChangeHints([
    { lineIndex: 0, noteIndexes: [0], kind: "visual", overlapChanged: false },
  ]);

  assert.deepEqual(cache.noteLinesInBeatRange(replacement, -0.25, 0.25).indices, [0]);
  assert.equal(cache.noteIndex(0).index.rebuildCount, rebuilt);
});

/** Build a non-Hold note whose `endTime` getter counts reads and throws if touched. */
function poisonedNonHold(type, beat, positionX = 0, readCounter) {
  const note = createNote(type, beat, positionX);
  Object.defineProperty(note, "endTime", {
    enumerable: false,
    configurable: true,
    get() {
      readCounter.count += 1;
      throw new Error("non-Hold endTime must not be read");
    },
  });
  return note;
}

test("isTimelineNoteRenderable and timelineNoteRenderRangeInto follow point-note and Hold rules", () => {
  const reads = { count: 0 };
  const range = { start: 99, end: 99, invalid: true };

  for (const type of [1, 3, 4]) {
    const inverted = { ...createNote(type, 6, 0), endTime: fromNumber(2) };
    const stale = { ...createNote(type, 4, 0), endTime: fromNumber(12) };
    const missingEnd = { type, positionX: 0, startTime: fromNumber(5), endTime: undefined };
    const malformedEnd = { type, positionX: 0, startTime: fromNumber(5), endTime: [1, 0, 0] };
    const poisoned = poisonedNonHold(type, 7, 0, reads);

    for (const [note, expectedBeat] of [
      [inverted, 6],
      [stale, 4],
      [missingEnd, 5],
      [malformedEnd, 5],
      [poisoned, 7],
    ]) {
      assert.equal(isTimelineNoteRenderable(note), true);
      assert.equal(timelineNoteRenderRangeInto(note, 4, range), true);
      assert.deepEqual(range, { start: expectedBeat, end: expectedBeat, invalid: false });
    }
  }
  assert.equal(reads.count, 0, "non-Hold renderability and range never read endTime");

  const normalHold = createNote(2, 2, 0, 5);
  const zeroHold = createNote(2, 6, 0, 6);
  const reversedHold = { ...createNote(2, 8, 0, 10), endTime: fromNumber(4) };
  const stringReversedHold = { ...reversedHold, type: "2" };

  assert.equal(isTimelineNoteRenderable(normalHold), true);
  assert.equal(timelineNoteRenderRangeInto(normalHold, 4, range), true);
  assert.deepEqual(range, { start: 2, end: 5, invalid: false });

  for (const [hold, expectedStart] of [
    [zeroHold, 6],
    [reversedHold, 8],
    [stringReversedHold, 8],
  ]) {
    assert.equal(isTimelineNoteRenderable(hold), true);
    assert.equal(timelineNoteRenderRangeInto(hold, 4, range), true);
    assert.deepEqual(range, { start: expectedStart, end: expectedStart + 0.25, invalid: true });
  }

  const sparseBeat = [1, 0, 1];
  delete sparseBeat[1];
  const malformedBeats = [
    undefined,
    null,
    5,
    [1, 0, 0],
    [1, 0, -1],
    sparseBeat,
    [Number.NaN, 0, 1],
    [1.5, 0, 1],
    [1, 0],
  ];
  for (const badBeat of malformedBeats) {
    assert.equal(readTimelineBeatValue(badBeat), null);
    const badTap = { type: 1, positionX: 0, startTime: badBeat };
    Object.defineProperty(badTap, "endTime", {
      get() {
        reads.count += 1;
        throw new Error("must not read endTime");
      },
    });
    assert.equal(isTimelineNoteRenderable(badTap), false);
    assert.equal(timelineNoteRenderRangeInto(badTap, 4, range), false);
    assert.deepEqual(range, { start: 0, end: 0, invalid: true });

    for (const holdType of [2, "2"]) {
      const badHoldStart = { type: holdType, positionX: 0, startTime: badBeat, endTime: [4, 0, 1] };
      const badHoldEnd = { type: holdType, positionX: 0, startTime: [2, 0, 1], endTime: badBeat };
      assert.equal(isTimelineNoteRenderable(badHoldStart), false);
      assert.equal(isTimelineNoteRenderable(badHoldEnd), false);
      assert.equal(timelineNoteRenderRangeInto(badHoldStart, 4, range), false);
      assert.equal(timelineNoteRenderRangeInto(badHoldEnd, 4, range), false);
    }
  }
  assert.equal(isTimelineNoteRenderable(null), false);
  assert.equal(isTimelineNoteRenderable(undefined), false);
  assert.equal(timelineNoteRenderRangeInto(null, 4, range), false);
  assert.equal(reads.count, 0);
});

test("non-Hold timeline indexing, bounds, and render data anchor at startTime without reading endTime", () => {
  const reads = { count: 0 };
  const invertedTap = { ...createNote(1, 8, -100), endTime: fromNumber(2) };
  const staleDrag = { ...createNote(4, 4, 0), endTime: fromNumber(20) };
  const poisonedFlick = poisonedNonHold(3, 6, 100, reads);
  const notes = [invertedTap, staleDrag, poisonedFlick];

  const indexes = new Map();
  refreshNoteIndex(indexes, 0, notes);
  assert.equal(reads.count, 0);

  const chart = createChart();
  chart.judgeLineList[0].notes = notes;
  const tempo = new TempoMap(chart.BPMList);
  const cache = new TimelineCache();
  cache.refreshNotes(0, notes);

  assert.deepEqual(cache.visibleNotes(0, 1.5, 2.5), []);
  assert.deepEqual(cache.visibleNotes(0, 15, 25), []);
  assert.deepEqual(
    cache.visibleNotes(0, 3.5, 8.5).map((entry) => entry.index),
    [1, 2, 0],
  );
  const bounds = cache.noteBeatBounds(notes);
  assert.deepEqual(bounds, { start: 4, end: 8 });
  assert.deepEqual(Object.keys(bounds).sort(), ["end", "start"]);
  assert.equal(cache.hasNotesInBeatRange(0, 1.5, 2.5), false);
  assert.equal(cache.hasNotesInBeatRange(0, 15, 25), false);
  assert.equal(cache.hasNotesInBeatRange(0, 5.5, 6.5), true);
  assert.deepEqual(cache.noteLinesInBeatRange(chart, 1.5, 2.5).indices, []);
  assert.deepEqual(cache.noteLinesInBeatRange(chart, 5.5, 6.5).indices, [0]);

  const data = cache.noteRenderDataSet(notes, tempo, 1, 4);
  for (const [index, expectedBeat] of [
    [0, 8],
    [1, 4],
    [2, 6],
  ]) {
    assert.equal(data[index].start, expectedBeat);
    assert.equal(data[index].end, expectedBeat);
    assert.equal(data[index].endSeconds, data[index].startSeconds);
    assert.equal(data[index].invalid, false);
  }
  assert.equal(reads.count, 0, "full timeline cache pipeline never reads non-Hold endTime");
  assert.deepEqual(invertedTap.endTime, fromNumber(2), "raw inverted endTime stays unmutated");
  assert.deepEqual(staleDrag.endTime, fromNumber(20), "raw stale endTime stays unmutated");
});

test("Hold bounds clamp reversed ends and paint order treats coerced string Holds as Holds", () => {
  const normalHold = createNote(2, 2, 0, 5);
  const zeroHold = createNote(2, 6, 0, 6);
  const reversedHold = { ...createNote(2, 8, 0, 10), endTime: fromNumber(4) };
  const stringReversedHold = { ...createNote(2, 10, 0, 12), type: "2", endTime: fromNumber(3) };
  const tap = createNote(1, 5, 0);
  const notes = [tap, normalHold, zeroHold, reversedHold, stringReversedHold];

  const chart = createChart();
  const tempo = new TempoMap(chart.BPMList);
  const cache = new TimelineCache();
  cache.refreshNotes(0, notes);

  assert.deepEqual(cache.noteBeatBounds([reversedHold, stringReversedHold]), {
    start: 8,
    end: 10,
  });
  assert.deepEqual(cache.noteBeatBounds(notes), { start: 2, end: 10 });
  assert.deepEqual(
    cache.visibleNotes(0, 3, 4.5).map((entry) => entry.index),
    [1],
    "reversed Hold at 8->4 does not match window [3, 4.5]",
  );
  const paintOrder = cache.paintOrderedNotes(0, 0, 12).map((entry) => entry.index);
  assert.equal(paintOrder.at(-1), 0, "all Holds including string type '2' paint before Tap heads");

  const data = cache.noteRenderDataSet(notes, tempo, 1, 4);
  assert.deepEqual(
    { start: data[1].start, end: data[1].end, invalid: data[1].invalid },
    { start: 2, end: 5, invalid: false },
  );
  assert.deepEqual(
    { start: data[2].start, end: data[2].end, invalid: data[2].invalid },
    { start: 6, end: 6.25, invalid: true },
  );
  assert.deepEqual(
    { start: data[3].start, end: data[3].end, invalid: data[3].invalid },
    { start: 8, end: 8.25, invalid: true },
  );
  assert.deepEqual(
    { start: data[4].start, end: data[4].end, invalid: data[4].invalid },
    { start: 10, end: 10.25, invalid: true },
  );
});

test("sparse arrays, malformed beats, and prototype pollution stay safe in TimelineCache", () => {
  const tapAt2 = createNote(1, 2, 0);
  const tapAt6 = createNote(1, 6, 0);
  const sparseBeat = [1, 0, 1];
  delete sparseBeat[1];
  const malformedStart = { ...createNote(1, 1, 0), startTime: sparseBeat };
  const badDenominator = { ...createNote(1, 1, 0), startTime: [1, 0, 0] };
  const badHoldEnd = { ...createNote(2, 3, 0, 5), endTime: sparseBeat };
  const sparse = [];
  sparse[0] = tapAt2;
  sparse[2] = tapAt6;
  sparse[3] = null;
  sparse[4] = malformedStart;
  sparse[5] = badDenominator;
  sparse[6] = badHoldEnd;

  const chart = createChart();
  const tempo = new TempoMap(chart.BPMList);
  const cache = new TimelineCache();

  Object.defineProperty(Array.prototype, 1, {
    value: 999,
    configurable: true,
    writable: true,
  });
  try {
    cache.refreshNotes(0, sparse);
    assert.deepEqual(
      cache.visibleNotes(0, 0, 10).map((entry) => entry.index),
      [0, 2],
    );
    assert.deepEqual(
      cache.paintOrderedNotes(0, 0, 10).map((entry) => entry.index),
      [0, 2],
    );
    assert.deepEqual(cache.noteBeatBounds(sparse), { start: 2, end: 6 });

    const data = cache.noteRenderDataSet(sparse, tempo, 1, 4);
    assert.equal(data[0].invalid, false);
    assert.deepEqual(
      { start: data[1].start, end: data[1].end, invalid: data[1].invalid },
      { start: Number.NEGATIVE_INFINITY, end: Number.NEGATIVE_INFINITY, invalid: true },
    );
    assert.equal(data[2].invalid, false);
    assert.deepEqual(
      { start: data[4].start, end: data[4].end, invalid: data[4].invalid },
      { start: Number.NEGATIVE_INFINITY, end: Number.NEGATIVE_INFINITY, invalid: true },
    );
    assert.deepEqual(
      { start: data[6].start, end: data[6].end, invalid: data[6].invalid },
      { start: Number.NEGATIVE_INFINITY, end: Number.NEGATIVE_INFINITY, invalid: true },
    );

    const visualSparse = sparse.slice();
    delete visualSparse[1];
    cache.refreshNotes(0, visualSparse, {
      lineIndex: 0,
      noteIndexes: [0],
      kind: "visual",
      overlapChanged: false,
    });
    assert.deepEqual(
      cache.visibleNotes(0, 0, 10).map((entry) => entry.index),
      [0, 2],
    );

    const badOnly = [];
    badOnly[1] = null;
    badOnly[2] = malformedStart;
    const sparseChart = createChart();
    sparseChart.judgeLineList = [];
    sparseChart.judgeLineList[0] = { ...createLine("bad"), notes: badOnly };
    sparseChart.judgeLineList[2] = { ...createLine("good"), notes: [tapAt6] };
    const cache2 = new TimelineCache();
    cache2.refreshNotes(0, badOnly);
    assert.deepEqual(cache2.noteBeatBounds(badOnly), { start: 0, end: 0 });
    assert.equal(cache2.hasNotesInBeatRange(0, -1, 1), false);
    assert.deepEqual(cache2.noteLinesInBeatRange(sparseChart, -1, 1).indices, []);
    assert.deepEqual(cache2.noteLinesInBeatRange(sparseChart, 5, 7).indices, [2]);
  } finally {
    delete Array.prototype[1];
  }

  assert.throws(() => checkedNotes([{ ...createNote(1, 1, 0), positionX: Number.NaN }]), TypeError);
});

/** Build a pure-Node recording harness for `draw` and `drawMultiLineNotes`. */
function createNoteDrawingHarness(chart, overrides = {}) {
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
  const skinCalls = [];
  const makeContext = () => {
    const ctx = {
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      globalAlpha: 1,
      filter: "none",
      font: "",
      textAlign: "left",
      save() {},
      restore() {},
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
      fillRect(x, y, width, height) {
        fills.push({ fillStyle: ctx.fillStyle, alpha: ctx.globalAlpha, x, y, width, height });
      },
      strokeRect() {},
    };
    return ctx;
  };
  const makeCanvas = () => {
    const ctx = makeContext();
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
  const cache = new TimelineCache();
  cache.palette = () => palette;
  const noopBatch = {
    begin: () => false,
    beginRetained: () => false,
    finish() {},
    addHold: () => false,
    addHead: () => false,
  };
  const skin =
    overrides.skin !== undefined
      ? overrides.skin
      : {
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
  const receiver = {
    cache,
    notesCanvas: makeCanvas(),
    notesCue: makeCanvas(),
    notesBackdrop: makeCanvas(),
    notesGridBatch: noopBatch,
    noteBatch: noopBatch,
    noteSolidBatch: noopBatch,
    remoteSelectedNoteIds: new Set(),
    appearance: {
      skin,
      noteOpacity: 1,
      overlapThreshold: 0.01,
      clipboardGhostOpacity: 0.5,
      clipboardGhostEnabled: true,
      multiLineNonCurrentOpacity: 0.5,
      multiLineNoteLineNumbers: false,
      subdivisionColors: [],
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
      noteBeatRangeForLine: () => [0, 10],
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
    },
    getSession: () => session,
    getPreviewSession: () => null,
    visible: () => {
      cache.refreshNotes(session.lineIndex, session.notes);
      return cache.visibleNotes(session.lineIndex, 0, 10);
    },
    movedNote: overrides.movedNote ?? ((note) => note),
    grid() {},
    drawMultiLineGrid() {},
    drawMultiLinePanelLabels() {},
    drawMultiLineBeatLabels() {},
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
    skinCalls,
    context: receiver.notesCanvas.getContext(),
  };
}

test("noteDrawing single-line, multi-line, and clipboard ghost skip non-Hold endTime and hatch invalid Holds", () => {
  const reads = { count: 0 };
  const invertedTap = { ...createNote(1, 4, -50), endTime: fromNumber(1) };
  const staleFlick = { ...createNote(3, 5, 0), endTime: fromNumber(20) };
  const poisonedDrag = poisonedNonHold(4, 6, 50, reads);
  const reversedHold = { ...createNote(2, 7, 100, 9), endTime: fromNumber(2) };
  const stringZeroHold = { ...createNote(2, 8, 150, 8), type: "2" };

  const chart = createChart();
  chart.judgeLineList[0].notes = [
    invertedTap,
    staleFlick,
    poisonedDrag,
    reversedHold,
    stringZeroHold,
  ];
  const single = createNoteDrawingHarness(chart);
  draw.call(single.receiver, 0);

  assert.equal(reads.count, 0, "single-line draw never reads non-Hold endTime");
  assert.equal(single.skinCalls.filter((call) => call.kind === "head").length, 3);
  assert.equal(single.skinCalls.filter((call) => call.kind === "hold").length, 2);
  const invalidFills = () =>
    single.fills.filter((fill) => fill.fillStyle === single.palette.overlayInvalidFill);
  assert.equal(invalidFills().length, 2, "only reversed and zero-length Holds get error hatch");

  // Selected drag path + sparse/out-of-bounds selection index must not read non-Hold endTime or throw.
  single.fills.length = 0;
  single.skinCalls.length = 0;
  single.session.selection = new Set([0, 2, 3, 4, 99]);
  single.receiver.gestures.drag = { kind: "move", lineIndex: 0 };
  draw.call(single.receiver, 0);
  assert.equal(reads.count, 0);
  assert.equal(invalidFills().length, 2);
  assert.deepEqual(invertedTap.endTime, fromNumber(1));
  assert.deepEqual(staleFlick.endTime, fromNumber(20));

  // Multi-line path: unmoved, off-window stale non-Hold culling, moved valid, and moved malformed beat.
  const multiChart = createChart();
  const offscreenStaleTap = { ...createNote(1, 20, 0), endTime: fromNumber(5) };
  multiChart.judgeLineList = [
    { ...createLine("L0"), notes: [invertedTap, poisonedDrag, offscreenStaleTap] },
    { ...createLine("L1"), notes: [reversedHold, stringZeroHold] },
  ];
  const multi = createNoteDrawingHarness(multiChart, {
    session: {
      notesMode: "multi_merged",
      multiLineActive: true,
      multiLineMode: "notes",
      multiLineSelection: new Map([
        [0, new Set([0, 1])],
        [1, new Set([0, 1])],
      ]),
    },
    gestures: { drag: { kind: "move", lineIndex: 0 } },
    movedNote: (note) => (note === invertedTap ? { ...note, startTime: [1, 0, 0] } : note),
  });
  drawMultiLineNotes.call(multi.receiver, multi.context, 400, 600);
  assert.equal(reads.count, 0, "multi-line draw never reads non-Hold endTime");
  assert.equal(
    multi.skinCalls.filter((call) => call.kind === "head").length,
    1,
    "malformed moved note skipped and off-window stale Tap culled; poisoned Drag renders",
  );
  assert.equal(multi.skinCalls.filter((call) => call.kind === "hold").length, 2);
  assert.equal(
    multi.fills.filter((fill) => fill.fillStyle === multi.palette.overlayInvalidFill).length,
    2,
  );

  // Clipboard ghost path (keepTime: true) with inverted, missing/poisoned, stale non-Holds and invalid Holds.
  const ghostChart = createChart();
  ghostChart.judgeLineList[0].notes = [];
  const offscreenGhostTap = { ...createNote(1, 40, 0), endTime: fromNumber(4) };
  const ghostHarness = createNoteDrawingHarness(ghostChart, {
    session: {
      clipboard: [invertedTap, poisonedDrag, offscreenGhostTap, reversedHold, stringZeroHold],
      clipboardNoteLines: [0, 0, 0, 0, 0],
    },
    gestures: {
      clipboardPointer: { x: 200, y: 200 },
      clipboardMode: { keepTime: true },
      cursorLineIndex: 0,
    },
  });
  draw.call(ghostHarness.receiver, 0);
  const ghostHeads = ghostHarness.skinCalls.filter((call) => call.kind === "head");
  const ghostHolds = ghostHarness.skinCalls.filter((call) => call.kind === "hold");
  assert.equal(reads.count, 0, "clipboard ghost draw never reads non-Hold endTime");
  assert.equal(
    ghostHeads.length,
    2,
    "in-window inverted and missing-endTime non-Hold ghosts render while off-window stale Tap culls",
  );
  assert.equal(ghostHolds.length, 2, "reversed and zero-length Hold ghosts project upward");
  for (const holdCall of ghostHolds) {
    assert.ok(holdCall.tail < holdCall.head, "projected invalid Hold ghost has upward span");
  }
  assert.equal(
    ghostHarness.fills.filter((fill) => fill.fillStyle === ghostHarness.palette.overlayInvalidFill)
      .length,
    2,
    "invalid Hold clipboard ghosts receive the invalid-range tint",
  );
  assert.deepEqual(invertedTap.endTime, fromNumber(1));
});
