/** Verifies beat bounds and the event field vocabulary used by multi-edit. */
import assert from "node:assert/strict";
import test from "node:test";
import { beatValue, fromNumber } from "../../../core/global/chart/timing/beat.ts";
import { HOOK_TAIL_FIELD } from "../../../core/global/chart/chart.ts";
import {
  EVENT_BATCH_FIELDS,
  batchFieldDefinition,
  batchFieldsWithSelected,
  eventBatchField,
  eventBatchFieldsFor,
  noteBatchFields,
  noteBatchFieldsFor,
  BATCH_OPERATIONS,
} from "../../../core/edit/multiEdit/planVocabulary.ts";
import { previewMultiEdit } from "../../../core/edit/multiEdit/plan.ts";
import { registerDeferredCatalogs } from "../../../i18n/deferred.ts";
import { getLanguage, setLanguage, t } from "../../../i18n/index.ts";
import { extendFields } from "../../../core/global/chart/extendFields.ts";

test("event multi-edit lists line then layer above the link group", () => {
  assert.deepEqual(
    EVENT_BATCH_FIELDS.map(({ key }) => key),
    [
      "both",
      "start",
      "end",
      "red",
      "green",
      "blue",
      "easing",
      "bezier",
      "t1",
      "t2",
      "line",
      "layer",
      "linkgroup",
    ],
  );
});

test("event channels follow their editing switches and keep a selected one", () => {
  const offered = eventBatchFieldsFor({ layer: false, linkgroup: false }).map(({ key }) => key);
  assert.ok(!offered.includes("layer"));
  assert.ok(!offered.includes("linkgroup"));
  assert.ok(offered.includes("bezier"));

  // A stored draft that names a channel the switch now hides keeps it listed.
  const kept = batchFieldsWithSelected(
    "events",
    eventBatchFieldsFor({ layer: false }),
    "layer",
  ).map(({ key }) => key);
  assert.deepEqual(kept.slice(kept.indexOf("line")), ["line", "layer", "linkgroup"]);
});

test("a saved note channel stays offered while its switch is off", () => {
  const offered = noteBatchFieldsFor({ speed: false, hitSound: false });
  assert.ok(!offered.some(({ key }) => key === "speed"));
  const kept = batchFieldsWithSelected("notes", offered, "speed").map(({ key }) => key);
  assert.equal(kept[kept.indexOf("positionX") + 1], "speed");
});

test("event field strategies own specialized input and operations", () => {
  const strategy = eventBatchField("bezier")?.value;
  assert.deepEqual(strategy?.operations, ["To"]);
  assert.equal(strategy?.input, "bezier");
  assert.equal(typeof strategy?.parse, "function");
  assert.equal(typeof strategy?.format, "function");
  assert.equal(typeof strategy?.apply, "function");
});

test("note channels without an editing switch stay available", () => {
  const offered = noteBatchFieldsFor({ speed: false, alpha: false, hitSound: true }).map(
    ({ key }) => key,
  );

  // Position and both timing channels have no switch, so an unrelated
  // note-properties setting cannot filter them out.
  for (const key of ["positionX", "startTime", "endTime", "line", "judgeArea"]) {
    assert.ok(offered.includes(key), `expected ${key} to be offered`);
  }
  assert.ok(!offered.includes("speed"));
  assert.ok(!offered.includes("alpha"));
  assert.ok(offered.includes("hitSound"));
});

test("note channels lead with position and keep both beat bounds above line", () => {
  const keys = noteBatchFields().map(({ key }) => key);
  assert.equal(keys[0], "positionX");
  assert.deepEqual(keys.slice(keys.indexOf("startTime"), keys.indexOf("startTime") + 3), [
    "startTime",
    "endTime",
    "line",
  ]);
});

test("batch labels resolve after the editor catalog is registered", () => {
  const previous = getLanguage();
  registerDeferredCatalogs();
  try {
    setLanguage("zh");
    const field = noteBatchFields().find(({ key }) => key === "positionX");
    const operation = BATCH_OPERATIONS.find(([key]) => key === "By");
    assert.equal(field?.label, "editor.commands.multiEdit.channel.positionX");
    assert.equal(operation?.[1], "editor.commands.multiEdit.operation.by");
    assert.equal(t(field?.label ?? ""), "PositionX，横坐标");
    assert.equal(t(operation?.[1]), "By，增减");
  } finally {
    setLanguage(previous);
  }
});

