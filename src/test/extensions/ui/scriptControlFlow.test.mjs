/** Verifies bounded if/repeat steps execute and project as editable blocks. */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart, createNote } from "../../../core/global/chart/chart.ts";
import { projectScript } from "../../../core/extensions/scriptProjection.ts";
import { analyzeStepScopes, validateStepProgram } from "../../../core/extensions/steps.ts";
import { planSteps } from "./scriptRun.mjs";

const assign = (object, field, value, receiver = contextProperty("selection", object)) => ({
  op: "assign",
  target: { kind: "member", receiver, name: field },
  value,
});

const contextProperty = (context, object) => ({
  kind: "member",
  receiver: { kind: context },
  name: object,
});

test("if steps execute the selected branch against detached chart state", () => {
  const session = new EditorSession(createChart());
  const planned = planSteps(session, [
    {
      op: "if",
      condition: { source: "chart", kind: "notes", test: "isEmpty" },
      then: [{ op: "notice", message: "no notes" }],
      else: [{ op: "notice", message: "unexpected" }],
    },
  ]);

  assert.equal(planned.ok, true);
  assert.deepEqual(planned.plan.notices, ["no notes"]);
});

test("scripts with source text are represented as one built-in code block", () => {
  const projection = projectScript({
    owner: "test.extension",
    scriptId: "source-script",
    source: "api.transaction.apply({ metadata: { name: 'demo' } });",
  });

  assert.equal(projection.status, "builtin-code");
  assert.equal(projection.blocks.length, 1);
  assert.equal(projection.blocks[0]?.kind, "builtin-code");
  assert.equal(projection.blocks[0]?.operation, "builtin-code");
  assert.equal(
    projection.blocks[0]?.value,
    "api.transaction.apply({ metadata: { name: 'demo' } });",
  );
});

test("scripts without an explicit Steps program are still represented as one built-in code block", () => {
  const projection = projectScript({
    owner: "builtin.official",
    scriptId: "opaque-script",
  });

  assert.equal(projection.status, "builtin-code");
  assert.deepEqual(projection.blocks, [
    {
      id: "builtin:source",
      kind: "builtin-code",
      operation: "builtin-code",
      confidence: "exact",
    },
  ]);
  assert.deepEqual(projection.warnings, []);
});

test("repeat steps execute their body with a hard bounded count", () => {
  const session = new EditorSession(createChart());
  const planned = planSteps(session, [
    {
      op: "repeat",
      count: 3,
      steps: [{ op: "notice", message: "tick" }],
    },
  ]);

  assert.equal(planned.ok, true);
  assert.deepEqual(planned.plan.notices, ["tick", "tick", "tick"]);
  assert.equal(
    planSteps(session, [{ op: "repeat", count: 65, steps: [{ op: "notice", message: "tick" }] }])
      .ok,
    false,
  );
});

test("selection iterators edit selected fields through the transaction boundary", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 0, 40)];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const planned = planSteps(session, [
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
        assign("notes", "above", 0, { kind: "binding", name: "note", object: "notes" }),
      ],
    },
  ]);

  assert.equal(planned.ok, true);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[0].positionX, -40);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[0].above, 0);
  assert.equal(
    validateStepProgram([assign("notes", "id", 1)]),
    "Invalid assignment member at 0.target",
  );
});

test("for-each steps expose selection arrays and bind an iterator to each stable object", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 0, 40), createNote(1, 0, 20)];
  const session = new EditorSession(chart);
  session.selection = new Set([0, 1]);
  const planned = planSteps(session, [
    {
      op: "forEach",
      source: contextProperty("selection", "notes"),
      binding: "selectedNote",
      steps: [
        {
          ...assign(
            "notes",
            "positionX",
            {
              kind: "binary",
              operator: "add",
              left: {
                kind: "field",
                field: "positionX",
                reference: { kind: "binding", name: "selectedNote", object: "notes" },
              },
              right: 10,
            },
            { kind: "binding", name: "selectedNote", object: "notes" },
          ),
        },
      ],
    },
  ]);

  assert.equal(planned.ok, true);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[0].positionX, 50);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[1].positionX, 30);
});

