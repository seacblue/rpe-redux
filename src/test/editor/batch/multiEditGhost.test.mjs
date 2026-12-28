/**
 * Verifies the batch-edit panel publishes its timeline ghost and hides every
 * source the preview moves, while realtime preview stays independent of it.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  createChart,
  createEvent,
  createLine,
  createNote,
} from "../../../core/global/chart/chart.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createValue } from "../../../core/state/values.ts";
import { MultiEditPanel } from "../../../frontend/screens/editor/inspector/multiEdit/multiEdit.ts";

/** A model wired only to the preview and render inputs these tests exercise. */
function previewPanel(session, kind, read) {
  const panel = new MultiEditPanel(
    () => session,
    { viewport: { division: 1 } },
    {
      invalidate() {},
      notify() {},
      state: { set() {} },
      scrollInspectorToTop() {},
    },
  );
  panel.active = true;
  panel.kind = kind;
  panel.read = read;
  panel.form = {
    isPreviewEnabled: () => true,
    setResult() {},
  };
  return panel;
}

test("hiding the multi-edit panel drops its preview result", () => {
  let invalidations = 0;
  const panel = new MultiEditPanel(
    () => {
      throw new Error("preview lifecycle must not read the session");
    },
    {},
    {
      invalidate: () => {
        invalidations += 1;
      },
      notify: () => {},
      state: createValue({ initial: null }),
      scrollInspectorToTop: () => {},
    },
  );
  panel.active = true;
  panel.result = { chart: {}, changes: [] };
  panel.form = { isPreviewEnabled: () => true };

  assert.ok(panel.previewResult(), "an active pane with preview on publishes its timeline ghost");

  const before = invalidations;
  panel.hide();
  assert.equal(panel.previewResult(), null, "hide releases the published preview");
  assert.ok(invalidations > before, "hide requests an immediate repaint");
});

test("selection sync skips batch planning while preview is disabled", () => {
  const session = new EditorSession(createChart());
  session.focus = "events";
  session.chart.judgeLineList = [createLine("L0")];
  session.chart.judgeLineList[0].eventLayers[0].moveXEvents = [createEvent(10, 20, 0, 1)];
  session.eventSelection = new Set(["moveXEvents:0"]);
  const panel = previewPanel(session, "events", () => ({
    mode: "edit",
    field: "both",
    eventTypes: ["moveXEvents"],
    eventApplicationMode: "per-line",
  }));
  panel.form = {
    isPreviewEnabled: () => false,
    setAvailableEventTypes() {},
  };
  let refreshes = 0;
  panel.refresh = () => {
    refreshes += 1;
  };

  panel.sync();

  assert.equal(refreshes, 0, "selection publication must not build a hidden batch preview");
});

test("a multi-line line increment previews each event only on its new line", () => {
  const chart = createChart();
  chart.judgeLineList = [createLine("L0"), createLine("L1"), createLine("L2")];
  for (const line of chart.judgeLineList) {
    line.eventLayers[0].moveXEvents = [];
  }
  const first = createEvent(10, 20, 0, 1);
  const second = createEvent(30, 40, 0, 1);
  chart.judgeLineList[0].eventLayers[0].moveXEvents = [first];
  chart.judgeLineList[1].eventLayers[0].moveXEvents = [second];
  const session = new EditorSession(chart);
  session.focus = "events";
  session.setMultiLineSelection([0, 1]);
  session.setMultiLineMode("events");
  session.multiEventSelection = new Map([
    [0, new Set(["moveXEvents:0"])],
    [1, new Set(["moveXEvents:0"])],
  ]);
  session.eventSelection = new Set();
  const panel = previewPanel(session, "events", () => ({
    field: "line",
    operation: "By",
    lower: "1",
    upper: "1",
    easingType: 1,
    cycle: "1",
    disturbance: "0",
    eventApplicationMode: "per-line",
    eventTypes: ["moveXEvents"],
  }));

  panel.refresh();

  const result = panel.result;
  assert.ok(result);
  assert.deepEqual(
    result.changes.map((change) => change.lineIndex),
    [1, 2],
  );
  assert.deepEqual(
    result.chart.judgeLineList.map((line) => line.eventLayers[0].moveXEvents),
    [[], [first], [second]],
    "the committed preview chart already removes the source events",
  );
  assert.ok(
    panel.timeline.hiddenEvents?.has(first) && panel.timeline.hiddenEvents?.has(second),
    "the live-chart sources are hidden so the preview does not paint duplicate events",
  );
  assert.equal(panel.timeline.hiddenEvents?.size, 2);
});

test("a multi-line line increment previews a moved note only on its new line", () => {
  const chart = createChart();
  chart.judgeLineList = [createLine("L0"), createLine("L1")];
  const moved = createNote(1, 1, 0);
  const sibling = createNote(1, 2, 1);
  chart.judgeLineList[0].notes = [moved];
  chart.judgeLineList[1].notes = [sibling];
  const session = new EditorSession(chart);
  session.focus = "notes";
  session.setMultiLineSelection([0, 1]);
  session.setMultiLineMode("notes");
  session.multiLineSelection = new Map([[0, new Set([0])]]);
  const panel = previewPanel(session, "notes", () => ({
    field: "line",
    operation: "By",
    lower: "1",
    upper: "1",
  }));

  panel.refresh();

  const result = panel.result;
  assert.ok(result);
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].lineIndex, 1);
  assert.deepEqual(
    result.chart.judgeLineList.map((line) => line.notes.map((note) => note.id)),
    [[], [sibling.id, moved.id]],
  );
  assert.ok(
    panel.timeline.hiddenNotes?.has(moved),
    "the source note is hidden so the preview does not leave a copy behind",
  );
});