test("note hand is a native batch field with categorical To semantics", () => {
  extendFields.register({
    id: "hand",
    objectKind: "note",
    field: "hand",
    label: "Hand",
    kind: "select",
    options: [
      ["", "Unmarked"],
      ["left", "Left"],
      ["right", "Right"],
    ],
  });
  try {
    assert.ok(noteBatchFields().some(({ key }) => key === "hand"));
    assert.deepEqual(batchFieldDefinition("notes", "hand")?.value.operations, ["To"]);
    const note = {
      type: 1,
      startTime: [0, 0, 1],
      endTime: [0, 0, 1],
      positionX: 0,
    };
    const snapshot = {
      chart: { judgeLineList: [{ notes: [note], numOfNotes: 1 }] },
      lineIndex: 0,
      eventLayer: 0,
      focus: "notes",
      notes: [{ index: 0, lineIndex: 0, note }],
      events: [],
    };
    const result = previewMultiEdit(snapshot, "notes", {
      field: "hand",
      operation: "By",
      lower: "left",
      upper: "right",
    });
    assert.equal(result.changes[0].after.hand, "left");
  } finally {
    extendFields.unregister("hand");
  }
});

test("numeric contributed extend fields keep the standard batch operations", () => {
  extendFields.register({
    id: "test-number",
    objectKind: "note",
    field: "testNumber",
    label: "Test number",
    kind: "number",
  });
  try {
    const note = {
      type: 1,
      startTime: [0, 0, 1],
      endTime: [0, 0, 1],
      positionX: 0,
      testNumber: 3,
    };
    const result = previewMultiEdit(
      {
        chart: { judgeLineList: [{ notes: [note], numOfNotes: 1 }] },
        lineIndex: 0,
        eventLayer: 0,
        focus: "notes",
        notes: [{ index: 0, lineIndex: 0, note }],
        events: [],
      },
      "notes",
      { field: "testNumber", operation: "By", lower: "2", upper: "2" },
    );
    assert.equal(result.changes[0].after.testNumber, 5);
  } finally {
    extendFields.unregister("test-number");
  }
});

test("startTime bounds accept beat notation and write beat values", () => {
  const first = {
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: 0,
    end: 1,
    easingType: 1,
  };
  const second = {
    startTime: [1, 0, 1],
    endTime: [2, 0, 1],
    start: 0,
    end: 1,
    easingType: 1,
  };
  const snapshot = {
    chart: {
      judgeLineList: [{ eventLayers: [{ moveXEvents: [first, second] }] }],
    },
    lineIndex: 0,
    eventLayer: 0,
    focus: "events",
    notes: [],
    events: [
      { type: "moveXEvents", index: 0, lineIndex: 0, event: first },
      { type: "moveXEvents", index: 1, lineIndex: 0, event: second },
    ],
  };

  const result = previewMultiEdit(snapshot, "events", {
    field: "t1",
    operation: "To",
    lower: "1:1/2",
    upper: "3:1/2",
    easingType: 1,
    cycle: "1",
    disturbance: "0",
  });

  assert.deepEqual(result.changes[0].after.startTime, fromNumber(2.5));
  assert.deepEqual(result.changes[1].after.startTime, fromNumber(3.5));
  assert.equal(beatValue(result.changes[0].after.startTime), 2.5);
  assert.equal(beatValue(result.changes[1].after.startTime), 3.5);
});