test("selection count conditions can guard a branch", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 0, 40)];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const planned = planSteps(session, [
    {
      op: "if",
      condition: {
        source: "selection",
        kind: "notes",
        test: "count",
        operator: "greater",
        value: 0,
      },
      then: [{ op: "notice", message: "has notes" }],
      else: [{ op: "notice", message: "empty" }],
    },
  ]);
  assert.equal(planned.ok, true);
  assert.deepEqual(planned.plan.notices, ["has notes"]);
});

test("for-each exposes selected judge lines by stable id", () => {
  const chart = createChart();
  chart.judgeLineList[0].Name = "Before";
  chart.judgeLineList[0].bpmFactor = 3;
  chart.judgeLineList[0].notes = [createNote(1, 0, 0)];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const planned = planSteps(session, [
    {
      op: "forEach",
      source: contextProperty("selection", "lines"),
      binding: "selectedLine",
      steps: [
        assign("notes", "positionX", {
          kind: "member",
          receiver: { kind: "binding", name: "selectedLine" },
          name: "bpmFactor",
        }),
      ],
    },
  ]);

  assert.equal(planned.ok, true);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[0].positionX, 3);
});

test("for-each bindings can be referenced by nested expression ASTs", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 0, 40), createNote(1, 0, 20)];
  const session = new EditorSession(chart);
  session.selection = new Set([0, 1]);
  const planned = planSteps(session, [
    {
      op: "forEach",
      source: contextProperty("selection", "notes"),
      binding: "selectedNote",
      steps: [
        {
          ...assign(
            "notes",
            "positionX",
            {
              kind: "binary",
              operator: "multiply",
              left: {
                kind: "field",
                field: "positionX",
                reference: { kind: "binding", name: "selectedNote", object: "notes" },
              },
              right: 2,
            },
            { kind: "binding", name: "selectedNote", object: "notes" },
          ),
        },
      ],
    },
  ]);

  assert.equal(planned.ok, true);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[0].positionX, 80);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[1].positionX, 40);
  assert.equal(
    validateStepProgram([
      {
        op: "forEach",
        source: contextProperty("selection", "notes"),
        binding: "selected-note",
        steps: [{ op: "notice", message: "invalid" }],
      },
    ]),
    "Invalid for-each source at index 0",
  );
});

test("named variables, numeric for loops, and bounded while loops execute as Steps", () => {
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(1, 0, 0)];
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const planned = planSteps(session, [
    { op: "define", name: "counter", value: 0 },
    {
      op: "for",
      variable: "index",
      from: 0,
      to: 2,
      step: 1,
      steps: [assign("notes", "positionX", { kind: "variable", name: "index" })],
    },
    {
      op: "while",
      condition: {
        kind: "binary",
        operator: "less",
        left: { kind: "variable", name: "counter" },
        right: 3,
      },
      steps: [
        { op: "notice", message: "tick" },
        {
          op: "set",
          name: "counter",
          value: {
            kind: "binary",
            operator: "add",
            left: { kind: "variable", name: "counter" },
            right: 1,
          },
        },
      ],
    },
  ]);

  assert.equal(planned.ok, true);
  assert.equal(planned.plan.chart.judgeLineList[0].notes[0].positionX, 2);
  assert.deepEqual(planned.plan.notices, ["tick", "tick", "tick"]);
  assert.equal(
    planSteps(session, [{ op: "while", condition: true, maxIterations: 65, steps: [] }]).ok,
    false,
  );
});

test("control-flow blocks project with nested children and alternate branches", () => {
  const projection = projectScript({
    owner: "test",
    scriptId: "control-flow",
    steps: [
      {
        op: "if",
        condition: { source: "selection", kind: "notes", test: "hasAny" },
        then: [{ op: "repeat", count: 2, steps: [{ op: "notice", message: "tick" }] }],
        else: [{ op: "notice", message: "empty" }],
      },
    ],
  });

  assert.equal(projection.status, "exact");
  assert.equal(projection.blocks[0]?.operation, "if");
  assert.equal(projection.blocks[0]?.children?.[0]?.operation, "repeat");
  assert.equal(projection.blocks[0]?.alternate?.[0]?.operation, "notice");
  assert.equal(projection.blocks[0]?.implementation, undefined);

  const loopProjection = projectScript({
    owner: "test",
    scriptId: "loops",
    steps: [
      { op: "for", variable: "index", from: 0, to: 2, steps: [{ op: "notice", message: "x" }] },
      { op: "while", condition: false, steps: [{ op: "notice", message: "y" }] },
    ],
  });
  assert.equal(loopProjection.blocks[0]?.operation, "for");
  assert.equal(loopProjection.blocks[0]?.children?.[0]?.operation, "notice");
  assert.equal(loopProjection.blocks[1]?.operation, "while");
});

