/** Multi-line note and event panels share one visible width and gap contract. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  TimelineViewport,
  timelineSurfaceWidth,
} from "../../../frontend/screens/editor/workspace/timeline/viewport/timelineViewport.ts";

test("timeline surface width uses the notes/events union and excludes inspector space", () => {
  const notes = {
    clientWidth: 400,
    getBoundingClientRect: () => ({ left: 24, right: 424, width: 400 }),
  };
  const events = {
    clientWidth: 500,
    getBoundingClientRect: () => ({ left: 440, right: 940, width: 500 }),
  };

  assert.equal(timelineSurfaceWidth(notes, events), 916);
});

test("timeline surface width falls back to visible canvas widths", () => {
  assert.equal(timelineSurfaceWidth({ clientWidth: 400 }, { clientWidth: 0 }), 400);
});

function fakeViewport() {
  const session = {
    notesMode: "multi",
    eventsMode: "multi",
    multiLineActive: true,
    multiLineMode: "notes",
    multiLineIndices: [0, 1, 2, 3],
    targetLineIndices: [0, 1, 2, 3],
    lineIndex: 0,
  };
  const tempo = {
    seconds: (beat) => beat,
    beat: (seconds) => seconds,
  };
  return new TimelineViewport(
    {},
    {},
    () => session,
    () => tempo,
    () => [],
    {},
    { snapshot: { set() {} } },
  );
}

function fakeResponsiveViewport() {
  const notesCanvas = { clientWidth: 720, clientHeight: 600 };
  const eventsCanvas = { clientWidth: 720, clientHeight: 600 };
  const session = {
    notesMode: "single",
    eventsMode: "multi",
    multiLineActive: false,
    multiLineMode: "notes",
    multiLineMerge: false,
    multiLineIndices: [0],
    targetLineIndices: [0],
    lineIndex: 0,
  };
  const tempo = {
    seconds: (beat) => beat,
    beat: (seconds) => seconds,
  };
  const viewport = new TimelineViewport(
    notesCanvas,
    eventsCanvas,
    () => session,
    () => tempo,
    () => [],
    { noteScale: 1 },
    { snapshot: { set() {} } },
  );
  return { viewport, notesCanvas, eventsCanvas, session };
}

test("multi-line note and event panels use the same layout", () => {
  const viewport = fakeViewport();

  assert.deepEqual(viewport.panelLayout("events"), viewport.panelLayout("notes"));
});

test("timeline note scale follows the actual timeline width", () => {
  const { viewport, notesCanvas, eventsCanvas } = fakeResponsiveViewport();
  const reference = viewport.renderNoteScale;
  assert.equal(reference, 2);
  notesCanvas.clientWidth = 576;
  eventsCanvas.clientWidth = 576;
  assert.equal(viewport.renderNoteScale, reference * 0.8);
  notesCanvas.clientWidth = 960;
  eventsCanvas.clientWidth = 960;
  assert.equal(viewport.renderNoteScale, reference * (4 / 3));
});

test("timeline note width does not double-count vertical timeline zoom", () => {
  const originalWindow = globalThis.window;
  const { viewport } = fakeResponsiveViewport();
  globalThis.window = { innerWidth: 1440, innerHeight: 900 };
  try {
    const reference = viewport.renderNoteScale;
    viewport.scale = 1000;
    assert.equal(viewport.renderNoteScale, reference);
    viewport.scale = 250;
    assert.equal(viewport.renderNoteScale, reference);
  } finally {
    globalThis.window = originalWindow;
  }
});

test("merged horizontal-line notes keep the responsive readable floor", () => {
  const { viewport, eventsCanvas, session } = fakeResponsiveViewport();
  session.multiLineActive = true;
  session.multiLineMode = "notes";
  session.multiLineMerge = true;
  eventsCanvas.clientWidth = 0;
  const reference = viewport.renderNoteScale;
  viewport.notesCanvas.clientWidth = 576;
  assert.equal(viewport.renderNoteScale, reference * 0.8);
});