test("event type filter edits every selected track", () => {
  const moveX = {
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: 0,
    end: 1,
    easingType: 1,
  };
  const moveY = {
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: 10,
    end: 11,
    easingType: 1,
  };
  const snapshot = {
    chart: {
      judgeLineList: [{ eventLayers: [{ moveXEvents: [moveX], moveYEvents: [moveY] }] }],
    },
    lineIndex: 0,
    eventLayer: 0,
    focus: "events",
    notes: [],
    events: [
      { type: "moveXEvents", index: 0, lineIndex: 0, event: moveX },
      { type: "moveYEvents", index: 0, lineIndex: 0, event: moveY },
    ],
  };

  const result = previewMultiEdit(snapshot, "events", {
    eventTypes: ["moveXEvents", "moveYEvents"],
    field: "both",
    operation: "By",
    lower: "5",
    upper: "5",
  });

  assert.equal(result.changes.length, 2);
  assert.equal(result.changes[0].type, "moveXEvents");
  assert.equal(result.changes[0].after.start, 5);
  assert.equal(result.changes[0].after.end, 6);
  assert.equal(result.changes[1].type, "moveYEvents");
  assert.equal(result.changes[1].after.start, 15);
  assert.equal(result.changes[1].after.end, 16);
});

test("event type filter rejects mixed value families", () => {
  const event = {
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: [10, 20, 30],
    end: [40, 50, 60],
    easingType: 1,
  };
  assert.throws(
    () =>
      previewMultiEdit(
        {
          chart: {
            judgeLineList: [{ eventLayers: [{ moveXEvents: [event], colorEvents: [event] }] }],
          },
          lineIndex: 0,
          eventLayer: 0,
          focus: "events",
          notes: [],
          events: [{ type: "moveXEvents", index: 0, lineIndex: 0, event }],
        },
        "events",
        {
          eventTypes: ["moveXEvents", "colorEvents"],
          field: "both",
          operation: "By",
          lower: "1",
          upper: "1",
        },
      ),
    /same value type|同一种值类型/u,
  );
});

test("RGB event channels update both colour endpoints", () => {
  const event = {
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: [10, 20, 30],
    end: [40, 50, 60],
    easingType: 1,
  };
  const result = previewMultiEdit(
    {
      chart: { judgeLineList: [{ eventLayers: [{ colorEvents: [event] }] }] },
      lineIndex: 0,
      eventLayer: 0,
      focus: "events",
      notes: [],
      events: [{ type: "colorEvents", index: 0, lineIndex: 0, event }],
    },
    "events",
    {
      eventTypes: ["colorEvents"],
      field: "red",
      operation: "To",
      lower: "255",
      upper: "255",
    },
  );
  assert.deepEqual(result.changes[0].after.start, [255, 20, 30]);
  assert.deepEqual(result.changes[0].after.end, [255, 50, 60]);
});

test("a batch edit keeps a hooked event's pair pinned and caches a new tail", () => {
  const hooked = {
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: 10,
    end: 10,
    easingType: 1,
    inst: 1,
    [HOOK_TAIL_FIELD]: 20,
  };
  const snapshot = {
    chart: { judgeLineList: [{ eventLayers: [{ moveXEvents: [hooked] }] }] },
    lineIndex: 0,
    eventLayer: 0,
    focus: "events",
    notes: [],
    events: [{ type: "moveXEvents", index: 0, lineIndex: 0, event: hooked }],
  };

  // A tail edit replaces the cache so the unhook restores what the batch wrote.
  const tailEdit = previewMultiEdit(snapshot, "events", {
    field: "end",
    operation: "To",
    lower: "40",
    upper: "40",
  });
  assert.equal(tailEdit.changes[0].after.end, 10, "the rendered pair stays pinned");
  assert.equal(tailEdit.changes[0].after[HOOK_TAIL_FIELD], 40);

  // A head edit leaves the cached tail alone, matching an inspector edit.
  const headEdit = previewMultiEdit(snapshot, "events", {
    field: "start",
    operation: "To",
    lower: "15",
    upper: "15",
  });
  assert.equal(headEdit.changes[0].after.start, 15);
  assert.equal(headEdit.changes[0].after.end, 15);
  assert.equal(headEdit.changes[0].after[HOOK_TAIL_FIELD], 20);
});

