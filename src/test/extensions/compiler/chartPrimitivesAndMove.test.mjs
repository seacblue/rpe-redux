/* eslint-disable max-lines -- comprehensive PR-4 chart primitives and UUID-preserving move contract suite. */
/**
 * Comprehensive verification for PR-4 chart transaction UUID-preserving `move`,
 * writable ownership fields, judge-line control curves, high-frequency charting
 * script primitives, optional trigger context, and the Split Line template.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { chartFingerprint } from "../../../core/edit/document/chartRevision.ts";
import { captureSelection } from "../../../core/edit/selection/snapshot.ts";
import { applyChartTransaction } from "../../../core/edit/transaction/preview.ts";
import { locateNote, findEvent } from "../../../core/edit/transaction/locations.ts";
import {
  createChart,
  createEvent,
  createLine,
  createNote,
  normalizeChartObjectIds,
} from "../../../core/global/chart/chart.ts";
import { SceneRuntime } from "../../../core/global/chart/runtime/scene.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { readTimelineMarkers } from "../../../core/global/chart/timelineMarkers.ts";
import { setNoiseLineMode } from "../../../core/global/chart/noise/noiseLine.ts";
import {
  BUILTIN_SCRIPT_TEMPLATES,
  SCRIPT_NODE_REGISTRY,
  SPLIT_LINE_SCRIPT_TEMPLATE,
  createForkableScriptTemplate,
} from "../../../core/extensions/scriptNodeRegistry.ts";
import { parameterType, scriptRegistry } from "../../../core/extensions/scripts.ts";
import { programFromSteps, stepsFromProgram } from "../../../core/extensions/stepProgram.ts";
import { analyzeStepScopes, validateStepProgram } from "../../../core/extensions/steps.ts";
import {
  NUMBER,
  STRING,
  compileProgram,
  entityId,
  requiredProgramCapabilities,
  runProgram,
  runProgramAsync,
} from "../../../core/extensions/compiler/index.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";

/** Build an empty normal event layer with all five standard tracks. */
function emptyLayer() {
  return {
    moveXEvents: [],
    moveYEvents: [],
    rotateEvents: [],
    alphaEvents: [],
    speedEvents: [],
  };
}

/** Create a deterministic 3-line chart populated with notes, layers 0..2, and extended events. */
function createRichTestChart() {
  const chart = createChart();
  chart.META.name = "PR-4 Chart Primitives Fixture";
  chart.BPMList = [{ bpm: 120, startTime: [0, 0, 1] }];

  const line0 = chart.judgeLineList[0];
  line0.Name = "Main";
  line0.eventLayers = [emptyLayer(), emptyLayer(), emptyLayer()];
  line0.eventLayers[0].moveXEvents = [
    createEvent(-100, 100, [0, 0, 1], [2, 0, 1]),
    createEvent(100, 200, [2, 0, 1], [4, 0, 1]),
  ];
  line0.eventLayers[0].moveYEvents = [createEvent(0, 50, [0, 0, 1], [2, 0, 1])];
  line0.eventLayers[1].moveXEvents = [createEvent(10, 20, [1, 0, 1], [3, 0, 1])];
  line0.extended = {
    colorEvents: [createEvent([255, 0, 0], [0, 255, 0], [0, 0, 1], [4, 0, 1])],
    textEvents: [createEvent("HELLO", "WORLD", [0, 0, 1], [2, 0, 1])],
  };
  line0.notes = [
    createNote(1, [0, 0, 1], -150),
    createNote(2, [1, 0, 1], 0, [2, 0, 1]),
    { ...createNote(3, [2, 0, 1], 150), isFake: 1 },
  ];
  line0.numOfNotes = 2;
  line0.alphaControl = [
    { x: 0, alpha: 1, easing: 1 },
    { x: 600, alpha: 0.25, easing: 2 },
  ];

  const line1 = createLine("Target");
  line1.eventLayers = [emptyLayer(), emptyLayer(), emptyLayer()];
  line1.notes = [createNote(1, [3, 0, 1], 50)];
  line1.numOfNotes = 1;

  const line2 = createLine("Backup");
  line2.eventLayers = [emptyLayer(), emptyLayer(), emptyLayer()];
  line2.notes = [];
  line2.numOfNotes = 0;

  chart.judgeLineList.push(line1, line2);
  normalizeChartObjectIds(chart);
  return chart;
}

/** Build a clean compile environment from a parameter type map. */
function compileEnv(parameters = new Map()) {
  return { declarations: { properties: [], methods: [] }, parameters };
}

/** Compile and run declarative steps synchronously against `session`, asserting success. */
function runSteps(session, steps, options = {}) {
  const program = programFromSteps(steps);
  const env = compileEnv(options.parameters ?? new Map());
  const compiled = compileProgram({ ...program, name: options.name ?? "test" }, env);
  assert.equal(
    compiled.canExecute,
    true,
    `Expected clean compile, got diagnostics: ${JSON.stringify(compiled.diagnostics)}`,
  );
  const result = runProgram(session, { ...program, name: options.name ?? "test" }, env, {
    params: options.params ?? {},
    trigger: options.trigger,
    label: options.label ?? "Test script",
    onNotice: options.onNotice,
  });
  assert.equal(
    result.ok,
    true,
    `Expected clean run, got failure: ${result.ok ? "" : result.reason}`,
  );
  return { program, compiled, result };
}

/** Build a compile environment map from a template's parameter schema. */
function parametersFromSchema(schema) {
  const map = new Map();
  for (const [name, param] of Object.entries(schema.parameters)) {
    map.set(name, parameterType(param));
  }
  return map;
}

// ---------------------------------------------------------------------------
// 1. Transaction kernel UUID-preserving move
// ---------------------------------------------------------------------------

