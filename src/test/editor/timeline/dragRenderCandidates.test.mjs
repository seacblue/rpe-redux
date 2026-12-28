/** Dragged timeline objects remain render candidates after the viewport follows them. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createEvent, createNote } from "../../../core/global/chart/chart.ts";
import { TimelineCache } from "../../../frontend/screens/editor/workspace/timeline/drawing/timelineCache.ts";

test("a dragged note is retained when its original beat leaves the visible range", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 2, 0)];
  const cache = new TimelineCache();
  cache.refreshNotes(0, chart.judgeLineList[0].notes);

  assert.equal(cache.paintOrderedNotes(0, 1, 3).length, 1);
  const followed = cache.paintOrderedNotes(0, 7, 9, new Set([0]));

  assert.deepEqual(
    followed.map((entry) => entry.index),
    [0],
    "the selected note must still reach drawing after auto-scroll follows its preview",
  );
});

test("a dragged event is retained when its original beat leaves the visible range", () => {
  const chart = createChart();
  const event = createEvent(0, 1, 2, 3);
  chart.judgeLineList[0].eventLayers[0].moveXEvents = [event];
  const cache = new TimelineCache();

  const followed = cache.eventEntries(
    chart,
    chart.judgeLineList[0].eventLayers[0].moveXEvents,
    7,
    9,
    4,
    new Set([0]),
  );

  assert.deepEqual(
    followed.map((entry) => entry.index),
    [0],
    "the selected event must still reach drawing after auto-scroll follows its preview",
  );
});
