/** Verifies merged multi-line batch previews paint the proposed note positions. */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { controlSelection } from "../../../core/edit/selection/control.ts";
import { captureSelection } from "../../../core/edit/selection/snapshot.ts";
import { createChart, createLine, createNote } from "../../../core/global/chart/chart.ts";
import { TimelineCache } from "../../../frontend/screens/editor/workspace/timeline/drawing/timelineCache.ts";
import { drawMultiLineNotes } from "../../../frontend/screens/editor/workspace/timeline/notes/noteDrawing.ts";
import { previewSession } from "../../../frontend/screens/editor/workspace/stage/batchControls/previewSession.ts";

function palette() {
  return {
    noteTap: "#ffffff",
    noteHold: "#ffffff",
    noteFlick: "#ffffff",
    noteDrag: "#ffffff",
    noteFallback: "#ffffff",
    selectionHighlightStroke: "#00c800",
    remoteSelectionHighlight: "#ffcc66",
  };
}

function mergedPreview() {
  const chart = createChart();
  chart.judgeLineList = [createLine("L0"), createLine("L1")];
  chart.judgeLineList[0].notes = [createNote(1, 1, 0)];
  chart.judgeLineList[1].notes = [createNote(1, 1, 50)];
  const live = new EditorSession(chart);
  live.multiLineEnabled = true;
  live.multiLineMode = "notes";
  live.multiLineIndices = [0, 1];
  live.multiLineMerge = true;
  live.multiLineSelection = new Map([
    [0, new Set([0])],
    [1, new Set([0])],
  ]);

  const result = controlSelection(captureSelection(live), "note-move", { deltaX: 100 });
  return previewSession(live, result);
}

test("merged multi-line batch move paints the preview X positions immediately", () => {
  const session = mergedPreview();
  const positions = [];
  const cache = new TimelineCache();
  cache.palette = () => palette();
  const receiver = {
    getSession: () => session,
    getPreviewSession: () => session,
    cache,
    appearance: {
      skin: null,
      noteOpacity: 1,
      multiLineNonCurrentOpacity: 1,
      multiLineNoteLineNumbers: false,
      overlapThreshold: 0,
    },
    gestures: {
      overlapMenuOpen: false,
      preview: session,
    },
    remoteSelectedNoteIds: new Set(),
    noteBatch: {
      addHead(_skin, _type, _mirror, horizontal) {
        positions.push(horizontal);
        return true;
      },
    },
    viewport: {
      panelCount: () => 1,
      visiblePanelRange: () => [0, 0],
      noteBeatRangeForLine: () => [0, 2],
      noteFactorForLine: () => 1,
      notePanelProjectionForLine: () => ({
        horizontal: (value) => value,
        clamp: (value) => value,
      }),
      noteWidth: () => 10,
      scaleForArea: () => 1,
      judgementOffset: 0,
      origin: 0,
      tempo: {
        seconds: (value) => value,
      },
      gridCount: 11,
    },
  };

  drawMultiLineNotes.call(receiver, { save() {}, restore() {} }, 800, 400);

  assert.deepEqual(positions, [100, 150]);
});