test("transaction notes.move preserves UUIDs, updates numOfNotes, applies optional patch, and supports swaps & undo/redo", () => {
  const session = new EditorSession(createRichTestChart());
  const line0 = session.chart.judgeLineList[0];
  const line1 = session.chart.judgeLineList[1];

  const tap0 = line0.notes[0];
  const fake0 = line0.notes[2];
  const tap1 = line1.notes[0];

  // Cross-line swap + fake note transfer + atomic patch in one transaction.
  const committed = applyChartTransaction(session, {
    label: "Move notes across lines",
    notes: {
      move: [
        { id: tap0.id, lineId: line1.id, patch: { positionX: -75 } },
        { id: fake0.id, lineIndex: 2 },
        { id: tap1.id, lineIndex: 0, patch: { speed: 1.5 } },
      ],
    },
  });
  assert.equal(committed.status, "committed");

  const next0 = session.chart.judgeLineList[0];
  const next1 = session.chart.judgeLineList[1];
  const next2 = session.chart.judgeLineList[2];

  // Exact UUIDs preserved on destination lines.
  const movedTap0 = next1.notes.find((note) => note.id === tap0.id);
  const movedFake0 = next2.notes.find((note) => note.id === fake0.id);
  const movedTap1 = next0.notes.find((note) => note.id === tap1.id);
  assert.ok(movedTap0, "tap0 should exist on line1 with original UUID");
  assert.equal(movedTap0.positionX, -75);
  assert.ok(movedFake0, "fake0 should exist on line2 with original UUID");
  assert.equal(movedFake0.isFake, 1);
  assert.ok(movedTap1, "tap1 should exist on line0 with original UUID");
  assert.equal(movedTap1.speed, 1.5);

  // Scoring counts exclude Holds (type 2):
  // line0: had tap0(1), hold0(0), flick0(1) = 2 -> -tap0(1) -flick0(1) +tap1(1) = 1
  // line1: had tap1(1) = 1 -> -tap1(1) +tap0(1) = 1
  // line2: had 0 -> +flick0(1) = 1
  assert.equal(next0.notes.length, 2);
  assert.equal(next0.numOfNotes, 1);
  assert.equal(next1.notes.length, 1);
  assert.equal(next1.numOfNotes, 1);
  assert.equal(next2.notes.length, 1);
  assert.equal(next2.numOfNotes, 1);

  // Moving a Hold (weight 0) while patching its type to Tap (weight 1) updates target scoring count accurately.
  const hold0 = next0.notes.find((note) => note.type === 2);
  assert.ok(hold0);
  const holdToTap = applyChartTransaction(session, {
    label: "Move hold and convert to tap",
    notes: {
      move: [{ id: hold0.id, lineIndex: 2, patch: { type: 1 } }],
    },
  });
  assert.equal(holdToTap.status, "committed");
  assert.equal(session.chart.judgeLineList[0].numOfNotes, 1);
  assert.equal(session.chart.judgeLineList[2].numOfNotes, 2);
  assert.equal(session.travel("undo"), true);
  assert.equal(session.chart.judgeLineList[0].numOfNotes, 1);
  assert.equal(session.chart.judgeLineList[2].numOfNotes, 1);

  // Location index reflects moved positions immediately.
  assert.equal(locateNote(session.chart, tap0.id)?.lineIndex, 1);
  assert.equal(locateNote(session.chart, fake0.id)?.lineIndex, 2);
  assert.equal(locateNote(session.chart, tap1.id)?.lineIndex, 0);

  // Undo & redo keep note ownership and counts accurate.
  assert.equal(session.travel("undo"), true);
  assert.equal(locateNote(session.chart, tap0.id)?.lineIndex, 0);
  assert.equal(locateNote(session.chart, tap1.id)?.lineIndex, 1);
  assert.equal(session.chart.judgeLineList[0].numOfNotes, 2);
  assert.equal(session.chart.judgeLineList[2].notes.length, 0);

  assert.equal(session.travel("redo"), true);
  assert.equal(locateNote(session.chart, tap0.id)?.lineIndex, 1);
  assert.equal(locateNote(session.chart, fake0.id)?.lineIndex, 2);
});

test("transaction notes.move handles same-line no-op/patch and rejects conflicts, immutable id patch, negative beat, and noise line", () => {
  const session = new EditorSession(createRichTestChart());
  const line0 = session.chart.judgeLineList[0];
  const note0 = line0.notes[0];

  // Same-line move without patch is a clean no-op.
  const noop = applyChartTransaction(session, {
    notes: { move: [{ id: note0.id, lineIndex: 0 }] },
  });
  assert.equal(noop.status, "unchanged");

  // Same-line move with patch updates in place while preserving UUID and slot.
  const patched = applyChartTransaction(session, {
    notes: { move: [{ id: note0.id, lineIndex: 0, patch: { positionX: 42 } }] },
  });
  assert.equal(patched.status, "committed");
  assert.equal(session.chart.judgeLineList[0].notes[0].id, note0.id);
  assert.equal(session.chart.judgeLineList[0].notes[0].positionX, 42);

  // Conflict between update and move on the same note id is rejected.
  const conflict = applyChartTransaction(session, {
    notes: {
      update: [{ id: note0.id, patch: { positionX: 1 } }],
      move: [{ id: note0.id, lineIndex: 1 }],
    },
  });
  assert.equal(conflict.status, "rejected");
  assert.equal(conflict.issues[0].code, "object.operation.conflict");

  // Patching `id` inside move.patch is blocked.
  const immutableId = applyChartTransaction(session, {
    notes: { move: [{ id: note0.id, lineIndex: 1, patch: { id: "fake-id" } }] },
  });
  assert.equal(immutableId.status, "rejected");
  assert.equal(immutableId.issues[0].code, "patch.field.immutable");

  // Negative beat inside move.patch is rejected.
  const negBeat = applyChartTransaction(session, {
    notes: { move: [{ id: note0.id, lineIndex: 1, patch: { startTime: [-1, 0, 1] } }] },
  });
  assert.equal(negBeat.status, "rejected");
  assert.equal(negBeat.issues[0].code, "beat.negative");

  // Moving a note onto an enabled noise line is rejected.
  const noiseChart = createRichTestChart();
  noiseChart.judgeLineList[2] = setNoiseLineMode(
    { ...noiseChart.judgeLineList[2], notes: [], numOfNotes: 0, eventLayers: [] },
    "normal",
  );
  normalizeChartObjectIds(noiseChart);
  const noiseSession = new EditorSession(noiseChart);
  const noiseConflict = applyChartTransaction(noiseSession, {
    notes: { move: [{ id: noiseSession.chart.judgeLineList[0].notes[0].id, lineIndex: 2 }] },
  });
  assert.equal(noiseConflict.status, "rejected");
  assert.equal(
    noiseConflict.issues.some((entry) => entry.code === "noise.line.incompatible"),
    true,
  );
});

test("transaction events.move transfers across lines, layers, and tracks while preserving UUIDs and validating layer rules", () => {
  const session = new EditorSession(createRichTestChart());
  const line0 = session.chart.judgeLineList[0];
  const line1 = session.chart.judgeLineList[1];
  const moveX0 = line0.eventLayers[0].moveXEvents[0];
  const moveX1 = line0.eventLayers[0].moveXEvents[1];
  const colorEv = line0.extended.colorEvents[0];

  // Move moveX0 -> line1 layer 2 moveYEvents with patch; move colorEv -> line1 extended; delete moveX1 in same tx.
  const res = applyChartTransaction(session, {
    label: "Move events across line/layer/track",
    events: {
      move: [
        {
          id: moveX0.id,
          lineId: line1.id,
          layer: 2,
          eventType: "moveYEvents",
          patch: { end: 333 },
        },
        {
          id: colorEv.id,
          lineIndex: 1,
          layer: "extended",
        },
      ],
      delete: [moveX1.id],
    },
  });
  assert.equal(res.status, "committed");

  assert.equal(session.chart.judgeLineList[0].eventLayers[0].moveXEvents.length, 0);
  assert.equal(session.chart.judgeLineList[0].extended.colorEvents.length, 0);

  const landedMoveY = session.chart.judgeLineList[1].eventLayers[2].moveYEvents.find(
    (ev) => ev.id === moveX0.id,
  );
  assert.ok(landedMoveY, "moveX0 should land in line1 layer 2 moveYEvents with same UUID");
  assert.equal(landedMoveY.end, 333);

  const landedColor = session.chart.judgeLineList[1].extended.colorEvents.find(
    (ev) => ev.id === colorEv.id,
  );
  assert.ok(landedColor, "colorEv should land in line1 extended.colorEvents with same UUID");
  assert.deepEqual(landedColor.start, [255, 0, 0]);
  assert.equal(findEvent(session.chart, moveX0.id)?.layerIndex, 2);
  assert.equal(findEvent(session.chart, colorEv.id)?.layerIndex, -1);

  // Reject invalid layer for extended track and missing move target.
  const badExt = applyChartTransaction(session, {
    events: { move: [{ id: colorEv.id, layer: 0 }] },
  });
  assert.equal(badExt.status, "rejected");
  assert.equal(badExt.issues[0].code, "event.layer.extendedRequired");

  const emptyTarget = applyChartTransaction(session, {
    events: { move: [{ id: moveX0.id }] },
  });
  assert.equal(emptyTarget.status, "rejected");
  assert.equal(emptyTarget.issues[0].code, "event.move.target.required");
});

// ---------------------------------------------------------------------------
// 2. Writable ownership fields in compiler & runtime
// ---------------------------------------------------------------------------