test("a batch that sets an event's line moves the event to that line", () => {
  const event = {
    id: "event-a",
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: 0,
    end: 1,
    easingType: 1,
  };
  const snapshot = {
    chart: {
      judgeLineList: [
        { eventLayers: [{ moveXEvents: [event] }] },
        { eventLayers: [{ moveXEvents: [] }] },
      ],
    },
    lineIndex: 0,
    eventLayer: 0,
    focus: "events",
    notes: [],
    events: [{ type: "moveXEvents", index: 0, lineIndex: 0, event }],
  };

  const result = previewMultiEdit(snapshot, "events", {
    field: "line",
    operation: "To",
    lower: "1",
    upper: "1",
  });

  assert.equal(result.changes[0].copy, false, "a line edit moves the event, it does not copy");
  assert.equal(result.changes[0].lineIndex, 1);
  assert.equal(result.chart.judgeLineList[0].eventLayers[0].moveXEvents.length, 0);
  const moved = result.chart.judgeLineList[1].eventLayers[0].moveXEvents;
  assert.equal(moved.length, 1);
  assert.equal(moved[0].id, "event-a");
  assert.deepEqual([...(result.multiEventSelection.get(1) ?? [])], ["moveXEvents:0"]);
});

test("a batch that sets an event's layer moves it and follows that layer", () => {
  const event = {
    id: "event-b",
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: 0,
    end: 1,
    easingType: 1,
  };
  const snapshot = {
    chart: { judgeLineList: [{ eventLayers: [{ moveXEvents: [event] }] }] },
    lineIndex: 0,
    eventLayer: 0,
    focus: "events",
    notes: [],
    events: [{ type: "moveXEvents", index: 0, lineIndex: 0, event }],
  };

  // The upper bound is not part of a layer destination.
  const result = previewMultiEdit(snapshot, "events", {
    field: "layer",
    operation: "To",
    lower: "2",
    upper: "0",
  });

  assert.equal(result.eventLayer, 2);
  assert.equal(result.chart.judgeLineList[0].eventLayers[0].moveXEvents.length, 0);
  assert.equal(result.chart.judgeLineList[0].eventLayers[2].moveXEvents.length, 1);
  assert.deepEqual([...result.eventSelection], ["moveXEvents:0"]);
});

test("an event track without layers rejects the layer field", () => {
  const colour = {
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: [255, 0, 0],
    end: [0, 0, 255],
    easingType: 1,
  };
  assert.throws(
    () =>
      previewMultiEdit(
        {
          chart: { judgeLineList: [{ eventLayers: [{ colorEvents: [colour] }] }] },
          lineIndex: 0,
          eventLayer: 0,
          focus: "events",
          notes: [],
          events: [{ type: "colorEvents", index: 0, lineIndex: 0, event: colour }],
        },
        "events",
        {
          eventTypes: ["colorEvents"],
          field: "layer",
          operation: "To",
          lower: "1",
          upper: "1",
        },
      ),
    /event layer|事件层/u,
  );
});

/** A note-only snapshot on one line. */
function noteSnapshot(notes) {
  return {
    chart: { judgeLineList: [{ notes, numOfNotes: notes.length }] },
    lineIndex: 0,
    eventLayer: 0,
    focus: "notes",
    notes: notes.map((note, index) => ({ index, lineIndex: 0, note })),
    events: [],
  };
}

test("note batch edits can set the start and end beat", () => {
  const tap = { type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1], positionX: 0 };
  const hold = {
    type: 2,
    startTime: [1, 0, 1],
    endTime: [2, 0, 1],
    positionX: 1,
  };
  const snapshot = noteSnapshot([tap, hold]);

  const startEdit = previewMultiEdit(snapshot, "notes", {
    field: "startTime",
    operation: "To",
    lower: "0:1/2",
    upper: "0:1/2",
  });
  assert.deepEqual(startEdit.changes[0].after.startTime, fromNumber(0.5));
  assert.deepEqual(startEdit.changes[0].after.endTime, fromNumber(0.5));
  assert.deepEqual(startEdit.changes[1].after.startTime, fromNumber(0.5));

  const endEdit = previewMultiEdit(snapshot, "notes", {
    field: "endTime",
    operation: "To",
    lower: "4",
    upper: "4",
  });
  // A tap keeps its single beat: the end sets the one time it has.
  assert.deepEqual(endEdit.changes[0].after.startTime, fromNumber(4));
  assert.deepEqual(endEdit.changes[0].after.endTime, fromNumber(4));
  // A hold moves only its end.
  assert.deepEqual(endEdit.changes[1].after.startTime, fromNumber(1));
  assert.deepEqual(endEdit.changes[1].after.endTime, fromNumber(4));
});