test("invalid control-flow shapes are rejected before registration", () => {
  assert.match(
    validateStepProgram([
      {
        op: "if",
        condition: { source: "selection", kind: "notes", test: "hasAny" },
        then: [{ op: "repeat", count: 1, steps: "not-an-array" }],
      },
    ]),
    /Invalid repeat block/,
  );
  assert.match(
    validateStepProgram([{ op: "set", name: "missing", value: 1 }]),
    /Unknown step variable/,
  );
  assert.match(
    validateStepProgram([
      { op: "define", name: "value", value: 1 },
      { op: "define", name: "value", value: 2 },
    ]),
    /Invalid variable name/,
  );
  assert.match(
    validateStepProgram([
      {
        op: "for",
        variable: "index",
        from: 0,
        to: 1,
        steps: [{ op: "notice", message: "inside" }],
      },
      { op: "set", name: "index", value: 0 },
    ]),
    /Unknown step variable/,
  );
});

test("scope analysis follows lexical bindings and declarations", () => {
  const innerBinding = assign(
    "notes",
    "positionX",
    {
      kind: "field",
      field: "positionX",
      reference: { kind: "binding", name: "selectedNote", object: "notes" },
    },
    { kind: "binding", name: "selectedNote", object: "notes" },
  );
  const outsideBinding = { ...innerBinding };
  const loop = {
    op: "forEach",
    source: contextProperty("selection", "notes"),
    binding: "selectedNote",
    steps: [innerBinding],
  };
  const loopVariable = {
    op: "for",
    variable: "index",
    from: 0,
    to: 1,
    steps: [
      {
        op: "set",
        name: "index",
        value: { kind: "variable", name: "index" },
      },
    ],
  };
  const branch = {
    op: "if",
    condition: { source: "chart", kind: "notes", test: "hasAny" },
    then: [{ op: "define", name: "branchOnly", value: 1 }],
  };
  const afterBranch = { op: "set", name: "branchOnly", value: 0 };
  const scopes = analyzeStepScopes([loop, outsideBinding, loopVariable, branch, afterBranch]);

  assert.deepEqual(scopes.get(innerBinding)?.bindings, [{ name: "selectedNote", object: "notes" }]);
  assert.deepEqual(scopes.get(innerBinding)?.issues, []);

  const chartMethodInner = assign(
    "notes",
    "positionX",
    {
      kind: "field",
      field: "positionX",
      reference: { kind: "binding", name: "note", object: "notes" },
    },
    { kind: "binding", name: "note", object: "notes" },
  );
  const chartMethodLoop = {
    op: "forEach",
    source: { kind: "method", receiver: { kind: "chart" }, method: "notes" },
    binding: "note",
    steps: [chartMethodInner],
  };
  const chartMethodScopes = analyzeStepScopes([chartMethodLoop]);
  assert.deepEqual(chartMethodScopes.get(chartMethodInner)?.bindings, [
    { name: "note", object: "notes" },
  ]);
  assert.deepEqual(chartMethodScopes.get(chartMethodInner)?.issues, []);

  const fieldShapedContextInner = assign(
    "notes",
    "positionX",
    0,
    { kind: "binding", name: "note", object: "notes" },
  );
  const fieldShapedContextLoop = {
    op: "forEach",
    source: {
      kind: "field",
      field: "notes",
      reference: { kind: "object", object: "chart", id: "" },
    },
    binding: "note",
    steps: [fieldShapedContextInner],
  };
  const fieldShapedContextScopes = analyzeStepScopes([fieldShapedContextLoop]);
  assert.deepEqual(fieldShapedContextScopes.get(fieldShapedContextInner)?.bindings, [
    { name: "note", object: "notes" },
  ]);
  assert.deepEqual(fieldShapedContextScopes.get(fieldShapedContextInner)?.issues, []);
  assert.equal(scopes.get(outsideBinding)?.issues[0]?.name, "selectedNote");
  assert.deepEqual(scopes.get(loopVariable.steps[0])?.variables, ["index"]);
  assert.deepEqual(scopes.get(loopVariable.steps[0])?.issues, []);
  assert.equal(scopes.get(afterBranch)?.issues[0]?.name, "branchOnly");
});