test("assigning note.lineId, note.lineIndex, event.lineId, event.layer, and event.eventType emits UUID-preserving moves", () => {
  const session = new EditorSession(createRichTestChart());
  const note0Id = session.chart.judgeLineList[0].notes[0].id;
  const note1Id = session.chart.judgeLineList[0].notes[1].id;
  const line2Id = session.chart.judgeLineList[2].id;
  const ev0Id = session.chart.judgeLineList[0].eventLayers[0].moveXEvents[0].id;
  session.selection = new Set([0, 1]);
  session.eventSelection = new Set(["moveXEvents:0"]);

  // Assign note.lineId inside loop, then note.lineIndex via array broadcast, plus event.layer & event.eventType & event.lineId.
  runSteps(session, [
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note" },
            name: "lineId",
          },
          value: { kind: "target", entity: "line", target: { mode: "lineByName", name: "Backup" } },
        },
      ],
    },
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "events" },
      binding: "ev",
      steps: [
        {
          op: "assign",
          target: { kind: "member", receiver: { kind: "identifier", name: "ev" }, name: "layer" },
          value: 2,
        },
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "ev" },
            name: "eventType",
          },
          value: "moveYEvents",
        },
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "ev" },
            name: "lineIndex",
          },
          value: 1,
        },
      ],
    },
  ]);

  // Verify notes moved to line2 with original UUIDs intact!
  const line2Notes = session.chart.judgeLineList[2].notes;
  assert.equal(
    line2Notes.some((n) => n.id === note0Id),
    true,
  );
  assert.equal(
    line2Notes.some((n) => n.id === note1Id),
    true,
  );
  assert.equal(session.chart.judgeLineList[2].id, line2Id);
  assert.equal(session.chart.judgeLineList[0].notes.length, 1);

  // Verify event moved to line1 layer 2 moveYEvents with original UUID intact!
  const movedEv = session.chart.judgeLineList[1].eventLayers[2].moveYEvents.find(
    (ev) => ev.id === ev0Id,
  );
  assert.ok(
    movedEv,
    "Event should preserve UUID across sequential layer/eventType/lineIndex writes",
  );

  // Also test array broadcast write: selection.notes.lineIndex = 1
  session.lineIndex = 2;
  session.selection = new Set([0, 1]);
  runSteps(session, [
    {
      op: "assign",
      target: {
        kind: "member",
        receiver: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
        name: "lineIndex",
      },
      value: 1,
    },
  ]);
  assert.equal(
    session.chart.judgeLineList[1].notes.some((n) => n.id === note0Id),
    true,
  );
  assert.equal(
    session.chart.judgeLineList[1].notes.some((n) => n.id === note1Id),
    true,
  );
});

test("update statement with ownership fields and patch fields performs an atomic UUID-preserving move", () => {
  const session = new EditorSession(createRichTestChart());
  const note0Id = session.chart.judgeLineList[0].notes[0].id;
  session.selection = new Set([0]);

  runSteps(session, [
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "update",
          object: "notes",
          id: { kind: "identifier", name: "note" },
          fields: [
            { field: "lineIndex", value: 2 },
            { field: "positionX", value: 222 },
          ],
        },
      ],
    },
  ]);

  const landed = session.chart.judgeLineList[2].notes.find((n) => n.id === note0Id);
  assert.ok(landed);
  assert.equal(landed.positionX, 222);
});

// ---------------------------------------------------------------------------
// 3. Judge-line control curves
// ---------------------------------------------------------------------------

test("judge-line control curves (alphaControl..yControl) read, copy, and write cleanly", () => {
  const session = new EditorSession(createRichTestChart());
  const notices = [];

  runSteps(
    session,
    [
      {
        op: "define",
        name: "srcLine",
        value: { kind: "target", entity: "line", target: { mode: "lineByIndex", index: 0 } },
      },
      {
        op: "define",
        name: "dstLine",
        value: { kind: "target", entity: "line", target: { mode: "lineByIndex", index: 1 } },
      },
      {
        op: "define",
        name: "curveCount",
        value: {
          kind: "method",
          method: "count",
          receiver: {
            kind: "member",
            receiver: { kind: "identifier", name: "srcLine" },
            name: "alphaControl",
          },
        },
      },
      { op: "notice", message: "points={curveCount}" },
      // Copy alphaControl from line0 -> line1
      {
        op: "assign",
        target: {
          kind: "member",
          receiver: { kind: "identifier", name: "dstLine" },
          name: "alphaControl",
        },
        value: {
          kind: "member",
          receiver: { kind: "identifier", name: "srcLine" },
          name: "alphaControl",
        },
      },
      // Write posControl from flat triples [x, pos, easing, ...]
      {
        op: "assign",
        target: {
          kind: "member",
          receiver: { kind: "identifier", name: "dstLine" },
          name: "posControl",
        },
        value: { kind: "numberList", items: [0, 1, 1, 500, 1.5, 3] },
      },
      // Write sizeControl from JSON string and broadcast yControl across all lines
      {
        op: "assign",
        target: {
          kind: "member",
          receiver: { kind: "identifier", name: "dstLine" },
          name: "sizeControl",
        },
        value: '[{"x":0,"size":1,"easing":1},{"x":800,"size":2,"easing":4}]',
      },
      {
        op: "assign",
        target: {
          kind: "member",
          receiver: { kind: "member", receiver: { kind: "chart" }, name: "lines" },
          name: "yControl",
        },
        value: { kind: "numberList", items: [0, 1, 1, 1000, 0.5, 2] },
      },
    ],
    { onNotice: (msg) => notices.push(msg) },
  );

  assert.deepEqual(notices, ["points=2"]);
  const line1 = session.chart.judgeLineList[1];
  assert.equal(line1.alphaControl.length, 2);
  assert.equal(line1.alphaControl[1].alpha, 0.25);
  assert.deepEqual(line1.posControl, [
    { x: 0, pos: 1, easing: 1 },
    { x: 500, pos: 1.5, easing: 3 },
  ]);
  assert.deepEqual(line1.sizeControl, [
    { x: 0, size: 1, easing: 1 },
    { x: 800, size: 2, easing: 4 },
  ]);
  for (const line of session.chart.judgeLineList) {
    assert.deepEqual(line.yControl, [
      { x: 0, y: 1, easing: 1 },
      { x: 1000, y: 0.5, easing: 2 },
    ]);
  }
});

// ---------------------------------------------------------------------------
// 4. High-frequency charting ops: move, clone, select, switchLine, setBpm/timing,
//    lineGroup, marker, shaderEvent, effect
// ---------------------------------------------------------------------------

