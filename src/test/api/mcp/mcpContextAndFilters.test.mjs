/**
 * Adapter-level checks for read-only editor context and filtered chart reads.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createMcpAdapter } from "../../../core/edit/mcp/adapter.ts";
import { createChartApi } from "../../../core/edit/chart/api.ts";
import { connectPlaybackApi } from "../../../core/edit/playback/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart, createNote } from "../../../core/global/chart/chart.ts";
import { selection } from "../../../core/api/selection.ts";

function makeAdapter(chart) {
  const chartApi = createChartApi({ chart: () => chart });
  return createMcpAdapter({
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
  });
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
    const adapter = makeAdapter(chart);
    const result = await adapter.handle({ method: "editor.context" });
    assert.equal(result.ok, true);
    assert.deepEqual(result.value.selection.notes, [{ id: selectedId, lineIndex: 0, index: 0 }]);
    assert.equal(result.value.selection.lineIndex, 0);
    assert.equal(result.value.playback.beat, 1);
    assert.equal(result.value.playback.chartSeconds, 0.5);
    assert.equal(result.value.playback.playing, false);
    assert.equal(typeof result.value.history, "object");
    assert.equal(result.value.history.canUndo, true);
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

test("chart.read exposes beat, line, and note filters plus the timing collection", async () => {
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
    assert.equal(beatSlice.value.items.length, 1);
    assert.equal(beatSlice.value.items[0].note.startTime[0], 4);

    const lineSlice = await adapter.handle({
      method: "chart.read",
      params: { collection: "notes", lineIndex: 0, noteType: 2 },
    });
    assert.equal(lineSlice.ok, true);
    assert.equal(lineSlice.value.items.length, 1);
    assert.equal(lineSlice.value.items[0].note.type, 2);

    const timing = await adapter.handle({ method: "chart.read", params: { collection: "timing" } });
    assert.equal(timing.ok, true);
    assert.equal(timing.value.items.length, 1);
    assert.equal(timing.value.items[0].bpm, 120);
  } finally {
    // The adapter has no listeners to remove.
  }
});

test("chart.summary exposes line summaries without cloning notes", async () => {
  const chart = createChart();
  chart.judgeLineList[0].notes.push(createNote(1, 1, 0), createNote(1, 4, 100));
  const adapter = makeAdapter(chart);
  const result = await adapter.handle({ method: "chart.summary" });
  assert.equal(result.ok, true);
  assert.equal(result.value.lineSummaries.length, 1);
  assert.equal(result.value.lineSummaries[0].noteCount, 2);
  assert.equal(result.value.lineSummaries[0].id, chart.judgeLineList[0].id);
  assert.equal(result.value.metadata.name, chart.META.name);
  assert.equal(typeof result.value.range.startBeat, "number");
  assert.equal(result.value.revisions.chartFingerprint, "fixture-fp");
});
