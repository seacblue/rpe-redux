/**
 * Verifies Extension-owned expression contributions stay namespaced.
 *
 * An Extension contributes declarations, not semantics: the compiler decides
 * whether a program may name a declared field or method, and it decides that only
 * from the snapshot it was handed. These tests exercise that seam directly, which
 * is where "the Extension's name is visible" is actually decided.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createNote } from "../../../core/global/chart/chart.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { expressionRegistry } from "../../../core/extensions/expressionRegistry.ts";
import { compileProgram } from "../../../core/extensions/compiler/compile.ts";
import { STRING } from "../../../core/extensions/compiler/types.ts";
import {
  inferStepValueType,
  isArrayStepValueType,
  validateStepProgram,
} from "../../../core/extensions/steps.ts";
import { planSteps } from "./scriptRun.mjs";

const assign = (
  object,
  field,
  value,
  receiver = contextProperty("selection", object),
  extension,
) => ({
  op: "assign",
  target: { kind: "member", receiver, name: field, ...(extension ? { extension } : {}) },
  value,
});

const contextProperty = (context, object) => ({
  kind: "member",
  receiver: { kind: context },
  name: object,
});

/** A compile environment with no declarations, or exactly the ones given. */
const environmentWith = (properties = []) => ({
  declarations: { properties, methods: [] },
  parameters: new Map(),
});

test("array-valued Extension properties and methods participate in type inference", () => {
  const dispose = expressionRegistry.register("test.extension", {
    fields: [
      {
        id: "array-field",
        name: "arrayField",
        object: "notes",
        valueType: "array",
        collectionObject: "notes",
      },
    ],
    methods: [
      {
        id: "find-items",
        name: "findItems",
        receiver: "collection",
        valueType: "array",
        collectionObject: "notes",
        evaluate: () => [],
      },
    ],
  });
  try {
    const receiver = contextProperty("selection", "notes");
    const property = {
      kind: "member",
      receiver,
      name: "arrayField",
      extension: { owner: "test.extension", id: "array-field" },
    };
    const method = {
      kind: "method",
      method: "findItems",
      receiver,
      extension: { owner: "test.extension", id: "find-items" },
    };

    assert.equal(isArrayStepValueType(inferStepValueType(property)), true);
    assert.equal(isArrayStepValueType(inferStepValueType(method)), true);
    assert.equal(
      validateStepProgram([{ op: "forEach", source: property, binding: "note", steps: [] }]),
      null,
    );
    assert.equal(
      validateStepProgram([{ op: "forEach", source: method, binding: "note", steps: [] }]),
      null,
    );
    assert.match(
      validateStepProgram([
        {
          op: "forEach",
          source: {
            kind: "member",
            receiver: contextProperty("chart", "lines"),
            name: "arrayField",
            extension: property.extension,
          },
          binding: "note",
          steps: [],
        },
      ]),
      /expects a notes receiver/,
    );
  } finally {
    dispose();
  }
});

test("a registered field is unknown until its declaration reaches the compiler", () => {
  const dispose = expressionRegistry.register("test.extension", {
    fields: [
      {
        id: "hand",
        name: "hand",
        object: "notes",
        valueType: "enum",
        writable: true,
        enumOptions: [
          { value: "left", label: "Left" },
          { value: "right", label: "Right" },
        ],
      },
    ],
  });
  try {
    const note = createNote(1, 0, 1);
    note.hand = "left";
    const chart = createChart();
    chart.judgeLineList[0].notes = [note];
    const step = assign("notes", "hand", "right", undefined, {
      owner: "test.extension",
      id: "hand",
    });
    assert.equal(validateStepProgram([step]), null);

    // Without a declaration the compiler has no such property on a note.
    const undeclared = planSteps(new EditorSession(chart), [step]);
    assert.equal(undeclared.ok, false);
    assert.match(undeclared.reason, /property\.unknown/);

    // A declaration of the same name, readable and writable as a string, is enough.
    const declared = compileProgram(
      {
        name: "hand.script",
        source: "",
        statements: [
          {
            op: "assign",
            target: {
              kind: "member",
              receiver: {
                kind: "member",
                receiver: { kind: "identifier", name: "selection" },
                name: "notes",
              },
              name: "hand",
              range: { start: 0, end: 0 },
            },
            value: {
              kind: "literal",
              literalKind: "string",
              value: "right",
              range: { start: 0, end: 0 },
            },
            range: { start: 0, end: 0 },
          },
        ],
      },
      environmentWith([
        {
          ref: { owner: "test.extension", id: "hand" },
          object: "notes",
          name: "hand",
          readType: STRING,
          writeType: STRING,
        },
      ]),
    );
    assert.equal(declared.canExecute, true);
  } finally {
    dispose();
  }
});

test("unloading an owner invalidates persisted dynamic expression references", () => {
  const dispose = expressionRegistry.register("test.extension", {
    inlineVariables: [
      {
        id: "current-value",
        name: "currentValue",
        valueType: "number",
        evaluate: () => 4,
      },
    ],
  });
  const reference = { owner: "test.extension", id: "current-value" };
  assert.ok(expressionRegistry.inlineVariable(reference));
  dispose();
  assert.equal(
    validateStepProgram([
      assign("notes", "positionX", {
        kind: "inlineVariable",
        name: "currentValue",
        extension: reference,
      }),
    ]),
    "Unknown Extension inline variable at 0.value",
  );
});

test("an inline variable is refused by the compiler, which runs no evaluator", () => {
  // The compiled program has no node that calls back into an Extension, so a
  // dynamic value cannot reach a run. The refusal is the honest answer: the
  // editor can still show the reference and the diagnostic names it.
  const dispose = expressionRegistry.register("test.extension", {
    inlineVariables: [
      {
        id: "async-value",
        name: "asyncValue",
        valueType: "number",
        evaluate: async () => 7,
      },
    ],
  });
  try {
    const chart = createChart();
    chart.judgeLineList[0].notes = [createNote(1, 0, 1)];
    const session = new EditorSession(chart);
    session.selection = new Set([0]);
    const reference = { owner: "test.extension", id: "async-value" };
    const planned = planSteps(session, [
      assign("notes", "positionX", {
        kind: "inlineVariable",
        name: "asyncValue",
        extension: reference,
      }),
    ]);
    assert.equal(planned.ok, false);
    assert.match(planned.reason, /name\.unknown/);
    assert.equal(session.history.undoStack.length, 0);
  } finally {
    dispose();
  }
});
