/**
 * Adapter-level checks for read-only editor context and filtered chart reads.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createMcpAdapter } from "../../../core/edit/mcp/adapter.ts";
import { connectChartApi, createChartApi } from "../../../core/edit/chart/api.ts";
import { connectPlaybackApi } from "../../../core/edit/playback/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart, createLine, createNote } from "../../../core/global/chart/chart.ts";
import { selection } from "../../../core/api/selection.ts";

function makeAdapter(chart, extras = {}) {
  const chartApi = createChartApi({ chart: () => chart });
  const adapter = createMcpAdapter({
    state: () => ({
      lifecycle: "open",
      operation: "idle",
      source: "unknown",
      dirty: true,
      name: "fixture",
      title: "fixture",
      path: null,
      format: "memory",
      revisions: { chartFingerprint: "fixture-fp", diskSnapshot: null, generation: 1 },
    }),
    hasDocument: () => true,
    chart: () => chartApi,
    ...extras,
  });
  return {
    ...adapter,
    async handle(...args) {
      const disconnect = connectChartApi({ chart: () => chart });
      try {
        return await adapter.handle(...args);
      } finally {
        disconnect();
      }
    },
  };
}

test("editor.context returns the current selection and playback state read-only", async () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  line.notes.push(createNote(1, 1, 0), createNote(1, 4, 100));
  const selectedId = line.notes[0].id;
  const session = new EditorSession(chart);
  const disconnectSelection = connectSelectionApi({ session: () => session });
  const disconnectTransaction = connectTransactionApi({ session: () => session });
  const playbackState = {
    loaded: true,
    playing: false,
    pending: false,
    audioSeconds: 0.25,
    chartSeconds: 0.5,
    beat: 1,
    duration: 120,
    rate: 1,
    offsetSeconds: 0,
    lineIndex: 0,
  };
  const disconnectPlayback = connectPlaybackApi({
    chart: () => chart,
    tempo: () => ({ seconds: () => 0 }),
    state: () => playbackState,
    play: async () => {},
    pause: () => {},
    seek: () => {},
    setRate: () => {},
    render: () => {},
    textures: () => [],
    metrics: { start: () => {}, stop: () => {}, report: () => ({}) },
  });
  try {
    const selected = selection.notes.select({ lineIndex: 0, indices: [0] });
    assert.equal(selected.ok, true);
    const beforeFingerprint = JSON.stringify(chart);
    const adapter = makeAdapter(chart, {
      session: () => session,
      viewport: () => ({ startBeat: 2, endBeat: 20 }),
    });
    const result = await adapter.handle({ method: "editor.context" });
    assert.equal(result.ok, true);
    assert.deepEqual(result.value.selection.notes, [{ id: selectedId, lineIndex: 0, index: 0 }]);
    assert.equal(result.value.selection.lineIndex, 0);
    assert.equal(result.value.playback.beat, 1);
    assert.equal(result.value.playback.chartSeconds, 0.5);
    assert.equal(result.value.playback.playing, false);
    assert.equal(typeof result.value.history, "object");
    assert.equal(result.value.history.canUndo, true);
    assert.ok(Array.isArray(result.value.history.undoEntries));
    assert.ok(result.value.history.undoEntries.length > 0);
    assert.deepEqual(result.value.viewport, { startBeat: 2, endBeat: 20 });
    assert.equal(
      JSON.stringify(chart),
      beforeFingerprint,
      "context read must not mutate the chart",
    );
  } finally {
    disconnectTransaction();
    disconnectPlayback();
    disconnectSelection();
  }
});

test("chart.read exposes complete filtered collections plus timing", async () => {
  const chart = createChart();
  const line = chart.judgeLineList[0];
  line.notes.push(createNote(1, 1, 0), createNote(1, 4, 100), createNote(2, 8, -100));
  const adapter = makeAdapter(chart);
  try {
    const beatSlice = await adapter.handle({
      method: "chart.read",
      params: { collection: "notes", fromBeat: [2, 0, 1], toBeat: [5, 0, 1] },
    });
    assert.equal(beatSlice.ok, true);
    assert.equal(beatSlice.value.length, 1);
    assert.equal(beatSlice.value[0].note.startTime[0], 4);

    const lineSlice = await adapter.handle({
      method: "chart.read",
      params: { collection: "notes", lineIndex: 0, noteType: 2 },
    });
    assert.equal(lineSlice.ok, true);
    assert.equal(lineSlice.value.length, 1);
    assert.equal(lineSlice.value[0].note.type, 2);

    const timing = await adapter.handle({ method: "chart.read", params: { collection: "timing" } });
    assert.equal(timing.ok, true);
    assert.equal(timing.value.length, 1);
    assert.equal(timing.value[0].bpm, 120);

    chart.blockAreaList = [
      {
        id: "area-1",
        Name: "Noise A",
        bottomLeft: { x: -100, y: -100 },
        topRight: { x: 100, y: 100 },
        appearTime: [0, 0, 1],
        disappearTime: [1000000, 0, 1],
        activeIntervals: [],
        moveXEvents: [],
        moveYEvents: [],
        rotateEvents: [],
        scaleXEvents: [],
        scaleYEvents: [],
      },
    ];
    const blockAreas = await adapter.handle({
      method: "chart.read",
      params: { collection: "blockAreas", fromBeat: [10, 0, 1], toBeat: [12, 0, 1] },
    });
    assert.equal(blockAreas.ok, true);
    assert.equal(blockAreas.value.length, 1);
    assert.equal(blockAreas.value[0].Name, "Noise A");
  } finally {
    // The adapter has no listeners to remove.
  }
});

test("chart.summary exposes line summaries without cloning notes", async () => {
  const chart = createChart();
  chart.judgeLineList[0].notes.push(createNote(1, 1, 0), createNote(1, 4, 100));
  chart.blockAreaList = [
    {
      id: "area-1",
      Name: "Noise A",
      bottomLeft: { x: -100, y: -100 },
      topRight: { x: 100, y: 100 },
      appearTime: [0, 0, 1],
      disappearTime: [8, 0, 1],
      activeIntervals: [],
      moveXEvents: [],
      moveYEvents: [],
      rotateEvents: [],
      scaleXEvents: [],
      scaleYEvents: [],
    },
  ];
  const adapter = makeAdapter(chart);
  const result = await adapter.handle({ method: "chart.summary" });
  assert.equal(result.ok, true);
  assert.equal(result.value.lines.length, 1);
  assert.equal(result.value.lines[0].noteCount, 2);
  assert.ok(result.value.lines[0].startBeat <= 1);
  assert.ok(result.value.lines[0].endBeat >= 4);
  assert.equal(result.value.lines[0].id, chart.judgeLineList[0].id);
  assert.equal(result.value.metadata.name, chart.META.name);
  assert.equal(typeof result.value.range.startBeat, "number");
  assert.equal(result.value.blockAreaCount, 1);
  assert.equal(result.value.revisions.chartFingerprint, "fixture-fp");
});

test("filtered reads sort by beat, filter multiple lines, and accept seconds", async () => {
  const chart = createChart();
  const line0 = chart.judgeLineList[0];
  // Store beats out of order to prove the filtered result is beat-sorted.
  line0.notes.push(createNote(1, 4, 0), createNote(1, 0, 10), createNote(1, 2, 20));
  const line1 = createLine("Line 1");
  line1.notes.push(createNote(1, 1, 0));
  chart.judgeLineList.push(line1);
  const adapter = makeAdapter(chart);

  const filtered = await adapter.handle({
    method: "chart.read",
    params: { collection: "notes", fromBeat: [0, 0, 1], toBeat: [5, 0, 1] },
  });
  assert.equal(filtered.ok, true);
  assert.deepEqual(
    filtered.value.map((item) => item.note.startTime[0]),
    [0, 1, 2, 4],
  );

  const multiLine = await adapter.handle({
    method: "chart.read",
    params: {
      collection: "notes",
      lineIds: [line0.id, line1.id],
      fromBeat: [0, 0, 1],
      toBeat: [2, 0, 1],
      limit: 10,
    },
  });
  assert.equal(multiLine.ok, true);
  assert.deepEqual(
    multiLine.value.map((item) => [item.lineIndex, item.note.startTime[0]]),
    [
      [0, 0],
      [1, 1],
      [0, 2],
    ],
  );

  const multiIndex = await adapter.handle({
    method: "chart.read",
    params: {
      collection: "notes",
      lineIndices: [0, 1],
      fromBeat: [0, 0, 1],
      toBeat: [2, 0, 1],
      limit: 10,
    },
  });
  assert.equal(multiIndex.ok, true);
  assert.deepEqual(
    multiIndex.value.map((item) => [item.lineIndex, item.note.startTime[0]]),
    multiLine.value.map((item) => [item.lineIndex, item.note.startTime[0]]),
  );

  // At 120 BPM, 0.5..1.5 seconds maps to beats 1..3: only beats 1 and 2 match.
  const seconds = await adapter.handle({
    method: "chart.read",
    params: { collection: "notes", fromSeconds: 0.5, toSeconds: 1.5 },
  });
  assert.equal(seconds.ok, true);
  assert.deepEqual(
    seconds.value.map((item) => item.note.startTime[0]),
    [1, 2],
  );
});
