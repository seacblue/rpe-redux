/** Measures the dense event rectangle settlement path without rendering. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createLine } from "../../../core/global/chart/chart.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { selectEventsInRectangle } from "../../../core/edit/timeline/selection.ts";
import { TimelineCache } from "../../../frontend/screens/editor/workspace/timeline/drawing/timelineCache.ts";

test("dense event rectangle settlement stays measurable at 90k events", () => {
  const events = Array.from({ length: 90_000 }, (_unused, index) => ({
    startTime: [index, 0, 1],
    endTime: [index, 0, 1],
    start: index,
    end: index + 1,
  }));
  const chart = createChart();
  const line = createLine("dense-line");
  line.eventLayers[0].moveXEvents = events;
  chart.judgeLineList = [line];
  const session = new EditorSession(chart);
  const cache = new TimelineCache();
  const geometry = {
    eventTypes: ["moveXEvents"],
    columnBounds: () => ({ x: 0, width: 100 }),
    eventsInRange: (type, start, end) =>
      cache.eventEntries(chart, line.eventLayers[0][type], start, end, 4),
  };

  cache.eventEntries(chart, events, 0, 90_000, 4);
  const started = performance.now();
  const result = selectEventsInRectangle(
    session,
    { left: 0, right: 100, bottom: 45_000, top: 45_001 },
    geometry,
  );
  const elapsed = performance.now() - started;

  assert.equal(result.matched, true);
  assert.equal(session.eventSelection.size, 2);
  console.log(`dense event settlement: ${elapsed.toFixed(2)}ms`);
});
