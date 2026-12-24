/** Multi-line note and event panels share one visible width and gap contract. */
import assert from "node:assert/strict";
import test from "node:test";
import { TimelineViewport } from "../../../frontend/screens/editor/workspace/timeline/viewport/timelineViewport.ts";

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

test("timeline note scale follows the window size with a readable floor", () => {
  const originalWindow = globalThis.window;
  const { viewport } = fakeResponsiveViewport();
  globalThis.window = { innerWidth: 1440, innerHeight: 900 };
  try {
    const reference = viewport.renderNoteScale;
    globalThis.window = { innerWidth: 720, innerHeight: 450 };
    assert.equal(viewport.renderNoteScale, reference * 0.8);
    globalThis.window = { innerWidth: 1920, innerHeight: 1200 };
    assert.equal(viewport.renderNoteScale, reference * (4 / 3));
  } finally {
    globalThis.window = originalWindow;
  }
});

test("merged horizontal-line notes keep the responsive readable floor", () => {
  const originalWindow = globalThis.window;
  const { viewport, eventsCanvas, session } = fakeResponsiveViewport();
  globalThis.window = { innerWidth: 1440, innerHeight: 900 };
  try {
    session.multiLineActive = true;
    session.multiLineMode = "notes";
    session.multiLineMerge = true;
    eventsCanvas.clientWidth = 0;
    const reference = viewport.renderNoteScale;
    globalThis.window = { innerWidth: 720, innerHeight: 450 };
    assert.equal(viewport.renderNoteScale, reference * 0.8);
  } finally {
    globalThis.window = originalWindow;
  }
});
