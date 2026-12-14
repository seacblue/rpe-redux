/** The beat ruler owns beat numbers outside the visible timeline fields. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  beatRulerArea,
  drawBeatRuler,
} from "../../../frontend/screens/editor/workspace/timeline/drawing/beatRulerDrawing.ts";

/** Build a minimal DOM-shaped canvas that records its painted text. */
function fakeCanvas({ left = 0, top = 0, width, height }) {
  const text = [];
  const context = {
    fillStyle: "",
    font: "",
    globalAlpha: 1,
    textAlign: "start",
    textBaseline: "alphabetic",
    save() {},
    restore() {},
    setTransform() {},
    clearRect() {},
    fillText(value, x, y) {
      text.push({ value, x, y, align: context.textAlign, fillStyle: context.fillStyle });
    },
  };
  return {
    width: 0,
    height: 0,
    clientWidth: width,
    clientHeight: height,
    getBoundingClientRect: () => ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
    }),
    getContext: () => context,
    text,
  };
}

/** Build the ruler receiver around three positioned canvases. */
function rulerReceiver({ notes, events, ruler, pixelsPerBeat = 100 }) {
  const tempo = { seconds: (beat) => beat, beat: (seconds) => seconds };
  return {
    beatRuler: ruler,
    notesCanvas: notes,
    eventsCanvas: events,
    cache: {
      palette: () => ({ foreground: "#f5f5f5" }),
      tempoSeconds: (_tempo, beat) => beat,
    },
    getSession: () => ({ lineIndex: 0 }),
    viewport: {
      tempo,
      origin: 0,
      division: 4,
      judgementOffset: 0,
      factorForLine: () => 1,
      scaleForArea: () => pixelsPerBeat,
      verticalForLine: (beat, _lineIndex, height) => height - beat * pixelsPerBeat,
    },
  };
}

/** Return the painted beat labels for one visibility/layout scenario. */
function drawScenario({ notesVisible, eventsVisible, pixelsPerBeat = 100 }) {
  const ruler = fakeCanvas({ left: 0, top: 40, width: 1120, height: 600 });
  const notes = fakeCanvas({
    left: 24,
    top: 40,
    width: notesVisible ? 500 : 0,
    height: notesVisible ? 600 : 0,
  });
  const events = fakeCanvas({
    left: 576,
    top: 40,
    width: eventsVisible ? 496 : 0,
    height: eventsVisible ? 600 : 0,
  });
  drawBeatRuler.call(rulerReceiver({ notes, events, ruler, pixelsPerBeat }));
  return { labels: ruler.text, notes, events, ruler };
}

test("the event field owns the shared ruler when both timelines are visible", () => {
  assert.equal(beatRulerArea(true, true), "events");
  assert.equal(beatRulerArea(true, false), "notes");
  assert.equal(beatRulerArea(false, true), "events");
  assert.equal(beatRulerArea(false, false), null);

  const split = drawScenario({ notesVisible: true, eventsVisible: true });
  assert.ok(split.labels.length > 0);
  assert.ok(split.labels.every(({ x }) => x === 572));
  assert.ok(
    split.labels.every(({ align, fillStyle }) => align === "right" && fillStyle === "#f5f5f5"),
  );
});

test("a single visible timeline paints its beat numbers just outside its left edge", () => {
  const notesOnly = drawScenario({ notesVisible: true, eventsVisible: false });
  assert.ok(notesOnly.labels.length > 0);
  assert.ok(notesOnly.labels.every(({ x }) => x === 20));
  assert.deepEqual(notesOnly.labels.map(({ value }) => value).slice(0, 3), ["0", "1", "2"]);

  const eventsOnly = drawScenario({ notesVisible: false, eventsVisible: true });
  assert.ok(eventsOnly.labels.length > 0);
  assert.ok(eventsOnly.labels.every(({ x }) => x === 572));
  assert.equal(notesOnly.notes.text.length, 0);
  assert.equal(eventsOnly.events.text.length, 0);
});

test("beat labels stay spaced apart as the timeline zooms out", () => {
  const zoomedOut = drawScenario({
    notesVisible: true,
    eventsVisible: false,
    pixelsPerBeat: 8,
  });
  const labels = zoomedOut.labels.slice(0, 4);
  assert.deepEqual(
    labels.map(({ value }) => value),
    ["0", "2", "4", "6"],
  );
  const gaps = zoomedOut.labels.slice(1).map((label, index) => zoomedOut.labels[index].y - label.y);
  assert.ok(gaps.every((gap) => gap === 16));
});

test("no beat numbers are painted while both timelines are hidden", () => {
  const hidden = drawScenario({ notesVisible: false, eventsVisible: false });
  assert.deepEqual(hidden.labels, []);
});