test("scope analysis keeps a loop binding valid when the editor draft omits object metadata", () => {
  const loop = {
    op: "forEach",
    source: contextProperty("chart", "notes"),
    binding: "note",
    steps: [
      {
        op: "assign",
        target: {
          kind: "member",
          receiver: { kind: "binding", name: "note" },
          name: "positionX",
        },
        value: 0,
      },
    ],
  };
  const body = analyzeStepScopes([loop]).get(loop.steps[0]);
  assert.ok(body);
  assert.equal(body.issues.length, 0);
  assert.equal(
    analyzeStepScopes([loop.steps[0]]).get(loop.steps[0]).issues.length,
    1,
  );
});

test("scope analysis keeps a same-name loop binding valid when object metadata is stale", () => {
  const inside = assign(
    "notes",
    "positionX",
    {
      kind: "field",
      field: "positionX",
      reference: { kind: "binding", name: "note", object: "notes" },
    },
    { kind: "binding", name: "note", object: "notes" },
  );
  const loop = {
    op: "forEach",
    source: { kind: "method", receiver: { kind: "chart" }, method: "notes" },
    binding: "note",
    steps: [inside],
  };
  const scopes = analyzeStepScopes([loop]);
  assert.deepEqual(scopes.get(inside)?.bindings, [{ name: "note", object: "notes" }]);
  assert.deepEqual(scopes.get(inside)?.issues, []);

  const stale = {
    ...inside,
    target: { ...inside.target, receiver: { kind: "binding", name: "note", object: "events" } },
  };
  const staleLoop = { ...loop, steps: [stale] };
  assert.deepEqual(analyzeStepScopes([staleLoop]).get(stale)?.issues, []);
});

test("scope analysis does not invent an implicit current-object binding", () => {
  const literalAssignment = assign("notes", "positionX", 0);
  const implicitBindingAssignment = assign("notes", "positionX", {
    kind: "field",
    field: "positionX",
    reference: { kind: "binding", name: "note", object: "notes" },
  });

  const scopes = analyzeStepScopes([literalAssignment, implicitBindingAssignment]);

  assert.deepEqual(scopes.get(literalAssignment)?.issues, []);
  assert.deepEqual(scopes.get(implicitBindingAssignment)?.issues, [
    {
      step: implicitBindingAssignment,
      kind: "binding",
      name: "note",
      object: "notes",
      location: "expression",
    },
  ]);
});

test("assignment targets remain explicit when a node leaves a for-each scope", () => {
  const inside = {
    op: "assign",
    target: {
      kind: "member",
      receiver: { kind: "binding", name: "note", object: "notes" },
      name: "positionX",
    },
    value: 0,
  };
  const loop = {
    op: "forEach",
    source: contextProperty("selection", "notes"),
    binding: "note",
    steps: [inside],
  };
  const outside = { ...inside };
  const scopes = analyzeStepScopes([loop, outside]);

  assert.deepEqual(scopes.get(inside)?.issues, []);
  assert.deepEqual(scopes.get(outside)?.issues, [
    {
      step: outside,
      kind: "binding",
      name: "note",
      object: "notes",
      location: "target",
    },
  ]);
  assert.match(validateStepProgram([outside]), /Unknown assignment binding/);
});

test("explicit assignment targets execute only through their matching binding", () => {
  const session = new EditorSession(createChart());
  session.selection = new Set();
  const outside = {
    op: "assign",
    target: {
      kind: "member",
      receiver: { kind: "binding", name: "note", object: "notes" },
      name: "positionX",
    },
    value: 1,
  };
  const result = planSteps(session, [outside]);
  assert.equal(result.ok, false);
  assert.match(result.reason, /name\.unknown/);
});