test("move, clone (with binding `as`), select, and switchLine execute cleanly and round-trip steps <-> program", () => {
  const session = new EditorSession(createRichTestChart());
  const origNoteId = session.chart.judgeLineList[0].notes[0].id;
  const origEventId = session.chart.judgeLineList[0].eventLayers[0].moveXEvents[0].id;
  session.selection = new Set([0]);
  session.eventSelection = new Set(["moveXEvents:0"]);

  const steps = [
    // Clone first selected note to line2 with field override and bind `as: "clonedNote"`
    {
      op: "clone",
      object: "notes",
      id: {
        kind: "target",
        entity: "note",
        target: { mode: "selection", entity: "note", index: 0 },
      },
      lineIndex: 2,
      fields: [{ field: "positionX", value: 321 }],
      as: "clonedNote",
    },
    // Move original note to line1 preserving UUID
    {
      op: "move",
      object: "notes",
      id: {
        kind: "target",
        entity: "note",
        target: { mode: "selection", entity: "note", index: 0 },
      },
      lineIndex: 1,
    },
    // Clone selected event onto layer 1 of line1 and bind `as: "clonedEv"`
    {
      op: "clone",
      object: "events",
      id: {
        kind: "target",
        entity: "event",
        target: { mode: "selection", entity: "event", index: 0 },
      },
      lineIndex: 1,
      layer: 1,
      fields: [{ field: "end", value: 450 }],
      as: "clonedEv",
    },
    // Select ONLY the cloned note and switch active line to line2
    {
      op: "setSelection",
      mode: "set",
      target: { kind: "identifier", name: "clonedNote" },
    },
    {
      op: "switchLine",
      target: 2,
    },
  ];

  // Verify lossless step <-> program round-trip!
  const prog = programFromSteps(steps);
  const roundTripped = stepsFromProgram(prog);
  assert.ok(Array.isArray(roundTripped));
  assert.equal(roundTripped.length, steps.length);
  assert.equal(roundTripped[0].op, "clone");
  assert.equal(roundTripped[0].as, "clonedNote");
  assert.equal(roundTripped[1].op, "move");
  assert.equal(roundTripped[3].op, "setSelection");
  assert.equal(roundTripped[4].op, "switchLine");

  runSteps(session, steps);

  // Original note moved to line1 preserving UUID
  assert.equal(
    session.chart.judgeLineList[1].notes.some((n) => n.id === origNoteId),
    true,
  );
  // Cloned note landed on line2 with fresh UUID & overridden positionX
  assert.equal(session.chart.judgeLineList[2].notes.length, 1);
  const clonedNote = session.chart.judgeLineList[2].notes[0];
  assert.notEqual(clonedNote.id, origNoteId);
  assert.equal(clonedNote.positionX, 321);

  // Original event still on line0 layer 0; cloned event on line1 layer 1 with fresh UUID & end=450
  assert.equal(
    session.chart.judgeLineList[0].eventLayers[0].moveXEvents.some((e) => e.id === origEventId),
    true,
  );
  const clonedEv = session.chart.judgeLineList[1].eventLayers[1].moveXEvents[0];
  assert.ok(clonedEv);
  assert.notEqual(clonedEv.id, origEventId);
  assert.equal(clonedEv.end, 450);

  // Active line switched to 2 and selection contains ONLY clonedNote (index 0 on line 2)!
  assert.equal(session.lineIndex, 2);
  assert.deepEqual([...session.selection], [0]);
  assert.equal(session.eventSelection.size, 0);
});

test("selection-only and switchLine-only scripts apply to session even when chart is unchanged", () => {
  const session = new EditorSession(createRichTestChart());
  const historyBefore = session.history.undoStack.length;
  session.lineIndex = 0;
  session.selection = new Set([0]);

  const { result } = runSteps(session, [
    { op: "setSelection", mode: "clear" },
    {
      op: "setSelection",
      mode: "add",
      target: {
        kind: "member",
        receiver: { kind: "target", entity: "line", target: { mode: "lineByIndex", index: 1 } },
        name: "notes",
      },
    },
    { op: "switchLine", target: "Target" },
  ]);

  assert.equal(result.ok, true);
  assert.equal(result.status, "unchanged");
  assert.equal(session.history.undoStack.length, historyBefore);
  assert.equal(session.lineIndex, 1);
  assert.deepEqual([...session.selection], [0]);

  // Selection-only capabilities do NOT require chart.write!
  const compiled = compileProgram(
    {
      ...programFromSteps([{ op: "setSelection", mode: "clear" }]),
      name: "clear-only",
    },
    compileEnv(),
  );
  const caps = requiredProgramCapabilities(compiled.typedProgram).map((entry) => entry.capability);
  assert.equal(caps.includes("selection.write"), true);
  assert.equal(caps.includes("chart.write"), false);
});

test("setBpm / timing, lineGroup, marker, shaderEvent, and effect ops mutate chart data cleanly", () => {
  const session = new EditorSession(createRichTestChart());
  const notices = [];

  runSteps(
    session,
    [
      // BPM: add at beat 4, update at beat 0 via `timing` alias, add beat 8 then remove beat 8
      { op: "setBpm", action: "add", startTime: [4, 0, 1], bpm: 180 },
      { op: "timing", action: "update", startTime: [0, 0, 1], bpm: 140 },
      { op: "setBpm", action: "set", startTime: [8, 0, 1], bpm: 200 },
      { op: "setBpm", action: "remove", startTime: [8, 0, 1] },
      // Line groups: create group + assign line 1 & 2 via createAndAssign
      { op: "lineGroup", action: "create", group: "Background" },
      {
        op: "lineGroup",
        action: "createAndAssign",
        group: "Gameplay",
        lines: { kind: "numberList", items: [1, 2] },
      },
      // Timeline markers: create, update, create & delete
      {
        op: "marker",
        action: "create",
        beat: [4, 0, 1],
        name: "Chorus",
        color: "#ff6600",
        as: "chorusMarker",
      },
      {
        op: "marker",
        action: "update",
        id: { kind: "identifier", name: "chorusMarker" },
        name: "Chorus Drop",
        beat: [6, 0, 1],
      },
      {
        op: "marker",
        action: "create",
        beat: 12,
        name: "Temp",
        as: "tempMarker",
      },
      {
        op: "marker",
        action: "delete",
        id: { kind: "identifier", name: "tempMarker" },
      },
      // Shader events and effects: create, update vars, create & delete
      {
        op: "shaderEvent",
        action: "create",
        shader: "chromatic",
        line: 1,
        startTime: [2, 0, 1],
        endTime: [6, 0, 1],
        global: true,
        order: 2,
        vars: [{ field: "power", value: 0.35 }],
        as: "chromaId",
      },
      {
        op: "shaderEvent",
        action: "update",
        id: { kind: "identifier", name: "chromaId" },
        endTime: [8, 0, 1],
        vars: [{ field: "power", value: 0.75 }],
      },
      {
        op: "effect",
        action: "create",
        shader: "glitch",
        line: 0,
        startTime: [0, 0, 1],
        endTime: [2, 0, 1],
        vars: [{ field: "sampleCount", value: 6 }],
        as: "glitchId",
      },
      {
        op: "effect",
        action: "create",
        shader: "pixel",
        line: 0,
        startTime: [1, 0, 1],
        endTime: [2, 0, 1],
        as: "tempFx",
      },
      {
        op: "effect",
        action: "delete",
        id: { kind: "identifier", name: "tempFx" },
      },
      {
        op: "notice",
        message:
          "groups={chart.lineGroups.count()} markers={chart.markers.count()} shaders={chart.shaderEvents.count()} fx={chart.effects.count()}",
      },
    ],
    { onNotice: (msg) => notices.push(msg) },
  );

  // Verify BPMList
  assert.deepEqual(
    session.chart.BPMList.map((entry) => ({ beat: entry.startTime, bpm: entry.bpm })),
    [
      { beat: [0, 0, 1], bpm: 140 },
      { beat: [4, 0, 1], bpm: 180 },
    ],
  );

  // Verify line groups (createChart starts with ["Default"])
  assert.deepEqual(session.chart.judgeLineGroup, ["Default", "Background", "Gameplay"]);
  assert.equal(session.chart.judgeLineList[1].Group, 2);
  assert.equal(session.chart.judgeLineList[2].Group, 2);

  // Verify markers
  const markers = readTimelineMarkers(session.chart);
  assert.equal(markers.length, 1);
  assert.equal(markers[0].name, "Chorus Drop");
  assert.equal(markers[0].beat, 6);
  assert.equal(markers[0].color, "#ff6600");

  // Verify shaderEvents and effects
  assert.equal(session.chart.shaderEvents.length, 1);
  assert.equal(session.chart.shaderEvents[0].shader, "chromatic");
  assert.equal(session.chart.shaderEvents[0].line, 1);
  assert.deepEqual(session.chart.shaderEvents[0].end, [8, 0, 1]);
  assert.equal(session.chart.shaderEvents[0].global, true);
  assert.equal(session.chart.shaderEvents[0].order, 2);
  assert.equal(session.chart.shaderEvents[0].vars.power, 0.75);

  assert.equal(session.chart.effects.length, 1);
  assert.equal(session.chart.effects[0].shader, "glitch");
  assert.equal(session.chart.effects[0].vars.sampleCount, 6);

  assert.deepEqual(notices, ["groups=3 markers=1 shaders=1 fx=1"]);
});

