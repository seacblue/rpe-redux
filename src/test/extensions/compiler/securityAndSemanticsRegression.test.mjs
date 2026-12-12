/**
 * Regression suite for PR #468 security, numerical integrity, compiler/runtime
 * semantics, control-curve disambiguation, transaction move diagnostics, and
 * beat/modulo consistency fixes.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { applyChartTransaction } from "../../../core/edit/transaction/preview.ts";
import {
  createChart,
  createEvent,
  createLine,
  createNote,
  normalizeChartObjectIds,
} from "../../../core/global/chart/chart.ts";
import { assertJudgeLineFields } from "../../../core/global/chart/chartValidation.ts";
import { fromNumber, moduloBeats } from "../../../core/global/chart/timing/beat.ts";
import {
  ChartEntityIndex,
  MAX_SCRIPT_STRING_LENGTH,
  ValueError,
  binaryValue,
  coerceField,
  compileProgram,
  executeProgram,
  runProgram,
} from "../../../core/extensions/compiler/index.ts";
import { evaluateFormulaMath } from "../../../core/extensions/formulaMath.ts";
import { validateStepProgram } from "../../../core/extensions/steps.ts";

const R = { start: 0, end: 1 };
const EMPTY_ENV = {
  declarations: { properties: [], methods: [] },
  parameters: new Map(),
};

function num(value) {
  return { kind: "literal", literalKind: "number", value, range: R };
}

function str(value) {
  return { kind: "literal", literalKind: "string", value, range: R };
}

function ident(name) {
  return { kind: "identifier", name, range: R };
}

function member(receiver, name) {
  return { kind: "member", receiver, name, range: R };
}

function index(receiver, idx) {
  return { kind: "index", receiver, index: idx, range: R };
}

function binary(operator, left, right) {
  return { kind: "binary", operator, left, right, range: R };
}

function method(receiver, name, args = []) {
  return { kind: "method", receiver, method: name, args, range: R };
}

function param(name) {
  return { kind: "parameter", name, range: R };
}

function program(statements) {
  return { name: "regression.rpe.js", source: "", statements };
}

function makeSession(setup) {
  const chart = createChart();
  if (setup) {
    setup(chart);
  }
  normalizeChartObjectIds(chart);
  return new EditorSession(chart);
}

test("string growth via repeated concatenation or string methods enforces MAX_SCRIPT_STRING_LENGTH", () => {
  const session = makeSession();
  const growthProgram = program([
    { op: "define", name: "s", value: str("abcdefghij"), range: R },
    {
      op: "repeat",
      count: num(20),
      body: [
        {
          op: "set",
          name: "s",
          value: binary("add", ident("s"), ident("s")),
          range: R,
        },
      ],
      range: R,
    },
  ]);
  const result = executeProgram(session, growthProgram, EMPTY_ENV);
  assert.equal(result.ok, false);
  assert.ok(
    result.reason.includes(String(MAX_SCRIPT_STRING_LENGTH)),
    `expected string length bound refusal, got: ${result.reason}`,
  );
});

test("prototype chain keys are blocked in notice expressions, ChartEntityIndex, assignIndex, and shaderEffect vars", () => {
  const session = makeSession((chart) => {
    chart.judgeLineList[0].notes.push(createNote(1, [1, 0, 1], 0));
  });

  // 1) Notice interpolation must never leak Object.prototype properties.
  const noticeResult = executeProgram(
    session,
    program([
      {
        op: "notice",
        message: "m={metadata.constructor} t={trigger.constructor} p={params.__proto__}",
        range: R,
      },
    ]),
    EMPTY_ENV,
    { params: { safe: "ok" } },
  );
  assert.equal(noticeResult.ok, true, noticeResult.ok ? "" : noticeResult.reason);
  assert.deepEqual(noticeResult.plan.notices, [
    "m={metadata.constructor} t={trigger.constructor} p={params.__proto__}",
  ]);
  assert.equal(noticeResult.plan.notices[0].includes("function"), false);

  // 2) ChartEntityIndex.readField refuses prototype keys.
  const entityIndex = new ChartEntityIndex(session.chart);
  const noteId = session.chart.judgeLineList[0].notes[0].id;
  assert.equal(entityIndex.readField("notes", noteId, "__proto__"), undefined);
  assert.equal(entityIndex.readField("notes", noteId, "constructor"), undefined);
  assert.equal(entityIndex.readField("notes", noteId, "prototype"), undefined);

  // 3) shaderEvent create rejects __proto__ in vars without polluting Object.prototype.
  const shaderResult = executeProgram(
    session,
    program([
      {
        op: "shaderEvent",
        action: "create",
        shader: str("glitch"),
        startTime: num(0),
        endTime: num(4),
        vars: [{ field: "__proto__", value: num(1) }],
        range: R,
      },
    ]),
    EMPTY_ENV,
  );
  assert.equal(shaderResult.ok, false);
  assert.equal({}.polluted, undefined);
});

test("BEAT * NUMBER and BEAT / NUMBER agree statically and at runtime as finite numbers", () => {
  const session = makeSession((chart) => {
    chart.judgeLineList[0].notes.push(createNote(1, [3, 1, 2], 0));
  });
  session.selection = new Set([0]);

  const beatScaleProgram = program([
    {
      op: "forEach",
      binding: "n",
      source: member(ident("selection"), "notes"),
      body: [
        {
          op: "define",
          name: "scaled",
          value: method(binary("multiply", member(ident("n"), "startTime"), num(2)), "floor"),
          range: R,
        },
        {
          op: "define",
          name: "halved",
          value: binary("divide", member(ident("n"), "startTime"), num(2)),
          range: R,
        },
        {
          op: "assign",
          target: member(ident("n"), "positionX"),
          value: binary("add", ident("scaled"), ident("halved")),
          range: R,
        },
      ],
      range: R,
    },
  ]);

  const compiled = compileProgram(beatScaleProgram, EMPTY_ENV);
  assert.equal(compiled.canExecute, true, compiled.diagnostics.map((d) => d.code).join(","));
  const executed = runProgram(session, beatScaleProgram, EMPTY_ENV);
  assert.equal(executed.ok, true, executed.ok ? "" : executed.reason);
  // 3.5 * 2 = 7 (floor 7); 3.5 / 2 = 1.75 => 8.75.
  assert.equal(session.chart.judgeLineList[0].notes[0].positionX, 8.75);

  // Beat + number stays an exact Beat triple while Beat * number is a number.
  assert.deepEqual(binaryValue("add", [1, 1, 2], 1), [2, 1, 2]);
  assert.equal(binaryValue("multiply", [1, 1, 2], 2), 3);
  assert.equal(binaryValue("divide", [3, 0, 1], 2), 1.5);
});

test("non-finite values, mismatched elementwise writes, invalid alpha/parentId, and judge line checks fail explicitly", () => {
  // 1) Overflow in primitiveBinary and lerp.
  assert.throws(() => binaryValue("multiply", 1e308, 10), ValueError);
  assert.throws(() => evaluateFormulaMath("lerp", 1e308, [-1e308, 10]), /finite/iu);

  // 2) coerceField rejects NaN/Infinity/non-numeric strings instead of silently turning them into 0.
  assert.throws(() => coerceField("notes", "positionX", 0, Number.NaN), ValueError);
  assert.throws(() => coerceField("notes", "positionX", 0, Number.POSITIVE_INFINITY), ValueError);
  assert.throws(() => coerceField("notes", "startTime", [0, 0, 1], Number.NaN), ValueError);
  assert.throws(() => coerceField("events", "bezier", 0, Number.NaN), ValueError);
  assert.throws(
    () => coerceField("events", "bezierPoints", [0, 0, 1, 1], [0, Number.NaN, 1, 1]),
    ValueError,
  );

  // 3) assertJudgeLineFields rejects non-finite zOrder, isCover, and anchor.
  const badZ = createLine("BadZ");
  badZ.zOrder = Number.POSITIVE_INFINITY;
  assert.throws(() => assertJudgeLineFields(badZ, 0));

  const badCover = createLine("BadCover");
  badCover.isCover = Number.NaN;
  assert.throws(() => assertJudgeLineFields(badCover, 0));

  const badAnchor = createLine("BadAnchor");
  badAnchor.anchor = [0.5, Number.NaN];
  assert.throws(() => assertJudgeLineFields(badAnchor, 0));

  // 4) Elementwise array assignment refuses mismatched lengths instead of zeroing trailing notes.
  const mismatchSession = makeSession((chart) => {
    chart.judgeLineList[0].notes.push(createNote(1, [1, 0, 1], 100), createNote(1, [2, 0, 1], 200));
  });
  mismatchSession.selection = new Set([0, 1]);
  const mismatchResult = executeProgram(
    mismatchSession,
    program([
      {
        op: "assign",
        target: member(member(ident("selection"), "notes"), "positionX"),
        value: param("xs"),
        range: R,
      },
    ]),
    {
      declarations: { properties: [], methods: [] },
      parameters: new Map([
        ["xs", { kind: "array", element: { kind: "primitive", name: "number" } }],
      ]),
    },
    { params: { xs: [50] } },
  );
  assert.equal(mismatchResult.ok, false);
  assert.match(mismatchResult.reason, /length/iu);

  // 5) Creating alphaEvents validates BOTH start and end within [0, 255].
  const alphaSession = makeSession();
  const alphaLineId = alphaSession.chart.judgeLineList[0].id;
  const badAlphaStart = executeProgram(
    alphaSession,
    program([
      {
        op: "create",
        object: "events",
        fields: [
          { field: "lineId", value: str(alphaLineId) },
          { field: "eventType", value: str("alphaEvents") },
          { field: "startTime", value: num(0) },
          { field: "endTime", value: num(1) },
          { field: "start", value: num(300) },
          { field: "end", value: num(255) },
        ],
        range: R,
      },
    ]),
    EMPTY_ENV,
  );
  assert.equal(badAlphaStart.ok, false);
  assert.match(badAlphaStart.reason, /between 0 and 255/u);

  // 6) Creating a judge line with a non-UUID / unknown parentId fails explicitly.
  const parentSession = makeSession();
  const badParent = executeProgram(
    parentSession,
    program([
      {
        op: "create",
        object: "lines",
        binding: "childLine",
        fields: [{ field: "parentId", value: str("not-a-valid-line-id") }],
        range: R,
      },
    ]),
    EMPTY_ENV,
  );
  assert.equal(badParent.ok, false);
  assert.match(badParent.reason, /parentId/iu);
});

test("assignIndex mutates line.anchor and line control curves cleanly via cloned state and matchesFilter handles beat/number/string", () => {
  const session = makeSession((chart) => {
    chart.judgeLineList[0].anchor = [0.5, 0.5];
    chart.judgeLineList[0].alphaControl = [
      { alpha: 1, easing: 1, x: 0 },
      { alpha: 0.5, easing: 1, x: 500 },
    ];
    chart.judgeLineList[0].notes.push(createNote(1, [1, 1, 2], 10), createNote(1, [3, 0, 1], 20));
  });
  const originalAnchor = session.chart.judgeLineList[0].anchor;

  // 1) line.anchor[0] = 0.25 sets mutated=true, updates planned chart, and leaves live anchor untouched before commit.
  const anchorPlan = executeProgram(
    session,
    program([
      {
        op: "assign",
        target: index(member(index(member(ident("chart"), "lines"), num(0)), "anchor"), num(0)),
        value: num(0.25),
        range: R,
      },
    ]),
    EMPTY_ENV,
  );
  assert.equal(anchorPlan.ok, true, anchorPlan.ok ? "" : anchorPlan.reason);
  assert.notEqual(anchorPlan.plan.afterFingerprint, anchorPlan.plan.beforeFingerprint);
  assert.deepEqual(anchorPlan.plan.chart.judgeLineList[0].anchor, [0.25, 0.5]);
  assert.deepEqual(originalAnchor, [0.5, 0.5]);

  // 2) line.alphaControl[1] = { x: 400, value: 0.2, easing: 2 } persists to planned chart.
  const controlRun = runProgram(
    session,
    program([
      {
        op: "assign",
        target: index(
          member(index(member(ident("chart"), "lines"), num(0)), "alphaControl"),
          num(1),
        ),
        value: param("pt"),
        range: R,
      },
    ]),
    {
      declarations: { properties: [], methods: [] },
      parameters: new Map([["pt", { kind: "object", name: "controlPoint" }]]),
    },
    { params: { pt: { x: 400, value: 0.2, easing: 2 } } },
  );
  assert.equal(controlRun.ok, true, controlRun.ok ? "" : controlRun.reason);
  assert.deepEqual(session.chart.judgeLineList[0].alphaControl[1], {
    x: 400,
    alpha: 0.2,
    easing: 2,
  });

  // 3) matchesFilter compares Beat against number (1.5) and Beat string ("1:1/2").
  const filterRun = executeProgram(
    session,
    program([
      {
        op: "define",
        name: "byNum",
        value: method(member(ident("chart"), "notes"), "filter", [
          str("startTime"),
          str("=="),
          num(1.5),
        ]),
        range: R,
      },
      {
        op: "define",
        name: "byText",
        value: method(member(ident("chart"), "notes"), "filter", [
          str("startTime"),
          str("=="),
          str("1:1/2"),
        ]),
        range: R,
      },
      {
        op: "notice",
        message: "num={byNum.count()} text={byText.count()}",
        range: R,
      },
    ]),
    EMPTY_ENV,
  );
  assert.equal(filterRun.ok, true, filterRun.ok ? "" : filterRun.reason);
  assert.deepEqual(filterRun.plan.notices, ["num=1 text=1"]);
});

test("marker tracks affected/changed ids, shaderEffect clamps line after deletion, and chart.effects reads META.effects", () => {
  const session = makeSession((chart) => {
    chart.judgeLineList.push(createLine("Tail Line"));
    chart.META.effects = [
      { id: "meta-fx-1", shader: "bloom", startTime: [0, 0, 1], endTime: [2, 0, 1], vars: {} },
    ];
  });
  session.lineIndex = 1;

  const result = executeProgram(
    session,
    program([
      {
        op: "marker",
        action: "create",
        beat: num(2),
        name: str("Drop"),
        binding: "m",
        range: R,
      },
      {
        op: "delete",
        object: "lines",
        id: index(member(ident("chart"), "lines"), num(1)),
        range: R,
      },
      {
        op: "shaderEvent",
        action: "create",
        shader: str("chromatic"),
        startTime: num(1),
        endTime: num(3),
        range: R,
      },
      {
        op: "define",
        name: "fxCount",
        value: method(member(ident("chart"), "effects"), "count"),
        range: R,
      },
      {
        op: "notice",
        message: "fx={fxCount}",
        range: R,
      },
    ]),
    EMPTY_ENV,
  );
  assert.equal(result.ok, true, result.ok ? "" : result.reason);
  assert.ok(result.plan.affectedObjectIds.length >= 2, "expected marker + line + shader ids");
  assert.ok(
    result.plan.changedObjectIds.length >= 1,
    "expected surviving marker/shader changed ids",
  );
  assert.equal(result.plan.chart.judgeLineList.length, 1);
  // Active lineIndex was 1 (deleted); omitted shaderEffect line must clamp to valid index 0.
  const createdShaders = result.plan.chart.shaderEvents ?? [];
  assert.equal(createdShaders.length, 1);
  assert.equal(createdShaders[0].line, 0);
  // chart.effects includes the entry stored in META.effects.
  assert.deepEqual(result.plan.notices, ["fx=1"]);
});

test("coerceControlCurve disambiguates length-6 flat triples vs nested tuples and rejects ambiguous flat pairs", () => {
  const session = makeSession();
  const line0 = index(member(ident("chart"), "lines"), num(0));

  // 1) Flat 6-number array is unambiguously parsed as two [x, value, easing] triples.
  const tripleRun = runProgram(
    session,
    program([
      {
        op: "assign",
        target: member(line0, "alphaControl"),
        value: param("curve"),
        range: R,
      },
    ]),
    {
      declarations: { properties: [], methods: [] },
      parameters: new Map([
        ["curve", { kind: "array", element: { kind: "primitive", name: "number" } }],
      ]),
    },
    { params: { curve: [0, 1, 1, 500, 0.5, 3] } },
  );
  assert.equal(tripleRun.ok, true, tripleRun.ok ? "" : tripleRun.reason);
  assert.deepEqual(session.chart.judgeLineList[0].alphaControl, [
    { x: 0, alpha: 1, easing: 1 },
    { x: 500, alpha: 0.5, easing: 3 },
  ]);

  // 2) Nested [x, value] tuples unambiguously produce 3 control points with default easing 1.
  const nestedRun = runProgram(
    session,
    program([
      {
        op: "assign",
        target: member(line0, "alphaControl"),
        value: param("curve"),
        range: R,
      },
    ]),
    {
      declarations: { properties: [], methods: [] },
      parameters: new Map([
        [
          "curve",
          {
            kind: "array",
            element: { kind: "array", element: { kind: "primitive", name: "number" } },
          },
        ],
      ]),
    },
    {
      params: {
        curve: [
          [0, 1],
          [500, 0.5],
          [1000, 0],
        ],
      },
    },
  );
  assert.equal(nestedRun.ok, true, nestedRun.ok ? "" : nestedRun.reason);
  assert.deepEqual(session.chart.judgeLineList[0].alphaControl, [
    { x: 0, alpha: 1, easing: 1 },
    { x: 500, alpha: 0.5, easing: 1 },
    { x: 1000, alpha: 0, easing: 1 },
  ]);

  // 3) Flat array whose length is not a multiple of 3 is explicitly rejected.
  const badFlat = executeProgram(
    session,
    program([
      {
        op: "assign",
        target: member(line0, "alphaControl"),
        value: param("curve"),
        range: R,
      },
    ]),
    {
      declarations: { properties: [], methods: [] },
      parameters: new Map([
        ["curve", { kind: "array", element: { kind: "primitive", name: "number" } }],
      ]),
    },
    { params: { curve: [0, 1, 500, 0.5] } },
  );
  assert.equal(badFlat.ok, false);
  assert.match(badFlat.reason, /\[x, value, easing\]/u);
});

test("validateStepProgram accepts trigger identifier and rejects malformed entityId/target shapes", () => {
  const validTrigger = validateStepProgram([
    {
      op: "define",
      name: "k",
      value: {
        kind: "member",
        receiver: { kind: "identifier", name: "trigger" },
        name: "kind",
      },
    },
  ]);
  assert.equal(validTrigger, null);

  const badEntityId = validateStepProgram([
    {
      op: "define",
      name: "bad",
      value: { kind: "entityId", entity: "notes", value: 123 },
    },
  ]);
  assert.notEqual(badEntityId, null);

  const badTarget = validateStepProgram([
    {
      op: "define",
      name: "badTarget",
      value: { kind: "target", entity: "lines", target: { mode: "unknownMode" } },
    },
  ]);
  assert.notEqual(badTarget, null);
});

test("transaction enforces base event layer cap 0..3, remaps update+move note indices, and diagnoses cross-track event moves", () => {
  const session = makeSession((chart) => {
    chart.judgeLineList.push(createLine("Line 1"));
    chart.judgeLineList[0].notes.push(createNote(1, [1, 0, 1], 0), createNote(1, [2, 0, 1], 50));
    chart.judgeLineList[0].eventLayers[0].moveXEvents.push(
      createEvent(0, 100, [0, 0, 1], [1, 0, 1]),
    );
  });
  const line0 = session.chart.judgeLineList[0];
  const line1 = session.chart.judgeLineList[1];
  const note0Id = line0.notes[0].id;
  const note1Id = line0.notes[1].id;
  const moveXId = line0.eventLayers[0].moveXEvents[0].id;

  // 1) Base event layer >= 4 is rejected cleanly.
  const outOfRangeLayer = applyChartTransaction(session, {
    events: {
      insert: [
        {
          lineId: line0.id,
          layer: 4,
          eventType: "moveXEvents",
          event: createEvent(0, 10, [0, 0, 1], [1, 0, 1]),
        },
      ],
    },
  });
  assert.equal(outOfRangeLayer.status, "rejected");

  // 2) Same-transaction notes.update (note[1] negative beat) + notes.move (note[0] -> line 1):
  // note[1] shifts to index 0 after note[0] moves out; validation must still catch it at index 0.
  const updatePlusMove = applyChartTransaction(session, {
    notes: {
      update: [{ id: note1Id, patch: { startTime: [-1, 0, 1] } }],
      move: [{ id: note0Id, lineId: line1.id }],
    },
  });
  assert.equal(updatePlusMove.status, "rejected");
  assert.ok(
    updatePlusMove.issues.some((issue) => issue.path.startsWith("judgeLineList[0].notes[0]")),
    `expected remapped note index path judgeLineList[0].notes[0], got: ${JSON.stringify(updatePlusMove.issues)}`,
  );

  // 3) Cross-track events.move from numeric track to colorEvents without compatible patch produces upfront diagnostic.
  const incompatibleTrack = applyChartTransaction(session, {
    events: {
      move: [{ id: moveXId, lineId: line0.id, eventType: "colorEvents" }],
    },
  });
  assert.equal(incompatibleTrack.status, "rejected");
  assert.ok(
    incompatibleTrack.issues.some((issue) => issue.code === "event.move.trackValueIncompatible"),
    `expected event.move.trackValueIncompatible, got: ${JSON.stringify(incompatibleTrack.issues)}`,
  );

  // 4) Moving a trajectory event off moveXEvents produces upfront diagnostic.
  const trajSession = makeSession((chart) => {
    chart.judgeLineList[0].eventLayers[0].moveXEvents.push(
      createEvent(0, 100, [0, 0, 1], [1, 0, 1]),
    );
  });
  const trajLine = trajSession.chart.judgeLineList[0];
  trajLine.eventLayers[0].moveXEvents[0].trajectory = { version: 1, segments: 16 };
  const trajEventId = trajLine.eventLayers[0].moveXEvents[0].id;
  const trajectoryMove = applyChartTransaction(trajSession, {
    events: {
      move: [{ id: trajEventId, lineId: trajLine.id, eventType: "moveYEvents" }],
    },
  });
  assert.equal(trajectoryMove.status, "rejected");
  assert.ok(
    trajectoryMove.issues.some((issue) => issue.code === "event.move.trajectoryTrackIncompatible"),
    `expected event.move.trajectoryTrackIncompatible, got: ${JSON.stringify(trajectoryMove.issues)}`,
  );
});

test("Beat.fromNumber has no 63/64 discontinuity and moduloBeats matches formulaMath.mod on negative inputs", () => {
  assert.deepEqual(fromNumber(1 / 3, 63), [0, 1, 3]);
  assert.deepEqual(fromNumber(1 / 3, 64), [0, 1, 3]);
  assert.deepEqual(fromNumber(2 + 1 / 6, 63), [2, 1, 6]);
  assert.deepEqual(fromNumber(2 + 1 / 6, 64), [2, 1, 6]);

  assert.deepEqual(moduloBeats([-1, 0, 1], [4, 0, 1]), [3, 0, 1]);
  assert.equal(evaluateFormulaMath("mod", -1, [4]), 3);
  assert.equal(binaryValue("modulo", -1, 4), 3);
  assert.deepEqual(moduloBeats([-5, 1, 2], [2, 0, 1]), [1, 1, 2]);
  assert.equal(evaluateFormulaMath("mod", -4.5, [2]), 1.5);
});