test("a batch that still names the old note keys edits the same values", () => {
  const tap = { type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1], positionX: 0.25 };
  const snapshot = noteSnapshot([tap]);

  const moved = previewMultiEdit(snapshot, "notes", {
    field: "x",
    operation: "By",
    lower: "5",
    upper: "5",
  });
  assert.equal(moved.changes[0].after.positionX, 5.25);

  const retimed = previewMultiEdit(snapshot, "notes", {
    field: "t1",
    operation: "To",
    lower: "2",
    upper: "2",
  });
  assert.deepEqual(retimed.changes[0].after.startTime, fromNumber(2));
  assert.deepEqual(retimed.changes[0].after.endTime, fromNumber(2));
});

test("an event bezier batch writes one curve to every selected event", () => {
  const first = {
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: 0,
    end: 1,
    easingType: 1,
  };
  const second = {
    startTime: [1, 0, 1],
    endTime: [2, 0, 1],
    start: 1,
    end: 2,
    easingType: 2,
  };
  const snapshot = {
    chart: {
      judgeLineList: [{ eventLayers: [{ moveXEvents: [first, second] }] }],
    },
    lineIndex: 0,
    eventLayer: 0,
    focus: "events",
    notes: [],
    events: [
      { type: "moveXEvents", index: 0, lineIndex: 0, event: first },
      { type: "moveXEvents", index: 1, lineIndex: 0, event: second },
    ],
  };

  const result = previewMultiEdit(snapshot, "events", {
    field: "bezier",
    operation: "To",
    lower: "0.2 0 0.8 1",
  });

  assert.equal(result.changes.length, 2);
  for (const change of result.changes) {
    assert.equal(change.after.bezier, 1);
    assert.deepEqual(change.after.bezierPoints, [0.2, 0, 0.8, 1]);
  }
  // An unusable text value falls back to the identity curve.
  const repaired = previewMultiEdit(snapshot, "events", {
    field: "bezier",
    operation: "To",
    lower: "0 0",
  });
  assert.deepEqual(repaired.changes[0].after.bezierPoints, [0, 0, 1, 1]);
});

test("a bezier batch is legal for every event value family", () => {
  const colour = {
    startTime: [0, 0, 1],
    endTime: [1, 0, 1],
    start: [255, 0, 0],
    end: [0, 0, 255],
    easingType: 1,
  };
  const snapshot = {
    chart: { judgeLineList: [{ eventLayers: [{ colorEvents: [colour] }] }] },
    lineIndex: 0,
    eventLayer: 0,
    focus: "events",
    notes: [],
    events: [{ type: "colorEvents", index: 0, lineIndex: 0, event: colour }],
  };

  // A curve rewrites no endpoint value, so the field is common to every family
  // and survives the event-type selection the panel now sends.
  const result = previewMultiEdit(snapshot, "events", {
    field: "bezier",
    operation: "To",
    eventTypes: ["colorEvents"],
    lower: "2.1 0 2.9 1",
  });

  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].after.bezier, 1);
  assert.deepEqual(result.changes[0].after.bezierPoints, [1, 0, 1, 1]);
});

test("notes do not accept the bezier event field", () => {
  const tap = { type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1], positionX: 0 };
  assert.throws(() =>
    previewMultiEdit(noteSnapshot([tap]), "notes", {
      field: "bezier",
      operation: "To",
      lower: "0 0 1 1",
    }),
  );
});

/** A note snapshot over a chart with `lineCount` lines. */
function noteLinesSnapshot(notes, lineCount) {
  const lines = Array.from({ length: lineCount }, () => ({ notes: [], numOfNotes: 0 }));
  lines[0].notes = notes;
  lines[0].numOfNotes = notes.length;
  return {
    chart: { judgeLineList: lines },
    lineIndex: 0,
    eventLayer: 0,
    focus: "notes",
    notes: notes.map((note, index) => ({ index, lineIndex: 0, note })),
    events: [],
  };
}