test("every SCRIPT_NODE_REGISTRY entry creates a valid, compilable step that round-trips cleanly", () => {
  const expectedIds = [
    "move-note",
    "move-event",
    "clone-note",
    "clone-event",
    "select-objects",
    "switch-line",
    "set-bpm",
    "line-group",
    "marker",
    "shader-event",
    "effect",
  ];
  const byId = new Map(SCRIPT_NODE_REGISTRY.map((entry) => [entry.id, entry]));
  for (const id of expectedIds) {
    const def = byId.get(id);
    assert.ok(def, `Missing SCRIPT_NODE_REGISTRY entry: ${id}`);
    const step = def.create();
    const program = programFromSteps([step]);
    const compiled = compileProgram({ ...program, name: id }, compileEnv());
    assert.equal(
      compiled.canExecute,
      true,
      `Registry node "${id}" must compile cleanly, got: ${JSON.stringify(compiled.diagnostics)}`,
    );
    const projected = stepsFromProgram(program);
    assert.ok(Array.isArray(projected) && projected.length === 1, `Node "${id}" must round-trip`);
  }
});

// ---------------------------------------------------------------------------
// 5. Optional triggers & read-only trigger runtime context + legacy compatibility
// ---------------------------------------------------------------------------

test("trigger context exposes kind/text/number/tokens/key/phase read-only in sync and async execution", async () => {
  const session = new EditorSession(createRichTestChart());
  const notices = [];

  const steps = [
    {
      op: "define",
      name: "targetIdx",
      value: { kind: "member", receiver: { kind: "trigger" }, name: "number" },
    },
    {
      op: "define",
      name: "firstToken",
      value: {
        kind: "index",
        receiver: { kind: "member", receiver: { kind: "trigger" }, name: "tokens" },
        index: 0,
      },
    },
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "move",
          object: "notes",
          id: { kind: "identifier", name: "note" },
          lineIndex: { kind: "identifier", name: "targetIdx" },
        },
      ],
    },
    {
      op: "notice",
      message:
        "{trigger.kind}:{firstToken}:{trigger.text}:{trigger.number}:{trigger.key}:{trigger.phase}",
    },
  ];
  session.selection = new Set([0]);
  const note0Id = session.chart.judgeLineList[0].notes[0].id;

  // Test async runner (worker/chunked) with trigger payload auto-parsing tokens & number from text!
  const program = programFromSteps(steps);
  const asyncResult = await runProgramAsync(
    session,
    { ...program, name: "trigger-test" },
    compileEnv(),
    {
      trigger: { kind: "command", text: "split 2", key: "KeyS", phase: "submit" },
      onNotice: (msg) => notices.push(msg),
    },
  );
  assert.equal(asyncResult.ok, true, asyncResult.ok ? "" : asyncResult.reason);
  assert.equal(
    session.chart.judgeLineList[2].notes.some((n) => n.id === note0Id),
    true,
  );
  assert.deepEqual(notices, ["command:split:split 2:2:KeyS:submit"]);

  // Writing to `trigger.text` MUST be rejected at compile time with `target.readOnly`.
  const badProgram = programFromSteps([
    {
      op: "assign",
      target: { kind: "member", receiver: { kind: "trigger" }, name: "text" },
      value: "mutated",
    },
  ]);
  const compiledBad = compileProgram({ ...badProgram, name: "bad-trigger-write" }, compileEnv());
  assert.equal(compiledBad.canExecute, false);
  assert.equal(compiledBad.diagnostics[0].code, "target.readOnly");
});

test("scriptRegistry preserves optional triggers and remains 100% backward compatible with legacy scripts without triggers", async () => {
  const session = new EditorSession(createRichTestChart());
  const disconnect = connectSelectionApi({ session: () => session });
  const controller = new AbortController();
  const manifest = {
    id: "test.pr4.compat",
    name: "PR4 Compat",
    version: "1.0.0",
    kind: "data-only",
    engines: { "rpe-redux": 1 },
    capabilities: ["scripts", "chart.read", "chart.write", "selection.read", "selection.write"],
  };
  const disposers = [];
  try {
    // 1. Legacy script without `triggers`
    disposers.push(
      scriptRegistry.register(
        manifest.id,
        manifest,
        {
          id: "legacy-noop",
          label: "Legacy Script",
          steps: [
            {
              op: "forEach",
              source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
              binding: "note",
              steps: [
                {
                  op: "assign",
                  target: {
                    kind: "member",
                    receiver: { kind: "identifier", name: "note" },
                    name: "positionX",
                  },
                  value: 88,
                },
              ],
            },
          ],
        },
        controller.signal,
        undefined,
        () => ({}),
      ),
    );
    // 2. New script WITH optional `triggers`
    disposers.push(
      scriptRegistry.register(
        manifest.id,
        manifest,
        {
          id: "triggered-split",
          label: "Triggered Split",
          triggers: [{ kind: "modifier-sequence", modifier: "CTRL", inputKind: "digits" }],
          steps: [
            {
              op: "forEach",
              source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
              binding: "note",
              steps: [
                {
                  op: "move",
                  object: "notes",
                  id: { kind: "identifier", name: "note" },
                  lineIndex: { kind: "member", receiver: { kind: "trigger" }, name: "number" },
                },
              ],
            },
          ],
        },
        controller.signal,
        undefined,
        () => ({}),
      ),
    );

    const list = scriptRegistry.list();
    const legacyEntry = list.find((s) => s.id === `${manifest.id}:legacy-noop`);
    const triggerEntry = list.find((s) => s.id === `${manifest.id}:triggered-split`);
    assert.ok(legacyEntry);
    assert.equal(legacyEntry.triggers, undefined);
    assert.ok(triggerEntry);
    assert.equal(triggerEntry.triggers?.length, 1);
    assert.equal(triggerEntry.triggers?.[0].kind, "modifier-sequence");
    assert.equal(triggerEntry.triggers?.[0].modifier, "CTRL");

    // Run legacy script without trigger options
    session.selection = new Set([0]);
    const legacyRes = await scriptRegistry.run(
      `${manifest.id}:legacy-noop`,
      {},
      { interactive: false },
    );
    assert.equal(legacyRes.ok, true);
    assert.equal(session.chart.judgeLineList[0].notes[0].positionX, 88);

    // Run triggered script passing trigger context
    const movedId = session.chart.judgeLineList[0].notes[0].id;
    const triggerRes = await scriptRegistry.run(
      `${manifest.id}:triggered-split`,
      {},
      { interactive: false, trigger: { kind: "command", text: "split 2", number: 2 } },
    );
    assert.equal(triggerRes.ok, true);
    assert.equal(
      session.chart.judgeLineList[2].notes.some((n) => n.id === movedId),
      true,
    );
  } finally {
    controller.abort();
    for (const dispose of disposers) {
      dispose();
    }
    disconnect();
  }
});

// ---------------------------------------------------------------------------
// 6. Split Line / 拆线 built-in reference template end-to-end
// ---------------------------------------------------------------------------

