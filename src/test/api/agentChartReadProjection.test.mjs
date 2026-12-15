/** Advanced switches gate writes, not reads; schemas follow fields the chart actually uses. */
import assert from "node:assert/strict";
import test from "node:test";
import { createAiChartView } from "../../core/codecell/aiChartProjection.ts";
import { chartSchema } from "../../core/api/chartSchema.ts";
import {
  PREFERENCE_SECTIONS,
  readPreference,
  writePreference,
} from "../../core/state/preferences.ts";

function fixture() {
  const note = {
    id: "n1",
    type: 1,
    startTime: [0, 0, 1],
    endTime: [0, 0, 1],
    positionX: 10,
    speed: 2,
    yOffset: 4,
    visibleTime: 3,
    isFake: 1,
    alpha: 0.5,
    size: 2,
    color: [1, 2, 3],
    hitSound: "hit.wav",
  };
  const baseEvent = { id: "ev-base", startTime: [0, 0, 1], endTime: [0, 1, 1], start: 0, end: 1 };
  const layerEvent = {
    id: "ev-layer",
    startTime: [0, 0, 1],
    endTime: [0, 1, 1],
    start: 0,
    end: 1,
    easingLeft: 0.25,
    easingRight: 0.75,
  };
  const extendedEvent = {
    id: "ev-ext",
    startTime: [0, 0, 1],
    endTime: [0, 1, 1],
    start: [1, 2, 3],
    end: [4, 5, 6],
    font: "Arial",
  };
  const line = {
    id: "line-1",
    Name: "Line",
    Group: 0,
    father: 0,
    rotateWithFather: true,
    anchor: [0.25, 0.75],
    bpmfactor: 2,
    notes: [note],
    eventLayers: [{ moveXEvents: [baseEvent] }, { moveXEvents: [layerEvent] }],
    extended: { colorEvents: [extendedEvent] },
  };
  const chart = { META: {}, BPMList: [{ bpm: 120, startTime: [0, 0, 1] }], judgeLineList: [line] };
  const noteRef = { id: "n1", lineId: "line-1", lineIndex: 0, index: 0, note };
  const baseRef = {
    id: "ev-base",
    lineId: "line-1",
    lineIndex: 0,
    eventType: "moveXEvents",
    layer: 0,
    index: 0,
    event: baseEvent,
  };
  const layerRef = {
    id: "ev-layer",
    lineId: "line-1",
    lineIndex: 0,
    eventType: "moveXEvents",
    layer: 1,
    index: 1,
    event: layerEvent,
  };
  const extRef = {
    id: "ev-ext",
    lineId: "line-1",
    lineIndex: 0,
    eventType: "colorEvents",
    layer: "extended",
    index: 2,
    event: extendedEvent,
  };
  const base = {
    schema: () => ({ ok: true, value: chartSchema() }),
    snapshot: () => ({ ok: true, value: chart }),
    lines: () => ({ ok: true, value: [line] }),
    line: (id) => ({ ok: true, value: id === "line-1" ? line : null }),
    lineSummaries: () => ({ ok: true, value: [] }),
    notes: () => ({ ok: true, value: [noteRef] }),
    note: (id) => ({ ok: true, value: id === "n1" ? noteRef : null }),
    events: () => ({ ok: true, value: [baseRef, layerRef, extRef] }),
    event: (id) => ({
      ok: true,
      value: [baseRef, layerRef, extRef].find((ref) => ref.id === id) ?? null,
    }),
    read: (collection) => ({
      ok: true,
      value: {
        status: "ok",
        chartFingerprint: "fp",
        generation: 1,
        offset: 0,
        limit: 50,
        total: 1,
        hasMore: false,
        nextCursor: null,
        items:
          collection === "notes"
            ? [noteRef]
            : collection === "events"
              ? [baseRef, layerRef, extRef]
              : [],
      },
    }),
    readAll: (collection) => ({
      ok: true,
      value:
        collection === "notes"
          ? [noteRef]
          : collection === "events"
            ? [baseRef, layerRef, extRef]
            : [],
    }),
  };
  return { base, chart, line, note };
}

