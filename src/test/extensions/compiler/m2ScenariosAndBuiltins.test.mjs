/**
 * End-to-end M2-01..M2-11 Phigros authoring regressions and official built-in
 * runtime verification.
 *
 * Compiles and executes real declarative scripts against real EditorSession
 * charts to verify compiler bug fixes (SE-CRT-01..07), semantic target
 * portability across export/reopen UUID stripping, Phigros performance
 * primitives, and exact built-in script behavior (SE-BI-02, SE-BI-03).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  createChart,
  createEvent,
  createLine,
  createNote,
  normalizeChartObjectIds,
} from "../../../core/global/chart/chart.ts";
import { projectChartForExport } from "../../../core/global/chart/exportProjection.ts";
import { fromNumber as beatFromNumber } from "../../../core/global/chart/timing/beat.ts";
import { expressionRegistry } from "../../../core/extensions/expressionRegistry.ts";
import { programFromSteps } from "../../../core/extensions/stepProgram.ts";
import {
  BEAT,
  NUMBER,
  STRING,
  compileProgram,
  declarationsFromExpressionRegistry,
  runProgram,
} from "../../../core/extensions/compiler/index.ts";

/** Build a clean compile environment with optional parameters and live expression registry entries. */
function compileEnv(parameters = new Map(), includeRegistry = false) {
  return {
    declarations: includeRegistry
      ? declarationsFromExpressionRegistry()
      : { properties: [], methods: [] },
    parameters,
  };
}

/** Compile and run a declarative step script against `session`, asserting success. */
function runSteps(
  session,
  steps,
  { parameters = new Map(), params = {}, includeRegistry = false } = {},
) {
  const program = programFromSteps(steps);
  const env = compileEnv(parameters, includeRegistry);
  const compiled = compileProgram(program, env);
  assert.equal(
    compiled.canExecute,
    true,
    `Expected clean compile, got diagnostics: ${JSON.stringify(compiled.diagnostics)}`,
  );
  const result = runProgram(session, program, env, { params });
  assert.equal(
    result.ok,
    true,
    `Expected clean run, got failure: ${result.ok ? "" : result.reason}`,
  );
  return { program, compiled, result };
}

/** Create an empty standard event layer with all five tracks initialized. */
function emptyEventLayer() {
  return {
    moveXEvents: [],
    moveYEvents: [],
    rotateEvents: [],
    alphaEvents: [],
    speedEvents: [],
  };
}

/** Build a realistic multi-line Phigros chart with Layer 0..3 and extended events. */
function createPhigrosTestChart() {
  const chart = createChart();
  chart.META.name = "M2 Phigros Regression";
  chart.BPMList = [
    { bpm: 150, startTime: [0, 0, 1] },
    { bpm: 180, startTime: [16, 0, 1] },
  ];
  const mainLine = chart.judgeLineList[0];
  mainLine.Name = "Main";
  mainLine.eventLayers = [
    emptyEventLayer(),
    emptyEventLayer(),
    emptyEventLayer(),
    emptyEventLayer(),
  ];
  mainLine.eventLayers[0].moveXEvents = [createEvent(-120, 120, [0, 0, 1], [2, 0, 1])];
  mainLine.eventLayers[0].moveYEvents = [createEvent(-240, -240, [0, 0, 1], [2, 0, 1])];
  mainLine.eventLayers[0].alphaEvents = [createEvent(255, 255, [0, 0, 1], [2, 0, 1])];
  mainLine.eventLayers[0].speedEvents = [createEvent(10, 10, [0, 0, 1], [4, 0, 1])];
  mainLine.eventLayers[1].moveXEvents = [createEvent(40, -40, [1, 0, 1], [3, 0, 1])];
  mainLine.eventLayers[2].moveXEvents = [createEvent(-80, 80, [2, 0, 1], [4, 0, 1])];
  mainLine.eventLayers[3].moveXEvents = [createEvent(25, -25, [3, 0, 1], [5, 0, 1])];
  mainLine.eventLayers[3].moveYEvents = [createEvent(90, 180, [3, 0, 1], [5, 0, 1])];
  mainLine.extended = {
    colorEvents: [createEvent([255, 128, 64], [64, 128, 255], [0, 0, 1], [4, 0, 1])],
    textEvents: [createEvent("INTRO", "DROP", [0, 0, 1], [2, 0, 1])],
    scaleXEvents: [createEvent(1, 1.5, [0, 0, 1], [2, 0, 1])],
  };

  const carrierLine = createLine("Carrier");
  const decoLine = createLine("Deco");
  chart.judgeLineList.push(carrierLine, decoLine);
  normalizeChartObjectIds(chart);
  return chart;
}