test("Split Line reference template forks cleanly and executes move, clone, and createNewLine modes on real charts", () => {
  assert.ok(BUILTIN_SCRIPT_TEMPLATES.some((tpl) => tpl.id === "split-line"));
  const forked = createForkableScriptTemplate("split-line");
  assert.ok(forked);
  assert.notEqual(forked.steps, SPLIT_LINE_SCRIPT_TEMPLATE.steps);

  const paramTypes = parametersFromSchema(forked.parameters);
  const program = programFromSteps(forked.steps);
  const roundTripped = stepsFromProgram(program);
  assert.ok(Array.isArray(roundTripped) && roundTripped.length === forked.steps.length);

  // Mode A: Move selected notes to existing line 2 preserving original UUIDs.
  {
    const session = new EditorSession(createRichTestChart());
    session.lineIndex = 0;
    session.selection = new Set([0, 1]);
    const id0 = session.chart.judgeLineList[0].notes[0].id;
    const id1 = session.chart.judgeLineList[0].notes[1].id;
    const stayId = session.chart.judgeLineList[0].notes[2].id;

    runSteps(session, forked.steps, {
      name: "split-line-move",
      parameters: paramTypes,
      params: {
        targetLine: 2,
        mode: "move",
        createNewLine: false,
        newLineName: "Unused",
        switchToTarget: true,
      },
    });

    assert.deepEqual(
      session.chart.judgeLineList[0].notes.map((n) => n.id),
      [stayId],
    );
    assert.deepEqual(
      session.chart.judgeLineList[2].notes.map((n) => n.id),
      [id0, id1],
    );
    // Scoring counts exclude Hold (type 2): line0 keeps flick0 (weight 1), line2 gets tap0(1)+hold0(0) = 1.
    assert.equal(session.chart.judgeLineList[0].numOfNotes, 1);
    assert.equal(session.chart.judgeLineList[2].numOfNotes, 1);
    assert.equal(session.lineIndex, 2);
  }

  // Mode B: Clone selected notes to existing line 2 leaving originals intact.
  {
    const session = new EditorSession(createRichTestChart());
    session.lineIndex = 0;
    session.selection = new Set([0]);
    const id0 = session.chart.judgeLineList[0].notes[0].id;

    runSteps(session, forked.steps, {
      name: "split-line-clone",
      parameters: paramTypes,
      params: {
        targetLine: 2,
        mode: "clone",
        createNewLine: false,
        newLineName: "Unused",
        switchToTarget: false,
      },
    });

    assert.equal(
      session.chart.judgeLineList[0].notes.some((n) => n.id === id0),
      true,
    );
    assert.equal(session.chart.judgeLineList[2].notes.length, 1);
    assert.notEqual(session.chart.judgeLineList[2].notes[0].id, id0);
    assert.equal(session.chart.judgeLineList[2].notes[0].positionX, -150);
    assert.equal(session.lineIndex, 0);
  }

  // Mode C: Create a brand-new judge line and move selected notes onto it preserving UUIDs.
  {
    const session = new EditorSession(createRichTestChart());
    session.lineIndex = 0;
    session.selection = new Set([0, 1]);
    const id0 = session.chart.judgeLineList[0].notes[0].id;
    const id1 = session.chart.judgeLineList[0].notes[1].id;

    runSteps(session, forked.steps, {
      name: "split-line-new-line",
      parameters: paramTypes,
      params: {
        targetLine: 0,
        mode: "move",
        createNewLine: true,
        newLineName: "Lead Split",
        switchToTarget: true,
      },
    });

    assert.equal(session.chart.judgeLineList.length, 4);
    const createdLine = session.chart.judgeLineList[3];
    assert.equal(createdLine.Name, "Lead Split");
    assert.deepEqual(
      createdLine.notes.map((n) => n.id),
      [id0, id1],
    );
    assert.equal(createdLine.numOfNotes, 1);
    assert.equal(session.lineIndex, 3);
  }
});

test("boundary & error paths: invalid handles, non-positive BPM, removing last BPM, and missing marker/shader are cleanly refused", () => {
  const session = new EditorSession(createRichTestChart());

  const runExpectFail = (steps, pattern, parameters = new Map()) => {
    const program = programFromSteps(steps);
    const env = compileEnv(parameters);
    const result = runProgram(session, { ...program, name: "error-case" }, env);
    assert.equal(result.ok, false);
    assert.match(result.reason, pattern);
  };

  runExpectFail([{ op: "setBpm", action: "remove", startTime: [0, 0, 1] }], /at least one BPM/iu);
  runExpectFail(
    [{ op: "setBpm", action: "set", startTime: [4, 0, 1], bpm: 0 }],
    /positive finite/iu,
  );
  runExpectFail([{ op: "switchLine", target: 99 }], /does not exist/iu);
  runExpectFail([{ op: "marker", action: "delete", id: "missing-marker" }], /not found/iu);
  runExpectFail([{ op: "effect", action: "delete", id: "missing-fx" }], /not found/iu);
  runExpectFail(
    [{ op: "move", object: "notes", id: { parameter: "n" }, lineIndex: 1 }],
    /not a chart object id|Unknown script parameter/iu,
    new Map([["n", entityId("note")]]),
  );

  // Moving a normal event into "extended" layer or an extended event into layer 0 is rejected.
  const moveXId = session.chart.judgeLineList[0].eventLayers[0].moveXEvents[0].id;
  const colorId = session.chart.judgeLineList[0].extended.colorEvents[0].id;
  const badExt = applyChartTransaction(session, {
    events: { move: [{ id: moveXId, layer: "extended" }] },
  });
  assert.equal(badExt.status, "rejected");
  assert.equal(badExt.issues[0].code, "event.layer.invalid");

  const badNorm = applyChartTransaction(session, {
    events: { move: [{ id: colorId, layer: 0 }] },
  });
  assert.equal(badNorm.status, "rejected");
  assert.equal(badNorm.issues[0].code, "event.layer.extendedRequired");

  // Keep unused imports exercised cleanly for linter parity
  assert.equal(NUMBER.kind, "primitive");
  assert.equal(STRING.kind, "primitive");
});

test("in-script index refresh after move, batch array clone + setSelection, and multi-line setSelection", () => {
  const session = new EditorSession(createRichTestChart());
  session.lineIndex = 0;
  session.selection = new Set([0, 1]);
  const id0 = session.chart.judgeLineList[0].notes[0].id;
  const line2Id = session.chart.judgeLineList[2].id;
  const notices = [];

  // Move note0 -> line 1 -> immediately read updated note.lineIndex -> move again to line 2,
  // then batch-clone line 2's notes into line 1 and select the cloned array.
  runSteps(
    session,
    [
      {
        op: "define",
        name: "firstNote",
        value: {
          kind: "index",
          receiver: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
          index: 0,
        },
      },
      {
        op: "move",
        object: "notes",
        id: { kind: "identifier", name: "firstNote" },
        lineIndex: 1,
      },
      {
        op: "notice",
        message: "afterFirst={firstNote.lineIndex}",
      },
      {
        op: "move",
        object: "notes",
        id: { kind: "identifier", name: "firstNote" },
        lineId: line2Id,
      },
      {
        op: "notice",
        message: "afterSecond={firstNote.lineIndex}",
      },
      {
        op: "clone",
        object: "notes",
        id: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
        lineIndex: 1,
        as: "clonedBatch",
      },
      {
        op: "setSelection",
        mode: "set",
        object: "notes",
        target: { kind: "identifier", name: "clonedBatch" },
      },
    ],
    { onNotice: (msg) => notices.push(msg) },
  );

  assert.deepEqual(notices, ["afterFirst=1", "afterSecond=2"]);
  assert.equal(locateNote(session.chart, id0)?.lineIndex, 2);
  // Line 1 started with 1 note, received 2 cloned notes -> total 3, and the 2 clones are selected.
  assert.equal(session.chart.judgeLineList[1].notes.length, 3);
  assert.equal(session.lineIndex, 1);
  assert.deepEqual(
    [...session.selection].sort((a, b) => a - b),
    [1, 2],
  );

  // Multi-line selection via setSelection (`set` all lines then `remove` line 1 -> leaves lines 0 & 2).
  runSteps(session, [
    {
      op: "setSelection",
      mode: "set",
      object: "lines",
      target: { kind: "member", receiver: { kind: "chart" }, name: "lines" },
    },
    {
      op: "setSelection",
      mode: "remove",
      object: "lines",
      target: {
        kind: "index",
        receiver: { kind: "member", receiver: { kind: "chart" }, name: "lines" },
        index: 1,
      },
    },
  ]);
  assert.equal(session.multiLineEnabled, true);
  assert.deepEqual([...session.targetLineIndices], [0, 2]);
});