test("a batch skips the objects the chart cannot store and reports how many", () => {
  const notes = [
    { type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1], positionX: 0 },
    { type: 1, startTime: [1, 0, 1], endTime: [1, 0, 1], positionX: 1 },
    { type: 1, startTime: [2, 0, 1], endTime: [2, 0, 1], positionX: 2 },
  ];
  // The bounds spread the targets over lines 1, 1.5, and 2; the chart has two
  // lines, so only the first note has a line to land on.
  const result = previewMultiEdit(noteLinesSnapshot(notes, 2), "notes", {
    field: "line",
    operation: "To",
    lower: "1",
    upper: "2",
  });

  assert.equal(result.changes.length, 1);
  assert.equal(result.skipped, 2);
  assert.equal(result.changes[0].lineIndex, 1);
  assert.deepEqual(
    result.chart.judgeLineList.map((line) => line.notes.map((note) => note.positionX)),
    [[1, 2], [0]],
    "the skipped notes stay on their line instead of failing the batch",
  );
});

test("a batch with no object left to change commits nothing", () => {
  const notes = [
    { type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1], positionX: 0 },
    { type: 1, startTime: [1, 0, 1], endTime: [1, 0, 1], positionX: 1 },
  ];
  const snapshot = noteLinesSnapshot(notes, 2);
  const result = previewMultiEdit(snapshot, "notes", {
    field: "line",
    operation: "To",
    lower: "5",
    upper: "5",
  });

  assert.equal(result.changes.length, 0);
  assert.equal(result.skipped, 2);
  assert.deepEqual(
    result.chart.judgeLineList.map((line) => line.notes.map((note) => note.positionX)),
    [[0, 1], []],
  );
});

/** A chart with two equal-valued events on each of the X and Y tracks. */
function equalTrackSnapshot() {
  const event = (time) => ({
    startTime: [time, 0, 1],
    endTime: [time + 1, 0, 1],
    start: 0,
    end: 0,
    easingType: 1,
  });
  const moveX = [event(0), event(1)];
  const moveY = [event(0), event(1)];
  return {
    chart: { judgeLineList: [{ eventLayers: [{ moveXEvents: moveX, moveYEvents: moveY }] }] },
    lineIndex: 0,
    eventLayer: 0,
    focus: "events",
    notes: [],
    events: [
      { type: "moveXEvents", index: 0, lineIndex: 0, event: moveX[0] },
      { type: "moveXEvents", index: 1, lineIndex: 0, event: moveX[1] },
      { type: "moveYEvents", index: 0, lineIndex: 0, event: moveY[0] },
      { type: "moveYEvents", index: 1, lineIndex: 0, event: moveY[1] },
    ],
  };
}

/** One disturbance plan over both value tracks, optionally with an explicit seed. */
function disturbancePlan(snapshot, seed) {
  return previewMultiEdit(snapshot, "events", {
    eventTypes: ["moveXEvents", "moveYEvents"],
    field: "start",
    operation: "By",
    lower: "0",
    upper: "0",
    easingType: 1,
    disturbance: "10",
    ...(seed === undefined ? {} : { seed }),
  });
}

test("X and Y tracks draw from independent disturbance streams", () => {
  const snapshot = equalTrackSnapshot();
  const result = disturbancePlan(snapshot, 7);
  const values = (type) =>
    result.changes
      .filter((change) => change.type === type)
      .sort((left, right) => left.index - right.index)
      .map((change) => change.after.start);

  assert.notDeepEqual(values("moveXEvents"), values("moveYEvents"));
});

test("an explicit seed reproduces the values an apply reuses", () => {
  const snapshot = equalTrackSnapshot();
  const sample = (seed) =>
    disturbancePlan(snapshot, seed).changes.map((change) => change.after.start);

  assert.deepEqual(sample(7), sample(7));
  assert.notDeepEqual(sample(7), sample(8));
});

test("a plan without an explicit seed draws a new disturbance sample", () => {
  const snapshot = equalTrackSnapshot();
  const signatures = new Set(
    Array.from({ length: 5 }, () =>
      JSON.stringify(disturbancePlan(snapshot).changes.map((change) => change.after.start)),
    ),
  );

  assert.ok(signatures.size > 1);
});
