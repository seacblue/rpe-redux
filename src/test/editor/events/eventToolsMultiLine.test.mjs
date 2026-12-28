/**
 * The event tools follow the selection a multi-line gesture wrote.
 *
 * Clicking an event on a line other than the active one stores it in
 * `multiEventSelection` and leaves the single-line `eventSelection` empty, so
 * cut, stick, and swap must read every selected line instead of the active one.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createEvent, createLine } from "../../../core/global/chart/chart.ts";
import { cutSelectedEvents, stickSelectedEvents } from "../../../core/edit/events/eventTools.ts";
import { transformEvents } from "../../../core/edit/events/eventEdits.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";

/**
 * One session in multi-line event mode: line 0 holds one event, line 1 holds
 * two, and the active line is line 0.
 */
function multiLineSession() {
  const chart = createChart();
  const first = createLine("First");
  first.eventLayers[0].moveXEvents = [createEvent(10, 20, 0, 1)];
  const second = createLine("Second");
  second.eventLayers[0].moveXEvents = [createEvent(30, 40, 0, 1), createEvent(50, 60, 1, 2)];
  chart.judgeLineList = [first, second];
  const session = new EditorSession(chart);
  session.focus = "events";
  session.lineIndex = 0;
  session.multiLineEnabled = true;
  session.multiLineMode = "events";
  session.multiLineIndices = [0, 1];
  return session;
}

/** Read one line's moveX track as start/end value pairs. */
function values(session, lineIndex) {
  return session.chart.judgeLineList[lineIndex].eventLayers[0].moveXEvents.map((event) => [
    event.start,
    event.end,
  ]);
}

/** Select the given keys on one line, as a click on a non-active line does. */
function selectElsewhere(session, lineIndex, keys) {
  session.multiEventSelection = new Map([[lineIndex, new Set(keys)]]);
  session.eventSelection = new Set();
}

test("cutting an event selected on another line splits that line", () => {
  const session = multiLineSession();
  selectElsewhere(session, 1, ["moveXEvents:0"]);

  assert.deepEqual(cutSelectedEvents(session, { division: 4, density: 2 }), {
    changed: 1,
    generated: 8,
    skipped: 0,
  });
  assert.equal(session.chart.judgeLineList[1].eventLayers[0].moveXEvents.length, 9);
  assert.equal(session.chart.judgeLineList[0].eventLayers[0].moveXEvents.length, 1);
  assert.equal(session.history.undoStack.length, 1);
  // The active line was not cut, so it keeps no single-line selection; the cut
  // parts live on the line the gesture selected.
  assert.equal(session.eventSelection.size, 0);
  assert.equal(session.multiEventSelection.get(1)?.size, 8);
});

test("cutting covers every selected line as one undo entry", () => {
  const session = multiLineSession();
  session.multiEventSelection = new Map([
    [0, new Set(["moveXEvents:0"])],
    [1, new Set(["moveXEvents:0"])],
  ]);
  session.eventSelection = new Set();

  assert.deepEqual(cutSelectedEvents(session, { division: 4, density: 2 }), {
    changed: 2,
    generated: 16,
    skipped: 0,
  });
  assert.equal(session.chart.judgeLineList[0].eventLayers[0].moveXEvents.length, 8);
  assert.equal(session.chart.judgeLineList[1].eventLayers[0].moveXEvents.length, 9);
  assert.equal(session.history.undoStack.length, 1);
  assert.equal(session.multiEventSelection.get(0)?.size, 8);
  assert.equal(session.multiEventSelection.get(1)?.size, 8);
  assert.equal(session.eventSelection.size, 8);
});

test("sticking an event selected on another line joins its neighbour there", () => {
  const session = multiLineSession();
  selectElsewhere(session, 1, ["moveXEvents:0"]);

  assert.deepEqual(stickSelectedEvents(session, "next"), { changed: 1, skipped: 0 });
  assert.deepEqual(values(session, 1), [
    [30, 50],
    [50, 60],
  ]);
  assert.deepEqual(values(session, 0), [[10, 20]]);
  assert.equal(session.history.undoStack.length, 1);
});

test("swapping start and end reaches the line the selection lives on", () => {
  const session = multiLineSession();
  selectElsewhere(session, 1, ["moveXEvents:1"]);

  transformEvents(session, "swap", (current) => ({
    ...current,
    start: current.end,
    end: current.start,
  }));

  assert.deepEqual(values(session, 1), [
    [30, 40],
    [60, 50],
  ]);
  assert.deepEqual(values(session, 0), [[10, 20]]);
  assert.equal(session.history.undoStack.length, 1);
});

test("a single-line selection still cuts as one undo entry", () => {
  const session = multiLineSession();
  session.multiLineEnabled = false;
  session.multiLineIndices = [];
  session.multiEventSelection = new Map();
  session.eventSelection = new Set(["moveXEvents:0"]);

  assert.deepEqual(cutSelectedEvents(session, { division: 4, density: 2 }), {
    changed: 1,
    generated: 8,
    skipped: 0,
  });
  assert.equal(session.chart.judgeLineList[0].eventLayers[0].moveXEvents.length, 8);
  assert.equal(session.history.undoStack.length, 1);
  assert.equal(session.eventSelection.size, 8);
});

test("cut parts are new chart objects with their own ids", () => {
  const session = multiLineSession();
  selectElsewhere(session, 1, ["moveXEvents:0"]);
  const sourceId = session.chart.judgeLineList[1].eventLayers[0].moveXEvents[0].id;

  cutSelectedEvents(session, { division: 4, density: 2 });

  const track = session.chart.judgeLineList[1].eventLayers[0].moveXEvents;
  const ids = track.map((event) => event.id);
  assert.equal(new Set(ids).size, ids.length, "every event on the track keeps a unique id");
  const parts = track.slice(0, 8);
  assert.ok(
    parts.every((event) => typeof event.id === "string" && event.id !== sourceId),
    "each part is a new object rather than a clone of the source id",
  );
});