// ---------------------------------------------------------------------------
// 7. Regression coverage: seeded array fingerprint swaps, SceneRuntime hints,
//    cross-line/multi-line selection commit, runtime edge cases, step validation,
//    and real Node Worker execution across all new primitives
// ---------------------------------------------------------------------------

test("seeded >=64-note cross-line swap keeps incremental fingerprint exact and updates SceneRuntime cleanly", () => {
  const chart = createChart();
  const l0 = createLine("L0");
  const l1 = createLine("L1");
  l1.bpmfactor = 2;
  l0.notes = Array.from({ length: 70 }, (_, i) => ({
    ...createNote(i === 0 ? 2 : 1, [i, 0, 1], i * 10, i === 0 ? [i + 2, 0, 1] : [i, 0, 1]),
    above: i === 0 ? 0 : 1,
    isFake: i === 0 ? 1 : 0,
  }));
  l1.notes = Array.from({ length: 70 }, (_, i) => createNote(1, [i, 0, 1], -i * 10));
  l0.numOfNotes = 69;
  l1.numOfNotes = 70;
  chart.judgeLineList = [l0, l1];
  normalizeChartObjectIds(chart);

  const session = new EditorSession(chart);
  // Warm up arraySeedCache (>= 64 notes) and SceneRuntime caches.
  chartFingerprint(session.chart);
  const tempo = new TempoMap(session.chart.BPMList);
  const scene = new SceneRuntime();
  scene.compile(session.chart, tempo);
  const rev0 = scene.lines[0].notesRevision;
  const rev1 = scene.lines[1].notesRevision;

  const n0 = session.chart.judgeLineList[0].notes[0].id;
  const n1 = session.chart.judgeLineList[1].notes[0].id;
  const swapped = applyChartTransaction(session, {
    label: "Swap notes across 70-note lines",
    notes: {
      move: [
        { id: n0, lineIndex: 1 },
        { id: n1, lineIndex: 0 },
      ],
    },
  });
  assert.equal(swapped.status, "committed");

  // Incremental fingerprint must match a cold full-chart digest byte-for-byte.
  const liveFp = chartFingerprint(session.chart);
  const coldFp = chartFingerprint(structuredClone(session.chart));
  assert.equal(swapped.afterFingerprint, coldFp);
  assert.equal(liveFp, coldFp);

  // Scoring counts reflect Hold(0) leaving line0 & Tap(1) entering line0.
  assert.equal(session.chart.judgeLineList[0].numOfNotes, 70);
  assert.equal(session.chart.judgeLineList[1].numOfNotes, 69);

  // SceneRuntime noteChangeHints rebuild both lines cleanly and survive undo/redo.
  scene.compile(session.chart, tempo, undefined, [0, 1], session.lastNoteChangeHints);
  assert.ok(scene.lines[0].notesRevision > rev0);
  assert.ok(scene.lines[1].notesRevision > rev1);
  assert.equal(scene.lines[1].noteEntriesByIndex.at(-1)?.note.id, n0);

  assert.equal(session.travel("undo"), true);
  scene.compile(session.chart, tempo, undefined, [0, 1], session.lastNoteChangeHints);
  assert.equal(scene.lines[0].noteEntriesByIndex[0]?.note.id, n0);
  assert.equal(chartFingerprint(session.chart), chartFingerprint(structuredClone(session.chart)));
});

test("selection-only cross-line selection, multi-line note/event selection, and numeric line selection commit cleanly", () => {
  const session = new EditorSession(createRichTestChart());
  session.lineIndex = 0;

  // 1. Selecting notes on line 1 without chart mutation switches active line to 1 so selection matches line 1.
  const line1NoteIds = session.chart.judgeLineList[1].notes.map((n) => n.id);
  const crossLine = runSteps(session, [
    {
      op: "setSelection",
      mode: "set",
      target: {
        kind: "member",
        receiver: { kind: "target", entity: "line", target: { mode: "lineByIndex", index: 1 } },
        name: "notes",
      },
    },
  ]);
  assert.equal(crossLine.result.status, "unchanged");
  assert.equal(session.lineIndex, 1);
  assert.deepEqual(
    captureSelection(session).notes.map((entry) => entry.note.id),
    line1NoteIds,
  );

  // 2. Selecting notes spanning lines 0 and 1 enables multi-line mode so captureSelection sees every note.
  runSteps(session, [
    {
      op: "setSelection",
      mode: "set",
      target: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
    },
  ]);
  assert.equal(session.multiLineEnabled, true);
  assert.equal(session.multiLineMode, "notes");
  assert.equal(captureSelection(session).notes.length, 4);

  // 3. Selecting lines by numeric index or numeric index list compiles and applies cleanly.
  runSteps(session, [
    {
      op: "setSelection",
      mode: "set",
      object: "lines",
      target: 2,
    },
  ]);
  assert.equal(session.multiLineEnabled, false);
  assert.equal(session.lineIndex, 2);

  runSteps(session, [
    {
      op: "setSelection",
      mode: "set",
      object: "lines",
      target: { kind: "numberList", items: [0, 2] },
    },
  ]);
  assert.equal(session.multiLineEnabled, true);
  assert.deepEqual([...session.targetLineIndices], [0, 2]);
});

