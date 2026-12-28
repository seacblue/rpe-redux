/** Timeline interaction regressions that must not move playback while a surface is hidden. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createEvent, createNote } from "../../../core/global/chart/chart.ts";
import { beatValue } from "../../../core/global/chart/timing/beat.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  eventEdgePointerDelta,
  moveTimelineNote,
} from "../../../core/edit/timeline/dragPreview.ts";
import {
  setTimelineDragPreview,
  timelineDragPreview,
} from "../../../core/edit/timeline/dragPreviewState.ts";
import {
  autoScroll,
  refreshDragPreview,
} from "../../../frontend/screens/editor/workspace/timeline/interaction/timelineInteraction.ts";

test("a hidden timeline does not auto-scroll an active note drag", () => {
  const seekDeltas = [];
  const drag = {
    kind: "move",
    current: { x: 0, y: 240 },
    scrolled: false,
  };
  const receiver = {
    gestures: {
      drag,
      eventInteraction: { drag: null },
      onDragScroll: (seconds) => seekDeltas.push(seconds),
    },
    viewport: {
      scale: 1,
      viewHeight: () => 0,
    },
    changed() {},
  };

  autoScroll.call(receiver, 1 / 60);

  assert.deepEqual(seekDeltas, []);
  assert.equal(drag.scrolled, false);
});

function liveViewport(origin = 0) {
  return {
    origin,
    scale: 1,
    judgementOffset: 0,
    tempo: {
      beat: (seconds) => seconds,
      seconds: (beat) => (Array.isArray(beat) ? beat[0] + beat[1] / beat[2] : beat),
    },
    scaleForArea: () => 1,
    viewHeight: () => 100,
  };
}

function notePreviewReceiver(session, drag, viewport) {
  let preview = null;
  const receiver = {
    gestures: { drag, eventInteraction: { drag: null } },
    getSession: () => session,
    setPreviewChart: (chartProposal) => {
      preview = chartProposal;
    },
    movedNote: (note) =>
      moveTimelineNote(note, drag, session, {
        tempo: viewport.tempo,
        origin: viewport.origin,
        scale: 1,
        division: 4,
        panelWidth: 100,
        inset: 0,
        gridCount: 11,
        snapX: false,
        snapY: false,
        factor: 1,
      }),
    viewport,
    changed() {},
  };
  receiver.gestures.dragPreviewRefresh = () => refreshDragPreview.call(receiver);
  return { receiver, preview: () => preview };
}

function eventPreviewReceiver(session, drag, viewport) {
  let preview = null;
  const context = {
    tempo: viewport.tempo,
    origin: viewport.origin,
    scale: viewport.scale,
    division: 4,
    snapY: false,
  };
  const receiver = {
    gestures: {
      drag: null,
      eventInteraction: {
        drag,
        beatDelta: () => eventEdgePointerDelta(drag, context, 1),
      },
    },
    getSession: () => session,
    setPreviewChart: (chartProposal) => {
      preview = chartProposal;
    },
    viewport,
    changed() {},
  };
  receiver.gestures.dragPreviewRefresh = () => refreshDragPreview.call(receiver);
  return { receiver, preview: () => preview };
}

test("a note edge preview follows the live viewport origin while playback advances", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(2, 0, 0, 300)];
  const session = new EditorSession(chart);
  session.focus = "notes";
  session.selection = new Set([0]);
  const viewport = liveViewport(5);
  const drag = {
    kind: "startTime",
    prekey: true,
    anchor: 0,
    lineIndex: 0,
    geometry: { left: 0, top: 0, width: 100, panelWidth: 100, scale: 1, viewHeight: 100 },
    start: { x: 0, y: 50 },
    current: { x: 0, y: 50 },
    currentSeconds: 55,
    startFactor: 1,
    scrolled: false,
    scrollSeconds: 7,
  };
  const { receiver, preview } = notePreviewReceiver(session, drag, viewport);
  setTimelineDragPreview(null);

  // The same origin and pointer row keep the existing proposal untouched.
  refreshDragPreview.call(receiver);
  assert.equal(preview(), null);

  // Playback moves the origin under a stationary pointer: the edge moves with it.
  viewport.origin = 7;
  refreshDragPreview.call(receiver);

  assert.ok(preview());
  assert.ok(Math.abs(beatValue(preview().judgeLineList[0].notes[0].startTime) - 57) < 1e-9);
  assert.equal(drag.currentSeconds, 57);
  assert.ok(Math.abs(beatValue(timelineDragPreview().note.startTime) - 57) < 1e-9);
  assert.equal(beatValue(session.chart.judgeLineList[0].notes[0].startTime), 0);
  const built = preview();
  refreshDragPreview.call(receiver);
  assert.equal(preview(), built);
  setTimelineDragPreview(null);
});

test("an event edge preview follows the live viewport origin while playback advances", () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers[0].moveXEvents = [createEvent(0, 0, 2, 300)];
  const session = new EditorSession(chart);
  session.focus = "events";
  session.eventSelection = new Set(["moveXEvents:0"]);
  const viewport = liveViewport(5);
  const drag = {
    kind: "startTime",
    prekey: true,
    type: "moveXEvents",
    index: 0,
    lineIndex: 0,
    anchor: [2, 0, 1],
    start: { x: 0, y: 40 },
    current: { x: 0, y: 40 },
    currentSeconds: 65,
    startFactor: 1,
    scrolled: false,
    scrollSeconds: 9,
  };
  const { receiver, preview } = eventPreviewReceiver(session, drag, viewport);
  setTimelineDragPreview(null);

  refreshDragPreview.call(receiver);
  assert.equal(preview(), null);

  viewport.origin = 8;
  refreshDragPreview.call(receiver);

  assert.ok(preview());
  assert.ok(
    Math.abs(beatValue(preview().judgeLineList[0].eventLayers[0].moveXEvents[0].startTime) - 68) <
      1e-9,
  );
  assert.equal(drag.currentSeconds, 68);
  assert.ok(Math.abs(beatValue(timelineDragPreview().event.startTime) - 68) < 1e-9);
  assert.equal(
    beatValue(session.chart.judgeLineList[0].eventLayers[0].moveXEvents[0].startTime),
    2,
  );
  const built = preview();
  refreshDragPreview.call(receiver);
  assert.equal(preview(), built);
  setTimelineDragPreview(null);
});

test("a plain edge drag keeps its captured origin while playback advances", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(2, 0, 0, 300)];
  const session = new EditorSession(chart);
  session.focus = "notes";
  session.selection = new Set([0]);
  const viewport = liveViewport(5);
  const drag = {
    kind: "startTime",
    prekey: false,
    anchor: 0,
    lineIndex: 0,
    geometry: { left: 0, top: 0, width: 100, panelWidth: 100, scale: 1, viewHeight: 100 },
    start: { x: 0, y: 50 },
    current: { x: 0, y: 50 },
    currentSeconds: 55,
    startFactor: 1,
    scrolled: false,
    originSeconds: 5,
  };
  const { receiver, preview } = notePreviewReceiver(session, drag, viewport);

  viewport.origin = 8;
  refreshDragPreview.call(receiver);

  assert.equal(preview(), null);
  assert.equal(drag.currentSeconds, 55);
});

test("auto-scroll seeks first, then refreshes a stationary event edge proposal", () => {
  const chart = createChart();
  chart.judgeLineList[0].eventLayers[0].moveXEvents = [createEvent(0, 0, 2, 300)];
  const session = new EditorSession(chart);
  session.focus = "events";
  session.eventSelection = new Set(["moveXEvents:0"]);
  const viewport = liveViewport(0);
  const drag = {
    kind: "startTime",
    type: "moveXEvents",
    index: 0,
    lineIndex: 0,
    anchor: [2, 0, 1],
    start: { x: 0, y: -20 },
    current: { x: 0, y: -20 },
    currentSeconds: 120,
    startFactor: 1,
    scrolled: false,
    originSeconds: 0,
  };
  const order = [];
  const { receiver, preview } = eventPreviewReceiver(session, drag, viewport);
  const refresh = receiver.gestures.dragPreviewRefresh;
  receiver.gestures.dragPreviewRefresh = () => {
    order.push("preview");
    refresh();
  };
  receiver.gestures.onDragScroll = (delta) => {
    order.push("seek");
    viewport.origin += delta;
  };

  autoScroll.call(receiver, 1 / 60);

  assert.deepEqual(order, ["seek", "preview"]);
  assert.ok(drag.scrollSeconds > 0);
  assert.ok(Math.abs(drag.currentSeconds - (viewport.origin + 120)) < 1e-9);
  assert.ok(preview());
  assert.ok(
    Math.abs(
      beatValue(preview().judgeLineList[0].eventLayers[0].moveXEvents[0].startTime) -
        drag.currentSeconds,
    ) < 1e-9,
  );
  assert.equal(
    beatValue(session.chart.judgeLineList[0].eventLayers[0].moveXEvents[0].startTime),
    2,
  );
});

test("auto-scroll seeks first, then refreshes a stationary note edge proposal", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(2, 0, 0, 300)];
  const session = new EditorSession(chart);
  session.focus = "notes";
  session.selection = new Set([0]);
  const viewport = liveViewport(0);
  const drag = {
    kind: "startTime",
    prekey: false,
    anchor: 0,
    lineIndex: 0,
    geometry: { left: 0, top: 0, width: 100, panelWidth: 100, scale: 1, viewHeight: 100 },
    start: { x: 0, y: -20 },
    current: { x: 0, y: -20 },
    currentSeconds: 120,
    startFactor: 1,
    scrolled: false,
    originSeconds: 0,
  };
  const order = [];
  const { receiver, preview } = notePreviewReceiver(session, drag, viewport);
  const refresh = receiver.gestures.dragPreviewRefresh;
  receiver.gestures.dragPreviewRefresh = () => {
    order.push("preview");
    refresh();
  };
  receiver.gestures.onDragScroll = (delta) => {
    order.push("seek");
    viewport.origin += delta;
  };

  autoScroll.call(receiver, 1 / 60);

  assert.deepEqual(order, ["seek", "preview"]);
  assert.ok(drag.scrollSeconds > 0);
  assert.ok(Math.abs(drag.currentSeconds - (viewport.origin + 120)) < 1e-9);
  assert.ok(preview());
  assert.ok(
    Math.abs(beatValue(preview().judgeLineList[0].notes[0].startTime) - drag.currentSeconds) < 1e-9,
  );
  assert.equal(beatValue(session.chart.judgeLineList[0].notes[0].startTime), 0);
});
