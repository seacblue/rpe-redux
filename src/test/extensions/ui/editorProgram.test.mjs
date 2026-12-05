/** Verifies the editor projection uses the canonical compiler for loop bindings. */
import assert from "node:assert/strict";
import test from "node:test";
import { compileEditorSteps } from "../../../core/extensions/editorProgram.ts";

test("chart.notes binds note and accepts note.positionX", () => {
  const note = {
    kind: "member",
    receiver: { kind: "identifier", name: "note" },
    name: "positionX",
  };
  const steps = [
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
      binding: "note",
      steps: [{ op: "assign", target: note, value: 0 }],
    },
  ];
  const result = compileEditorSteps(steps);
  assert.equal(result.canExecute, true, JSON.stringify(result.diagnostics));
  assert.equal(result.statements.size, 2);
  assert.equal(result.statements.get(steps[0]).state, "valid");
});

test("chart.lines does not expose notes as a line field", () => {
  const value = {
    kind: "member",
    receiver: {
      kind: "member",
      receiver: { kind: "chart" },
      name: "lines",
    },
    name: "notes",
  };
  const result = compileEditorSteps([{ op: "define", name: "value", value }]);
  assert.equal(result.canExecute, false);
  assert.ok(result.diagnostics.some((item) => item.code === "property.unknown"));
});

test("a binding outside its loop remains a compiler error", () => {
  const steps = [
    {
      op: "assign",
      target: {
        kind: "member",
        receiver: { kind: "identifier", name: "note" },
        name: "positionX",
      },
      value: 0,
    },
  ];
  const result = compileEditorSteps(steps);
  assert.equal(result.canExecute, false);
  assert.ok(result.diagnostics.some((item) => item.code === "name.unknown"));
});