test("runtime edge cases: lineGroup sanitization/empty/duplicates, marker duplicate id binding, shader update validation, and color broadcast", () => {
  const chart = createRichTestChart();
  chart.markers = [{ id: "dup-m", beat: 1, name: "Original" }];
  chart.judgeLineList[0].extended.colorEvents = [
    createEvent([255, 255, 255], [255, 255, 255], [0, 0, 1], [1, 0, 1]),
    createEvent([255, 255, 255], [255, 255, 255], [1, 0, 1], [2, 0, 1]),
  ];
  normalizeChartObjectIds(chart);
  const session = new EditorSession(chart);

  // lineGroup: forbidden chars normalized, empty lines still create group, duplicate line indices deduplicated.
  runSteps(session, [
    {
      op: "lineGroup",
      action: "createAndAssign",
      group: "Lead (A)",
      lines: { kind: "numberList", items: [1, 1] },
    },
    {
      op: "lineGroup",
      action: "createAndAssign",
      group: "EmptyFolder",
      lines: {
        kind: "method",
        receiver: { kind: "member", receiver: { kind: "chart" }, name: "lines" },
        method: "filter",
        args: ["Name", "NO_SUCH_LINE"],
      },
    },
    // marker: creating with a duplicate explicit id binds the deduplicated id rather than the pre-existing one.
    {
      op: "marker",
      action: "create",
      id: "dup-m",
      beat: 4,
      name: "Second",
      as: "createdMarkerId",
    },
    {
      op: "marker",
      action: "delete",
      id: { kind: "variable", name: "createdMarkerId" },
    },
    // shaderEvent: updating from chromatic_2 -> glitch strips stale `clone: true`.
    {
      op: "shaderEvent",
      action: "create",
      shader: "chromatic_2",
      line: 0,
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      as: "fxId",
    },
    {
      op: "shaderEvent",
      action: "update",
      id: { kind: "variable", name: "fxId" },
      shader: "glitch",
    },
    // Broadcast RGB color with B=0 ([255, 128, 0]) across multiple colorEvents without elementwise slicing.
    {
      op: "assign",
      target: {
        kind: "member",
        receiver: {
          kind: "method",
          receiver: { kind: "member", receiver: { kind: "chart" }, name: "events" },
          method: "filter",
          args: ["eventType", "colorEvents"],
        },
        name: "start",
      },
      value: { kind: "numberList", items: [255, 128, 0] },
    },
  ]);

  assert.equal(session.chart.judgeLineGroup.includes("Lead A"), true);
  assert.equal(
    session.chart.judgeLineList[1].Group,
    session.chart.judgeLineGroup.indexOf("Lead A"),
  );
  assert.equal(session.chart.judgeLineGroup.includes("EmptyFolder"), true);
  assert.deepEqual(
    readTimelineMarkers(session.chart).map((m) => m.name),
    ["Original"],
  );
  assert.equal(session.chart.shaderEvents[0].shader, "glitch");
  assert.equal(session.chart.shaderEvents[0].clone, undefined);
  assert.deepEqual(
    session.chart.judgeLineList[0].extended.colorEvents.map((e) => e.start),
    [
      [255, 128, 0],
      [255, 128, 0],
    ],
  );

  // Updating shaderEvent with startTime > endTime is rejected cleanly.
  const inverted = runProgram(
    session,
    {
      ...programFromSteps([
        {
          op: "shaderEvent",
          action: "update",
          id: session.chart.shaderEvents[0].id,
          startTime: [10, 0, 1],
        },
      ]),
      name: "inverted-shader-update",
    },
    compileEnv(),
  );
  assert.equal(inverted.ok, false);
  assert.match(inverted.reason, /endTime must not precede startTime/iu);
});

test("step validation and scope analysis accept SPLIT_LINE_SCRIPT_TEMPLATE and array clone bindings while rejecting malformed slots", () => {
  // Forkable Split Line template must pass step validator and report zero scope issues.
  assert.equal(validateStepProgram(SPLIT_LINE_SCRIPT_TEMPLATE.steps), null);
  for (const [, info] of analyzeStepScopes(SPLIT_LINE_SCRIPT_TEMPLATE.steps)) {
    assert.deepEqual(info.issues, []);
  }

  // Cloning a collection binds an array variable usable as a forEach source in steps.ts.
  const cloneAndLoopSteps = [
    {
      op: "clone",
      object: "notes",
      id: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      lineIndex: 1,
      as: "clones",
    },
    {
      op: "forEach",
      source: { kind: "variable", name: "clones" },
      binding: "c",
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "binding", name: "c", object: "notes" },
            name: "positionX",
          },
          value: 0,
        },
      ],
    },
  ];
  assert.equal(validateStepProgram(cloneAndLoopSteps), null);

  // Malformed optional expressions on move, marker, and shaderEvent are rejected.
  assert.notEqual(
    validateStepProgram([{ op: "move", object: "notes", id: "abc", lineId: { kind: "bogus" } }]),
    null,
  );
  assert.notEqual(
    validateStepProgram([{ op: "marker", action: "create", beat: { kind: "bogus" }, name: "X" }]),
    null,
  );
  assert.notEqual(
    validateStepProgram([
      { op: "shaderEvent", action: "create", shader: { kind: "bogus" }, startTime: 0, endTime: 1 },
    ]),
    null,
  );
});

test("Node Worker backend executes all new charting primitives and Split Line template off-thread", async () => {
  const session = new EditorSession(createRichTestChart());
  const origNoteId = session.chart.judgeLineList[0].notes[0].id;
  session.selection = new Set([0]);
  const notices = [];

  const allPrimitives = programFromSteps([
    {
      op: "move",
      object: "notes",
      id: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      lineIndex: 1,
    },
    {
      op: "clone",
      object: "events",
      id: {
        kind: "method",
        receiver: { kind: "member", receiver: { kind: "chart" }, name: "events" },
        method: "filter",
        args: ["eventType", "moveXEvents"],
      },
      lineIndex: 2,
      layer: 1,
      as: "clonedEvs",
    },
    { op: "setBpm", action: "set", startTime: [4, 0, 1], bpm: 175 },
    {
      op: "lineGroup",
      action: "createAndAssign",
      group: "WorkerGroup",
      lines: { kind: "numberList", items: [1, 2] },
    },
    { op: "marker", action: "create", beat: [2, 0, 1], name: "WorkerDrop", color: "#33aaee" },
    {
      op: "shaderEvent",
      action: "create",
      shader: "chromatic",
      line: 1,
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
    },
    {
      op: "effect",
      action: "create",
      shader: "glitch",
      line: 0,
      startTime: [1, 0, 1],
      endTime: [3, 0, 1],
    },
    { op: "setSelection", mode: "set", target: { kind: "variable", name: "clonedEvs" } },
    { op: "switchLine", target: 2 },
    { op: "notice", message: "worker={trigger.text}:{trigger.number}" },
  ]);

  const workerResult = await runProgramAsync(
    session,
    { ...allPrimitives, name: "worker-all-primitives" },
    compileEnv(),
    {
      executionMode: "worker",
      trigger: { kind: "command", text: "go 9", key: "KeyG", phase: "submit" },
      onNotice: (msg) => notices.push(msg),
    },
  );
  assert.equal(workerResult.ok, true, workerResult.ok ? "" : workerResult.reason);
  assert.equal(workerResult.execution?.backend, "node-worker");
  assert.equal(
    session.chart.judgeLineList[1].notes.some((n) => n.id === origNoteId),
    true,
  );
  assert.equal(session.chart.judgeLineGroup.includes("WorkerGroup"), true);
  assert.equal(readTimelineMarkers(session.chart)[0]?.name, "WorkerDrop");
  assert.equal(session.chart.shaderEvents.length, 1);
  assert.equal(session.chart.effects.length, 1);
  assert.equal(session.lineIndex, 2);
  assert.deepEqual(notices, ["worker=go 9:9"]);

  // Also execute Split Line template off-thread via Node Worker.
  const splitSession = new EditorSession(createRichTestChart());
  splitSession.selection = new Set([0, 1]);
  const splitId0 = splitSession.chart.judgeLineList[0].notes[0].id;
  const splitRes = await runProgramAsync(
    splitSession,
    { ...programFromSteps(SPLIT_LINE_SCRIPT_TEMPLATE.steps), name: "worker-split-line" },
    compileEnv(parametersFromSchema(SPLIT_LINE_SCRIPT_TEMPLATE.parameters)),
    {
      executionMode: "worker",
      params: {
        targetLine: 2,
        mode: "move",
        createNewLine: false,
        newLineName: "Unused",
        switchToTarget: true,
      },
    },
  );
  assert.equal(splitRes.ok, true, splitRes.ok ? "" : splitRes.reason);
  assert.equal(splitRes.execution?.backend, "node-worker");
  assert.equal(
    splitSession.chart.judgeLineList[2].notes.some((n) => n.id === splitId0),
    true,
  );
  assert.equal(splitSession.lineIndex, 2);
});
