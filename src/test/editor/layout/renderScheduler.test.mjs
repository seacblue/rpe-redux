/** Transient drag proposals must repaint immediately while playback is running. */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorRenderScheduler } from "../../../frontend/screens/editor/workspace/runtime/frame/renderScheduler.ts";

test("a changed chart-only drag proposal bypasses the playback content cadence", () => {
  const scheduler = new EditorRenderScheduler();
  const baseChart = { id: "base" };
  const draggedChart = { id: "dragged" };
  const request = {
    now: 0,
    seconds: 0,
    playing: true,
    previewVisible: true,
    contentRefreshRate: 1,
    timelineRevision: 1,
    viewportOrigin: 0,
    previewChart: baseChart,
    previewRevision: 0,
    previewSession: null,
    previewSelection: null,
    authoringRegionVisible: true,
  };
  const work = [];
  const adapter = {
    paint(_request, selected) {
      work.push(selected);
    },
  };

  scheduler.tick(request, adapter);
  scheduler.tick({ ...request, now: 1, timelineRevision: 2, previewChart: draggedChart }, adapter);

  assert.equal(work.at(-1).preview, true);
});
