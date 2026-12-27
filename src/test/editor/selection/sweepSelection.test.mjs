/** Freehand timeline selection adds and removes only objects touched by a path. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createEvent, createNote } from "../../../core/global/chart/chart.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { refreshNoteIndex } from "../../../core/edit/timeline/noteIndex.ts";
import { TimelineGestures } from "../../../frontend/screens/editor/workspace/timeline/interaction/timelineGestures.ts";
import {
  selectEventsAlongSegment,
  selectNotesAlongSegment,
  shouldSuppressTimelineContextMenu,
  timelineEmptyPanPress,
  timelineSweepEnabled,
} from "../../../core/edit/timeline/selection.ts";

test("a note sweep selects and then removes the note it crosses", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 2, 0)];
  const session = new EditorSession(chart);
  const indexes = new Map();
  refreshNoteIndex(indexes, 0, session.notes);
  const bounds = () => ({ left: -5, right: 5, top: 45, bottom: 55 });

  selectNotesAlongSegment(
    session,
    { startX: 0, startY: 0, endX: 0, endY: 100 },
    { indexForLine: (lineIndex) => indexes.get(lineIndex), bounds },
  );
  assert.deepEqual([...session.selection], [0]);

  selectNotesAlongSegment(
    session,
    { startX: 0, startY: 100, endX: 0, endY: 0, remove: true },
    { indexForLine: (lineIndex) => indexes.get(lineIndex), bounds },
  );
  assert.deepEqual([...session.selection], []);
});

test("a fast sweep applies its add or remove mode to every crossed note", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 2, 0), createNote(1, 2, 0)];
  const session = new EditorSession(chart);
  const indexes = new Map();
  refreshNoteIndex(indexes, 0, session.notes);
  const bounds = (note, lineIndex, index) => ({
    left: index * 40,
    right: index * 40 + 10,
    top: 45,
    bottom: 55,
  });

  const added = selectNotesAlongSegment(
    session,
    { startX: -20, startY: 50, endX: 60, endY: 50 },
    { indexForLine: (lineIndex) => indexes.get(lineIndex), bounds },
  );
  assert.equal(added.changed, true);
  assert.deepEqual([...session.selection], [0, 1]);

  const removed = selectNotesAlongSegment(
    session,
    { startX: 60, startY: 50, endX: -20, endY: 50, remove: true },
    { indexForLine: (lineIndex) => indexes.get(lineIndex), bounds },
  );
  assert.equal(removed.changed, true);
  assert.deepEqual([...session.selection], []);
});

test("an event sweep uses drawn event bars and does not select an unrelated bar", () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers[0].moveXEvents = [createEvent(0, 1, 2, 3)];
  const session = new EditorSession(chart);
  selectEventsAlongSegment(
    session,
    { startX: 20, startY: 0, endX: 20, endY: 100 },
    {
      scroll: 0,
      rectangles: [
        { x: 10, y: 40, width: 20, height: 20, type: "moveXEvents", index: 0 },
        { x: 50, y: 40, width: 20, height: 20, type: "moveXEvents", index: 1 },
      ],
    },
  );
  assert.deepEqual([...session.eventSelection], ["moveXEvents:0"]);
});

test("an event sweep remembers the last event hit by the gesture", () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers[0].moveXEvents = [
    createEvent(0, 1, 2, 3),
    createEvent(4, 5, 2, 3),
  ];
  const session = new EditorSession(chart);
  selectEventsAlongSegment(
    session,
    { startX: 0, startY: 5, endX: 100, endY: 5 },
    {
      scroll: 0,
      rectangles: [
        { x: 0, y: 0, width: 10, height: 10, type: "moveXEvents", index: 0 },
        { x: 20, y: 0, width: 10, height: 10, type: "moveXEvents", index: 1 },
      ],
    },
  );
  assert.deepEqual(session.eventSelectionAnchor, { lineIndex: 0, key: "moveXEvents:1" });
});

test("an event sweep queries only rectangles in its horizontal span", () => {
  const gestures = new TimelineGestures({}, () => new EditorSession(createChart()));
  gestures.eventRects = [
    { x: 0, y: 0, width: 10, height: 10, type: "moveXEvents", index: 0 },
    { x: 300, y: 0, width: 10, height: 10, type: "moveXEvents", index: 1 },
  ];
  const candidates = gestures.eventRectsForSweep({ startX: 4, endX: 8 }, 0);
  assert.deepEqual(
    candidates.map((rectangle) => rectangle.index),
    [0],
  );
});

test("right-click sweep suppresses the menu only after movement", () => {
  assert.equal(shouldSuppressTimelineContextMenu({ button: 2, moved: false }), false);
  assert.equal(shouldSuppressTimelineContextMenu({ button: 2, moved: true }), true);
  assert.equal(shouldSuppressTimelineContextMenu({ button: 0, moved: true }), false);
});

test("right-drag menu suppression is consumed once", () => {
  const gestures = new TimelineGestures({}, () => new EditorSession(createChart()));
  gestures.suppressNextContextMenu();
  assert.equal(gestures.consumeContextMenuSuppression(), true);
  assert.equal(gestures.consumeContextMenuSuppression(), false);
  gestures.suppressNextContextMenu();
  gestures.clearContextMenuSuppression();
  assert.equal(gestures.consumeContextMenuSuppression(), false);
});

test("an empty primary press pans only in a multi-panel multi-line layout", () => {
  const base = {
    multiLineActive: true,
    panelCount: 2,
    button: 0,
    hit: false,
    tool: false,
    pending: false,
  };
  assert.equal(timelineEmptyPanPress(base), true);
  assert.equal(timelineEmptyPanPress({ ...base, multiLineActive: false }), false);
  assert.equal(timelineEmptyPanPress({ ...base, panelCount: 1 }), false);
});

test("panning yields to the right sweep, an object hit, a tool, and a pending note", () => {
  const base = {
    multiLineActive: true,
    panelCount: 2,
    button: 0,
    hit: false,
    tool: false,
    pending: false,
  };
  assert.equal(timelineEmptyPanPress({ ...base, button: 2 }), false);
  assert.equal(timelineEmptyPanPress({ ...base, hit: true }), false);
  assert.equal(timelineEmptyPanPress({ ...base, tool: true }), false);
  assert.equal(timelineEmptyPanPress({ ...base, pending: true }), false);
});

test("a split multi-line layout disables every sweep button and modifier", () => {
  assert.equal(timelineSweepEnabled({ multiLineActive: true, panelCount: 2 }), false);
  assert.equal(timelineSweepEnabled({ multiLineActive: true, panelCount: 5 }), false);
  assert.equal(timelineSweepEnabled({ multiLineActive: true, panelCount: 1 }), true);
  assert.equal(timelineSweepEnabled({ multiLineActive: false, panelCount: 3 }), true);
});