test("disabling an advanced edit switch never hides stored fields from AI reads", () => {
  const section = PREFERENCE_SECTIONS.settings;
  const previous = readPreference(section, {});
  writePreference(section, {
    ...previous,
    "editing-fake-notes-ai-enabled": false,
    "editing-note-speed-ai-enabled": false,
    "editing-note-alpha-ai-enabled": false,
    "editing-event-layers-ai-enabled": false,
    "editing-extended-events-ai-enabled": false,
    "editing-parent-lines-ai-enabled": false,
    "editing-line-anchor-ai-enabled": false,
  });
  try {
    const { base } = fixture();
    const view = createAiChartView(base);
    const note = view.notes().value[0].note;
    assert.equal(note.speed, 2);
    assert.equal(note.alpha, 0.5);
    assert.equal(note.isFake, 1);
    assert.equal(note.hitSound, "hit.wav");
    assert.equal(view.lines().value[0].eventLayers[1].moveXEvents[0].id, "ev-layer");
    assert.equal(view.lines().value[0].extended.colorEvents[0].id, "ev-ext");
    assert.equal(view.lines().value[0].father, 0);
    assert.equal(view.events().value.length, 3);
    assert.ok(view.event("ev-ext").value);
    assert.equal(view.snapshot().value.judgeLineList[0].notes[0].speed, 2);
    assert.equal(view.read("notes").value.items[0].note.isFake, 1);
    assert.equal(view.readAll("events").value.length, 3);
  } finally {
    writePreference(section, previous);
  }
});

test("the AI schema includes optional properties the chart uses and omits unused ones", () => {
  const { base, chart, line, note } = fixture();
  const view = createAiChartView(base);
  const used = view.schema().value.jsonSchema;
  assert.ok(used.$defs.Note.properties.speed);
  assert.ok(used.$defs.Note.properties.isFake);
  assert.ok(used.$defs.Note.properties.alpha);
  assert.ok(used.$defs.JudgeLine.properties.anchor);
  assert.ok(used.$defs.JudgeLine.properties.eventLayers);
  assert.ok(used.$defs.JudgeLine.properties.extended);
  assert.ok(used.$defs.EventLayer.properties.colorEvents);
  assert.equal(used.$defs.Event.properties.bezierPoints, undefined);
  assert.equal(used.$defs.Event.properties.linkgroup, undefined);

  delete note.speed;
  delete note.isFake;
  delete note.alpha;
  delete line.anchor;
  delete line.father;
  delete line.eventLayers;
  delete line.extended;
  chart.judgeLineList = [{ ...line, notes: [{ ...note }] }];
  const plainView = createAiChartView(base);
  const plain = plainView.schema().value.jsonSchema;
  assert.equal(plain.$defs.Note.properties.speed, undefined);
  assert.equal(plain.$defs.Note.properties.isFake, undefined);
  assert.equal(plain.$defs.Note.properties.alpha, undefined);
  assert.equal(plain.$defs.JudgeLine.properties.anchor, undefined);
  assert.equal(plain.$defs.JudgeLine.properties.father, undefined);
  assert.equal(plain.$defs.JudgeLine.properties.eventLayers, undefined);
  assert.equal(plain.$defs.JudgeLine.properties.extended, undefined);
  assert.equal(plain.$defs.EventLayer.properties.colorEvents, undefined);
  assert.ok(plain.$defs.Note.properties.positionX);
});

test("default-valued optional fields are omitted but the note itself remains", () => {
  const { base, note } = fixture();
  Object.assign(note, {
    speed: 1,
    size: 1,
    alpha: 255,
    yOffset: 0,
    visibleTime: 999999,
    isFake: 0,
    color: [255, 255, 255],
    hitSound: "",
  });
  const view = createAiChartView(base);
  const read = view.notes().value[0].note;
  assert.equal(read.id, "n1");
  assert.equal(read.speed, undefined);
  assert.equal(read.size, undefined);
  assert.equal(read.alpha, undefined);
  assert.equal(read.yOffset, undefined);
  assert.equal(read.visibleTime, undefined);
  assert.equal(read.isFake, undefined);
  assert.equal(read.color, undefined);
  assert.equal(read.hitSound, undefined);
  const schema = view.schema().value.jsonSchema;
  assert.equal(schema.$defs.Note.properties.speed, undefined);
  assert.equal(schema.$defs.Note.properties.isFake, undefined);
  assert.equal(schema.$defs.Note.properties.color, undefined);
});
