/** Verifies the draft-only expression editor model used by the focused inspector. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_EXPRESSION,
  expressionEditorModeForPath,
  firstEditableExpressionPath,
  expressionValueAtPath,
  expressionValueKind,
  hasEmptyExpression,
  isBeatValue,
  updateExpressionValueAtPath,
} from "../../../frontend/screens/editor/inspector/scripts/scriptExpressionEditorModel.ts";

test("expression traversal uses the assignable insertion vocabulary", () => {
  assert.equal(expressionEditorModeForPath(["source"]), "value");
  assert.equal(expressionEditorModeForPath(["target"]), "target");
  assert.equal(expressionEditorModeForPath(["target", "receiver"]), "value");
  assert.equal(expressionEditorModeForPath(["value"]), "value");
});

test("new expression editors focus the first editable child", () => {
  assert.deepEqual(
    firstEditableExpressionPath({
      kind: "binary",
      operator: "add",
      left: 1,
      right: 2,
    }),
    ["left"],
  );
  assert.deepEqual(
    firstEditableExpressionPath({
      kind: "method",
      method: "concat",
      receiver: "note: ",
      args: [1],
    }),
    ["receiver"],
  );
  assert.deepEqual(
    firstEditableExpressionPath({
      kind: "member",
      receiver: { kind: "selection" },
      name: "notes",
    }),
    ["receiver"],
  );
});

test("expression paths read and update nested operands without mutation", () => {
  const value = {
    kind: "binary",
    operator: "add",
    left: 1,
    right: { kind: "unary", operator: "negate", value: 2 },
  };
  assert.equal(expressionValueAtPath(value, ["right", "operand"]), 2);

  const next = updateExpressionValueAtPath(value, ["right", "operand"], () => 3);
  assert.equal(next.right.value, 3);
  assert.equal(value.right.value, 2);
});

test("deleting an expression creates a draft empty slot", () => {
  const value = { kind: "binary", operator: "add", left: 1, right: 2 };
  const next = updateExpressionValueAtPath(value, ["right"], () => EMPTY_EXPRESSION);

  assert.equal(next.right.kind, "empty");
  assert.equal(hasEmptyExpression(next), true);
  assert.equal(hasEmptyExpression(value), false);
});

test("empty slots can be replaced without wrapping the old expression", () => {
  const next = updateExpressionValueAtPath(EMPTY_EXPRESSION, [], () => 4);

  assert.equal(next, 4);
  assert.equal(hasEmptyExpression(next), false);
});

test("beat values are a first-class value in arithmetic expressions", () => {
  const beat = [4, 3, 2];
  const value = {
    kind: "binary",
    operator: "add",
    left: beat,
    right: 1,
  };

  assert.equal(isBeatValue(beat), true);
  assert.equal(expressionValueKind(beat), "literal-beat");
  assert.deepEqual(expressionValueAtPath(value, ["left"]), beat);

  const next = updateExpressionValueAtPath(value, ["right"], () => 2);
  assert.equal(next.right, 2);
  assert.equal(value.right, 1);
});

test("legacy arrays remain readable but are not classified as Beat values", () => {
  assert.equal(expressionValueKind([1, 2]), "array");
  assert.equal(isBeatValue([1, 2]), false);
});

test("assignable receiver and index paths are editable without mutation", () => {
  const value = {
    kind: "index",
    receiver: {
      kind: "member",
      receiver: { kind: "variable", name: "items" },
      name: "values",
    },
    index: 0,
  };
  assert.deepEqual(expressionValueAtPath(value, ["receiver", "receiver"]), {
    kind: "variable",
    name: "items",
  });
  const next = updateExpressionValueAtPath(value, ["index"], () => 2);
  assert.equal(next.index, 2);
  assert.equal(value.index, 0);
});

test("method receivers and arguments remain independently selectable", () => {
  const value = {
    kind: "method",
    method: "concat",
    receiver: "note: ",
    args: [1],
  };
  assert.equal(expressionValueAtPath(value, ["receiver"]), "note: ");
  assert.equal(expressionValueAtPath(value, ["argument0"]), 1);

  const next = updateExpressionValueAtPath(value, ["argument0"], () => 2);
  assert.equal(next.args[0], 2);
  assert.equal(value.args[0], 1);
});