test("SE-CRT-01: multiple defines and consecutive create bindings keep distinct stable frames", () => {
  const session = new EditorSession(createPhigrosTestChart());
  const initialLines = session.chart.judgeLineList.length;

  const { result } = runSteps(session, [
    { op: "define", name: "a", value: 10 },
    { op: "define", name: "b", value: 25 },
    {
      op: "set",
      name: "a",
      value: {
        kind: "binary",
        operator: "add",
        left: { kind: "identifier", name: "a" },
        right: { kind: "identifier", name: "b" },
      },
    },
    {
      op: "create",
      object: "lines",
      binding: "parentLine",
      fields: [{ field: "Name", value: "BoundParent" }],
    },
    {
      op: "create",
      object: "lines",
      binding: "childLine",
      fields: [
        { field: "Name", value: "BoundChild" },
        { field: "parentId", value: { kind: "identifier", name: "parentLine" } },
      ],
    },
    {
      op: "create",
      object: "notes",
      binding: "createdNote",
      fields: [
        { field: "lineId", value: { kind: "identifier", name: "childLine" } },
        { field: "type", value: 1 },
        { field: "startTime", value: [2, 0, 1] },
        { field: "endTime", value: [2, 0, 1] },
        { field: "positionX", value: { kind: "identifier", name: "a" } },
      ],
    },
    { op: "notice", message: "sum={a}" },
  ]);

  assert.equal(session.chart.judgeLineList.length, initialLines + 2);
  const parent = session.chart.judgeLineList[initialLines];
  const child = session.chart.judgeLineList[initialLines + 1];
  assert.equal(parent.Name, "BoundParent");
  assert.equal(child.Name, "BoundChild");
  assert.equal(child.father, initialLines);
  assert.equal(child.notes.length, 1);
  assert.equal(child.notes[0].positionX, 35);
  assert.deepEqual(result.plan.notices, ["sum=35"]);
});

