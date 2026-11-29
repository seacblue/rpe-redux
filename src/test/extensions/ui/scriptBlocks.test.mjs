/** Verifies the product-native expression and block language. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createNote } from "../../../core/global/chart/chart.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { expressionToSource } from "../../../core/extensions/scriptBlocks.ts";
import { coerceField } from "../../../core/extensions/compiler/values.ts";
import { planSteps } from "./scriptRun.mjs";
import {
  analyzeStepScopes,
  inferStepValueType,
  getStepExpressionCapabilities,
  isArrayStepValueType,
  stepPrimitiveType,
  stepValueTypeMatches,
  validateAssignableExpression,
  validateStepProgram,
} from "../../../core/extensions/steps.ts";

const assign = (object, field, value, receiver = contextProperty("selection", object)) => ({
  op: "assign",
  target: { kind: "member", receiver, name: field },
  value,
});

const contextProperty = (context, object, filters = {}) => ({
  kind: "member",
  receiver: { kind: context, ...filters },
  name: object,
});

test("array types flow through variables and member inference", () => {
  const selection = { kind: "selection" };
  assert.deepEqual(inferStepValueType(selection), { kind: "object", name: "selection" });
  assert.deepEqual(inferStepValueType({ kind: "chart" }), {
    kind: "object",
    name: "chart",
  });
  assert.deepEqual(inferStepValueType(contextProperty("selection", "notes")), {
    kind: "array",
    element: "notes",
  });
  assert.deepEqual(inferStepValueType(contextProperty("chart", "notes")), {
    kind: "array",
    element: "notes",
  });
  const variableTypes = new Map([["myNotes", { kind: "array", element: "notes" }]]);
  const source = { kind: "variable", name: "myNotes" };

  assert.deepEqual(inferStepValueType(source, variableTypes), {
    kind: "array",
    element: "notes",
  });
  assert.deepEqual(
    inferStepValueType({ kind: "member", receiver: source, name: "positionX" }, variableTypes),
    { kind: "primitive", name: "number" },
  );
  assert.equal(isArrayStepValueType(inferStepValueType(source, variableTypes)), true);
});

test("a user-defined array variable can drive for-each", () => {
  const steps = [
    {
      op: "define",
      name: "myNotes",
      value: contextProperty("selection", "notes"),
    },
    {
      op: "forEach",
      source: { kind: "variable", name: "myNotes" },
      binding: "note",
      steps: [],
    },
  ];

  assert.equal(validateStepProgram(steps), null);
  const scope = analyzeStepScopes(steps).get(steps[1]);
  assert.deepEqual(scope?.variableTypes.get("myNotes"), {
    kind: "array",
    element: "notes",
  });
});

test("a variable initialized from a property keeps the selected array at runtime", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 0, 40)];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const planned = planSteps(session, [
    { op: "define", name: "selectedNotes", value: contextProperty("selection", "notes") },
    {
      op: "forEach",
      source: { kind: "variable", name: "selectedNotes" },
      binding: "note",
      steps: [assign("notes", "positionX", 41, { kind: "binding", name: "note", object: "notes" })],
    },
  ]);

  assert.equal(planned.ok, true);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[0].positionX, 41);
});

test("expression expectations reject known non-arrays but keep unknown values open", () => {
  assert.deepEqual(inferStepValueType([1, 2]), { kind: "array" });
  assert.equal(
    stepValueTypeMatches(inferStepValueType({ kind: "selection" }), { kind: "array" }),
    false,
  );
  assert.equal(
    stepValueTypeMatches(inferStepValueType({ kind: "chart" }), { kind: "array" }),
    false,
  );
  assert.equal(stepValueTypeMatches(stepPrimitiveType("number"), { kind: "array" }), false);
  assert.equal(stepValueTypeMatches({ kind: "array", element: "notes" }, { kind: "array" }), true);
  assert.equal(stepValueTypeMatches(stepPrimitiveType("number"), { kind: "array" }), false);
  assert.equal(stepValueTypeMatches({ kind: "unknown" }, { kind: "array" }), true);
  assert.match(
    validateStepProgram([
      { op: "define", name: "count", value: 1 },
      { op: "forEach", source: { kind: "variable", name: "count" }, binding: "note", steps: [] },
    ]),
    /(?:must produce an array|needs an array receiver)/,
  );
  assert.match(
    validateStepProgram([
      {
        op: "forEach",
        source: { kind: "method", method: "count", receiver: 1 },
        binding: "note",
        steps: [],
      },
    ]),
    /(?:must produce an array|needs an array receiver)/,
  );
});

test("assignment values use the inferred target field expectation", () => {
  const numericField = {
    ...assign("notes", "positionX", "12.5"),
  };
  const collectionValue = {
    ...assign("notes", "positionX", contextProperty("selection", "notes")),
  };

  assert.equal(validateStepProgram([numericField]), null);
  assert.match(validateStepProgram([collectionValue]), /must produce a number/);
});

test("official actions are represented by a selection iterator and editable field expressions", () => {
  const step = {
    op: "forEach",
    source: contextProperty("selection", "notes"),
    binding: "note",
    steps: [
      {
        ...assign(
          "notes",
          "positionX",
          {
            kind: "unary",
            operator: "negate",
            value: {
              kind: "field",
              field: "positionX",
              reference: { kind: "binding", name: "note", object: "notes" },
            },
          },
          { kind: "binding", name: "note", object: "notes" },
        ),
      },
    ],
  };
  assert.equal(step?.op, "forEach");
  assert.equal(expressionToSource(step?.steps[0]?.value, "note"), "(-note.positionX)");
  assert.equal(step?.steps[0]?.target.kind, "member");
  assert.deepEqual(step?.steps[0]?.target, {
    kind: "member",
    receiver: {
      kind: "binding",
      name: "note",
      object: "notes",
    },
    name: "positionX",
  });

  assert.equal(
    validateStepProgram([
      {
        ...assign("notes", "positionX", { kind: "field", field: "positionX" }),
      },
    ]),
    "Field expressions need an explicit binding or object at 0.value",
  );
});

test("selection properties project to public selection arrays", () => {
  assert.equal(expressionToSource(contextProperty("selection", "notes")), "selection.notes");
  assert.equal(expressionToSource(contextProperty("selection", "events")), "selection.events");
  assert.equal(expressionToSource(contextProperty("selection", "lines")), "selection.lines");
});

test("arithmetic, logic, collection methods and unary operators are evaluated by the host", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 0, 40), createNote(1, 0, 20)];
  const session = new EditorSession(chart);
  session.selection = new Set([0, 1]);
  const planned = planSteps(session, [
    {
      ...assign("notes", "positionX", {
        kind: "binary",
        operator: "subtract",
        left: {
          kind: "method",
          method: "sum",
          receiver: contextProperty("selection", "notes"),
          field: "positionX",
        },
        right: { kind: "binary", operator: "multiply", left: 2, right: 5 },
      }),
    },
    {
      op: "forEach",
      source: contextProperty("selection", "notes"),
      binding: "note",
      steps: [
        {
          ...assign(
            "notes",
            "positionX",
            {
              kind: "unary",
              operator: "negate",
              value: {
                kind: "field",
                field: "positionX",
                reference: { kind: "binding", name: "note", object: "notes" },
              },
            },
            { kind: "binding", name: "note", object: "notes" },
          ),
        },
        assign(
          "notes",
          "above",
          {
            kind: "conditional",
            condition: { kind: "unary", operator: "not", value: false },
            whenTrue: 1,
            whenFalse: 0,
          },
          { kind: "binding", name: "note", object: "notes" },
        ),
      ],
    },
  ]);

  assert.equal(planned.ok, true);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[0].positionX, -50);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[1].positionX, -50);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[0].above, 1);
});

test("expression capabilities separate readable values from writable locations", () => {
  assert.deepEqual(getStepExpressionCapabilities("text"), {
    readable: true,
    writable: false,
    callable: false,
  });
  assert.deepEqual(getStepExpressionCapabilities(contextProperty("selection", "notes")), {
    readable: true,
    writable: false,
    callable: false,
  });
  assert.deepEqual(
    getStepExpressionCapabilities({
      kind: "member",
      receiver: contextProperty("selection", "notes"),
      name: "positionX",
    }),
    { readable: true, writable: true, callable: false },
  );
  assert.deepEqual(
    getStepExpressionCapabilities({ kind: "method", method: "count", receiver: [] }),
    { readable: true, writable: false, callable: false },
  );
});

test("assignment targets accept writable projections, not arbitrary values", () => {
  const selectionNotes = contextProperty("selection", "notes");
  const notePosition = { kind: "member", receiver: selectionNotes, name: "positionX" };
  const variables = new Set(["myNotes"]);
  const variableTypes = new Map([["myNotes", { kind: "array", element: "notes" }]]);

  assert.match(validateAssignableExpression(selectionNotes, "target"), /not writable/);
  assert.equal(validateAssignableExpression(notePosition, "target"), null);
  assert.equal(
    validateAssignableExpression(
      { kind: "member", receiver: { kind: "variable", name: "myNotes" }, name: "positionX" },
      "target",
      variables,
      new Map(),
      variableTypes,
    ),
    null,
  );
  assert.match(
    validateAssignableExpression({ kind: "variable", name: "myNotes" }, "target"),
    /Invalid assignment target/,
  );
  assert.match(
    validateAssignableExpression(
      { kind: "method", method: "count", receiver: selectionNotes },
      "target",
    ),
    /Invalid assignment target/,
  );
});

test("string methods infer and evaluate through the same expression receiver model", () => {
  const concat = {
    kind: "method",
    method: "concat",
    receiver: "note: ",
    args: ["3"],
  };
  const upper = {
    kind: "method",
    method: "toUpperCase",
    receiver: "abc",
  };
  assert.deepEqual(inferStepValueType(concat), { kind: "primitive", name: "string" });
  assert.deepEqual(inferStepValueType(upper), { kind: "primitive", name: "string" });
  assert.equal(validateStepProgram([{ op: "define", name: "label", value: concat }]), null);
  const session = new EditorSession(createChart());
  const planned = planSteps(session, [{ op: "define", name: "label", value: concat }]);
  assert.equal(planned.ok, true);
});

test("removed selection expression shapes are rejected by the script validator", () => {
  for (const value of [
    { kind: "selection", object: "notes" },
    { kind: "selectionCount", object: "notes" },
    { kind: "aggregate", source: "selection", field: "positionX", operation: "sum" },
  ]) {
    assert.equal(
      validateStepProgram([assign("notes", "positionX", value)]),
      "Unsupported assignment expression at 0.value",
    );
  }
});

test("Beat arithmetic overloads numeric operands as exact Beats", () => {
  const chart = createChart();
  const note = createNote(1, 0, 40);
  note.startTime = [1, 0, 1];
  chart.judgeLineList[0].notes = [note];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const planned = planSteps(session, [
    {
      op: "forEach",
      source: contextProperty("selection", "notes"),
      binding: "note",
      steps: [
        {
          ...assign("notes", "endTime", {
            kind: "binary",
            operator: "multiply",
            left: {
              kind: "binary",
              operator: "add",
              left: {
                kind: "field",
                field: "startTime",
                reference: { kind: "binding", name: "note", object: "notes" },
              },
              right: 1,
            },
            right: 2,
          }),
        },
      ],
    },
  ]);

  assert.equal(planned.ok, true);
  assert.deepEqual(planned.plan.chart.judgeLineList[0].notes[0].endTime, [4, 0, 1]);
});

test("field expressions require a binding; a stable object id has no program shape", () => {
  const chart = createChart();
  const first = createNote(1, 0, 40);
  const second = createNote(1, 0, 20);
  chart.judgeLineList[0].notes = [first, second];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const stableReference = {
    kind: "field",
    field: "positionX",
    reference: { kind: "object", object: "notes", id: second.id },
  };
  const planned = planSteps(session, [assign("notes", "positionX", stableReference)]);

  assert.equal(planned.ok, false);
  assert.match(planned.reason, /stable object reference has no program shape/);
  assert.equal(expressionToSource(stableReference, "note"), `note[${second.id}].positionX`);
  assert.equal(
    planSteps(session, [assign("notes", "positionX", { kind: "field", field: "positionX" })]).ok,
    false,
  );
});

test("selection size methods project to a public length", () => {
  assert.equal(
    expressionToSource({
      kind: "method",
      method: "count",
      receiver: contextProperty("selection", "notes"),
    }),
    "selection.notes.count()",
  );
});

test("a filtered chart collection has no program shape", () => {
  const chart = createChart();
  const first = createNote(1, 0, 40);
  chart.judgeLineList[0].notes = [first];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const value = {
    kind: "method",
    method: "count",
    receiver: contextProperty("chart", "notes", { judgeLine: 0, type: 1 }),
  };
  const planned = planSteps(session, [assign("notes", "positionX", value)]);

  assert.equal(planned.ok, false);
  assert.match(planned.reason, /has no chart filters/);
  assert.equal(expressionToSource(value), "chart(judgeLine: 0, type: 1).notes.count()");
});

test("chart collections can drive a for-each binding without a separate type selector", () => {
  const chart = createChart();
  const note = createNote(1, 0, 40);
  chart.judgeLineList[0].notes = [note];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const planned = planSteps(session, [
    {
      op: "forEach",
      source: contextProperty("chart", "notes"),
      binding: "note",
      steps: [
        assign(
          "notes",
          "positionX",
          {
            kind: "binary",
            operator: "add",
            left: {
              kind: "field",
              field: "positionX",
              reference: { kind: "binding", name: "note", object: "notes" },
            },
            right: 1,
          },
          { kind: "binding", name: "note", object: "notes" },
        ),
      ],
    },
  ]);

  assert.equal(planned.ok, true);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[0].positionX, 41);
});

test("field expressions can project a named selection binding", () => {
  assert.equal(
    expressionToSource({
      kind: "field",
      field: "positionX",
      reference: { kind: "binding", name: "selectedNote", object: "notes" },
    }),
    "selectedNote.positionX",
  );
});

test("field references read judge-line fields, and metadata is an ordinary record", () => {
  const chart = createChart();
  const note = createNote(1, 0, 40);
  chart.judgeLineList[0].notes = [note];
  chart.judgeLineList[0].bpmfactor = 2;
  chart.META.offset = 7;
  const lineId = chart.judgeLineList[0].id;
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const lineExpression = {
    kind: "binary",
    operator: "add",
    left: {
      kind: "field",
      field: "bpmfactor",
      reference: { kind: "object", object: "lines", id: lineId },
    },
    right: { kind: "binary", operator: "multiply", left: 2, right: 3 },
  };
  const planned = planSteps(session, [assign("notes", "positionX", lineExpression)]);

  // A stable object id names a chart object the language cannot express, so the
  // projection refuses it instead of reading whichever object happens to be selected.
  assert.equal(planned.ok, false);
  assert.match(planned.reason, /stable object reference has no program shape/);
  assert.equal(expressionToSource(lineExpression, "note"), `(line[${lineId}].bpmfactor + (2 * 3))`);

  // Metadata is a record the language reads like any other member, so the same
  // write lands instead of being refused.
  const metadataExpression = {
    kind: "field",
    field: "offset",
    reference: { kind: "metadata" },
  };
  const metadataPlan = planSteps(session, [assign("notes", "positionX", metadataExpression)]);
  assert.equal(metadataPlan.ok, true, metadataPlan.reason);
  assert.equal(expressionToSource(metadataExpression), "metadata.offset");
});

test("missing stable field references fail planning without a transaction", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 0, 40)];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const planned = planSteps(session, [
    assign("notes", "positionX", {
      kind: "field",
      field: "positionX",
      reference: {
        kind: "object",
        object: "notes",
        id: "00000000-0000-4000-8000-000000000000",
      },
    }),
  ]);

  assert.equal(planned.ok, false);
  assert.match(planned.reason, /stable object reference has no program shape/);
  assert.equal(session.history.undoStack.length, 0);
});

test("a text literal is not coerced into a number field", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 0, 40)];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const planned = planSteps(session, [assign("notes", "positionX", "12")]);

  assert.equal(planned.ok, false);
  assert.match(planned.reason, /type\.mismatch/);
});

test("hex note colors are converted to chart RGBA channels", () => {
  assert.deepEqual(coerceField("notes", "color", [0, 0, 0, 255], "#12aB34"), [18, 171, 52, 255]);
  assert.deepEqual(coerceField("notes", "color", [0, 0, 0, 255], "#12aB3480"), [18, 171, 52, 128]);
});

test("invalid expression operators are rejected before planning", () => {
  assert.match(
    validateStepProgram([
      assign("notes", "positionX", { kind: "binary", operator: "wat", left: 1, right: 2 }),
    ]),
    /Invalid binary operator/,
  );
  for (const operator of ["string", "escape"]) {
    assert.match(
      validateStepProgram([assign("notes", "positionX", { kind: "unary", operator, value: 1 })]),
      /Invalid unary operator/,
    );
  }
  assert.match(
    validateStepProgram([assign("notes", "positionX", { kind: "negate", value: 1 })]),
    /Unsupported assignment expression/,
  );
});