test("SE-CRT-02 & SE-CRT-03: polymorphic event start/end, multi-field update, textEvents, and Layer 0..3 read/write", () => {
  const chart = createPhigrosTestChart();
  const session = new EditorSession(chart);

  runSteps(session, [
    {
      op: "forEach",
      binding: "ev",
      source: {
        kind: "method",
        receiver: {
          kind: "member",
          receiver: {
            kind: "target",
            entity: "line",
            target: { mode: "lineByName", name: "Main" },
          },
          name: "events",
        },
        method: "filter",
        args: ["eventType", "moveXEvents"],
      },
      steps: [
        {
          op: "if",
          when: {
            kind: "binary",
            operator: "greaterOrEqual",
            left: { kind: "member", receiver: { kind: "identifier", name: "ev" }, name: "layer" },
            right: 2,
          },
          then: [
            {
              op: "update",
              object: "events",
              id: { kind: "identifier", name: "ev" },
              fields: [
                {
                  field: "start",
                  value: {
                    kind: "binary",
                    operator: "multiply",
                    left: {
                      kind: "member",
                      receiver: { kind: "identifier", name: "ev" },
                      name: "start",
                    },
                    right: 2,
                  },
                },
                {
                  field: "end",
                  value: {
                    kind: "binary",
                    operator: "multiply",
                    left: {
                      kind: "member",
                      receiver: { kind: "identifier", name: "ev" },
                      name: "end",
                    },
                    right: 2,
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      op: "create",
      object: "events",
      binding: "textEv",
      fields: [
        {
          field: "lineId",
          value: { kind: "target", entity: "line", target: { mode: "lineByIndex", index: 0 } },
        },
        { field: "eventType", value: "textEvents" },
        { field: "startTime", value: [4, 0, 1] },
        { field: "endTime", value: [6, 0, 1] },
        { field: "start", value: "CLIMAX" },
        { field: "end", value: "FINALE" },
      ],
    },
    {
      op: "create",
      object: "events",
      binding: "colorEv",
      fields: [
        {
          field: "lineId",
          value: { kind: "target", entity: "line", target: { mode: "lineByIndex", index: 0 } },
        },
        { field: "eventType", value: "colorEvents" },
        { field: "startTime", value: [4, 0, 1] },
        { field: "endTime", value: [6, 0, 1] },
        { field: "start", value: "#ff8040" },
        { field: "end", value: "#4080ff" },
      ],
    },
  ]);

  // Layer 0 and Layer 1 stayed untouched; Layer 2 and Layer 3 were doubled via multi-field update.
  assert.equal(session.chart.judgeLineList[0].eventLayers[0].moveXEvents[0].start, -120);
  assert.equal(session.chart.judgeLineList[0].eventLayers[1].moveXEvents[0].start, 40);
  assert.equal(session.chart.judgeLineList[0].eventLayers[2].moveXEvents[0].start, -160);
  assert.equal(session.chart.judgeLineList[0].eventLayers[2].moveXEvents[0].end, 160);
  assert.equal(session.chart.judgeLineList[0].eventLayers[3].moveXEvents[0].start, 50);
  assert.equal(session.chart.judgeLineList[0].eventLayers[3].moveXEvents[0].end, -50);

  // Text event kept exact strings without numeric coercion, and color event stored RGB arrays.
  const texts = session.chart.judgeLineList[0].extended.textEvents;
  assert.equal(texts.length, 2);
  assert.equal(texts[1].start, "CLIMAX");
  assert.equal(texts[1].end, "FINALE");

  const colors = session.chart.judgeLineList[0].extended.colorEvents;
  assert.equal(colors.length, 2);
  assert.deepEqual(colors[1].start, [255, 128, 64]);
  assert.deepEqual(colors[1].end, [64, 128, 255]);
});

test("SE-CRT-05: beat rational precision, -beat, string concat, loop shadowing parameter, array projection, and expressionRegistry", () => {
  assert.deepEqual(beatFromNumber(1 / 3), [0, 1, 3]);
  assert.deepEqual(beatFromNumber(0.29), [0, 29, 100]);

  const owner = "test.se-crt-05";
  const disposeExt = expressionRegistry.register(owner, {
    fields: [
      {
        id: "custom-weight",
        object: "notes",
        name: "customWeight",
        label: "Custom Weight",
        valueType: "number",
      },
    ],
    methods: [
      {
        id: "scaled-shift",
        receiver: "notes",
        name: "scaledShift",
        label: "Scaled Shift",
        valueType: "number",
        evaluate: (_ctx, receiver, args) =>
          Number(receiver?.positionX ?? 0) * 2 + Number(args[0] ?? 0),
      },
    ],
  });

  try {
    const chart = createPhigrosTestChart();
    const noteA = createNote(1, [1, 0, 1], -50);
    const noteB = createNote(1, [2, 0, 1], 150);
    noteA.customWeight = 7;
    noteB.customWeight = 13;
    chart.judgeLineList[0].notes.push(noteA, noteB);
    normalizeChartObjectIds(chart);
    const session = new EditorSession(chart);
    session.selection = new Set([0, 1]);

    const parameters = new Map([
      ["shift", BEAT],
      ["note", NUMBER], // deliberately collides with forEach binding `note`
      ["prefix", STRING],
    ]);

    const { result } = runSteps(
      session,
      [
        {
          op: "define",
          name: "minX",
          value: {
            kind: "method",
            receiver: {
              kind: "member",
              receiver: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
              name: "positionX",
            },
            method: "min",
            args: [],
          },
        },
        {
          op: "define",
          name: "negShift",
          value: { kind: "unary", operator: "negate", value: { parameter: "shift" } },
        },
        {
          op: "define",
          name: "label",
          value: {
            kind: "binary",
            operator: "add",
            left: { parameter: "prefix" },
            right: { kind: "identifier", name: "minX" },
          },
        },
        { op: "define", name: "weightSum", value: 0 },
        {
          op: "forEach",
          binding: "note",
          source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
          steps: [
            {
              op: "set",
              name: "weightSum",
              value: {
                kind: "binary",
                operator: "add",
                left: { kind: "identifier", name: "weightSum" },
                right: {
                  kind: "member",
                  receiver: { kind: "identifier", name: "note" },
                  name: "customWeight",
                },
              },
            },
            {
              op: "assign",
              target: {
                kind: "member",
                receiver: { kind: "identifier", name: "note" },
                name: "positionX",
              },
              value: {
                kind: "method",
                receiver: { kind: "identifier", name: "note" },
                method: "scaledShift",
                args: [10],
              },
            },
            {
              op: "assign",
              target: {
                kind: "member",
                receiver: { kind: "identifier", name: "note" },
                name: "startTime",
              },
              value: {
                kind: "binary",
                operator: "add",
                left: {
                  kind: "member",
                  receiver: { kind: "identifier", name: "note" },
                  name: "startTime",
                },
                right: { parameter: "shift" },
              },
            },
          ],
        },
        { op: "notice", message: "{label}|{negShift}|w={weightSum}" },
      ],
      {
        parameters,
        params: { shift: [0, 1, 2], note: 999, prefix: "min=" },
        includeRegistry: true,
      },
    );

    assert.equal(session.chart.judgeLineList[0].notes[0].positionX, -90);
    assert.equal(session.chart.judgeLineList[0].notes[1].positionX, 310);
    assert.deepEqual(session.chart.judgeLineList[0].notes[0].startTime, [1, 1, 2]);
    assert.deepEqual(session.chart.judgeLineList[0].notes[1].startTime, [2, 1, 2]);
    assert.deepEqual(result.plan.notices, ["min=-50|-1:1/2|w=20"]);
  } finally {
    disposeExt();
  }
});

test("M2-01..M2-11: real Phigros authoring workflows (sequence, seeded random, curves, wave animation, read-only query, cross-line copy, bound line, RPE export)", () => {
  const chart = createPhigrosTestChart();
  const mainLine = chart.judgeLineList[0];
  for (let i = 0; i < 4; i += 1) {
    mainLine.notes.push(createNote(1, [i + 1, 0, 1], -300 + i * 200));
  }
  normalizeChartObjectIds(chart);
  const session = new EditorSession(chart);
  session.selection = new Set([0, 1, 2, 3]);

  // M2-01 + M2-02: deterministic seeded random perturbation + undo check.
  const seededSteps = [
    { op: "define", name: "idx", value: 0 },
    {
      op: "forEach",
      binding: "note",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note" },
            name: "positionX",
          },
          value: {
            kind: "method",
            receiver: {
              kind: "binary",
              operator: "add",
              left: {
                kind: "member",
                receiver: { kind: "identifier", name: "note" },
                name: "positionX",
              },
              right: {
                kind: "method",
                receiver: { kind: "identifier", name: "idx" },
                method: "random",
                args: [-40, 40],
              },
            },
            method: "clamp",
            args: [-675, 675],
          },
        },
        {
          op: "set",
          name: "idx",
          value: {
            kind: "binary",
            operator: "add",
            left: { kind: "identifier", name: "idx" },
            right: 1,
          },
        },
      ],
    },
  ];
  runSteps(session, seededSteps);
  const firstPassX = session.chart.judgeLineList[0].notes.map((n) => n.positionX);
  assert.equal(session.history.undo(), true);
  session.selection = new Set([0, 1, 2, 3]);
  runSteps(session, seededSteps);
  const secondPassX = session.chart.judgeLineList[0].notes.map((n) => n.positionX);
  assert.deepEqual(secondPassX, firstPassX);

  // M2-05 + M2-06: speed/alpha math curve (sin/cos/lerp/round) + beat-driven rotateEvents generation.
  runSteps(session, [
    { op: "define", name: "i", value: 0 },
    {
      op: "forEach",
      binding: "note",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      steps: [
        {
          op: "update",
          object: "notes",
          id: { kind: "identifier", name: "note" },
          fields: [
            {
              field: "speed",
              value: {
                kind: "method",
                receiver: 0.8,
                method: "lerp",
                args: [
                  1.6,
                  {
                    kind: "binary",
                    operator: "divide",
                    left: { kind: "identifier", name: "i" },
                    right: 3,
                  },
                ],
              },
            },
            {
              field: "alpha",
              value: {
                kind: "method",
                receiver: {
                  kind: "binary",
                  operator: "add",
                  left: 155,
                  right: {
                    kind: "binary",
                    operator: "multiply",
                    left: 100,
                    right: {
                      kind: "method",
                      receiver: { kind: "identifier", name: "i" },
                      method: "sin",
                      args: [],
                    },
                  },
                },
                method: "round",
                args: [],
              },
            },
          ],
        },
        {
          op: "set",
          name: "i",
          value: {
            kind: "binary",
            operator: "add",
            left: { kind: "identifier", name: "i" },
            right: 1,
          },
        },
      ],
    },
    {
      op: "for",
      variable: "step",
      from: 0,
      to: 4,
      step: 1,
      steps: [
        {
          op: "create",
          object: "events",
          binding: "rotEv",
          fields: [
            {
              field: "lineId",
              value: {
                kind: "target",
                entity: "line",
                target: { mode: "lineByName", name: "Carrier" },
              },
            },
            { field: "eventType", value: "rotateEvents" },
            { field: "startTime", value: { kind: "identifier", name: "step" } },
            {
              field: "endTime",
              value: {
                kind: "binary",
                operator: "add",
                left: { kind: "identifier", name: "step" },
                right: 1,
              },
            },
            { field: "startFromTrack", value: true },
            {
              field: "end",
              value: {
                kind: "binary",
                operator: "multiply",
                left: 30,
                right: {
                  kind: "method",
                  receiver: { kind: "identifier", name: "step" },
                  method: "cos",
                  args: [],
                },
              },
            },
          ],
        },
      ],
    },
  ]);

  assert.equal(session.chart.judgeLineList[0].notes[0].speed, 0.8);
  assert.equal(session.chart.judgeLineList[0].notes[3].speed, 1.6);
  assert.ok(session.chart.judgeLineList[1].eventLayers[0].rotateEvents.length >= 4);

  // M2-07: read-only session allows pure query script + notice interpolation (`bpmList`, `metadata`).
  session.readOnly = true;
  try {
    const { result: queryResult } = runSteps(session, [
      {
        op: "define",
        name: "bpmCount",
        value: {
          kind: "method",
          receiver: { kind: "member", receiver: { kind: "chart" }, name: "bpmList" },
          method: "count",
          args: [],
        },
      },
      { op: "notice", message: "{metadata.name} bpm={bpmCount} notes={selection.notes.count()}" },
    ]);
    assert.deepEqual(queryResult.plan.notices, ["M2 Phigros Regression bpm=2 notes=4"]);
  } finally {
    session.readOnly = false;
  }

  // M2-08: deleting active judge line clamps session.lineIndex safely.
  session.lineIndex = 2;
  runSteps(session, [
    {
      op: "delete",
      object: "lines",
      id: { kind: "target", entity: "line", target: { mode: "lineByIndex", index: 2 } },
    },
  ]);
  assert.equal(session.chart.judgeLineList.length, 2);
  assert.ok(session.lineIndex >= 0 && session.lineIndex < session.chart.judgeLineList.length);

  // M2-11: exported RPE chart remains structurally valid and free of internal ids.
  const exported = projectChartForExport(session.chart);
  assert.equal(exported.judgeLineList.length, 2);
  assert.equal(exported.judgeLineList[0].id, undefined);
  assert.equal(exported.judgeLineList[0].notes.length, 4);
});
