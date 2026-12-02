/** Verifies the draft-only expression editor model used by the focused inspector. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_EXPRESSION,
  childExpressionPath,
  childExpressionPathAt,
  expressionEditorModeForPath,
  formatExpressionText,
  firstEditableExpressionPath,
  firstSelectableExpressionPath,
  hasParentExpression,
  isDirectlySelectableExpression,
  parentExpressionPath,
  expressionValueAtPath,
  expressionValueKind,
  hasEmptyExpression,
  isBeatValue,
  moveExpressionValue,
  previewExpressionMove,
  updateExpressionValueAtPath,
} from "../../../frontend/screens/editor/inspector/scripts/scriptExpressionEditorModel.ts";
import { parseEditableScriptFormula } from "../../../frontend/screens/editor/inspector/scripts/scriptFormula.ts";

const expressionTextLabels = {
  variable: "note",
  memberJoin: " 的 ",
  propertySuffix: " 字段",
  methodCount: "计数",
  methodAggregate: "聚合",
};

test("expression traversal uses the assignable insertion vocabulary", () => {
  assert.equal(expressionEditorModeForPath(["source"]), "value");
  assert.equal(expressionEditorModeForPath(["target"]), "target");
  assert.equal(expressionEditorModeForPath(["target", "receiver"]), "value");
  assert.equal(expressionEditorModeForPath(["value"]), "value");
});

test("explicit child navigation follows the AST child path", () => {
  assert.deepEqual(
    childExpressionPath({
      kind: "binary",
      operator: "add",
      left: 1,
      right: 2,
    }),
    ["left"],
  );
  assert.deepEqual(childExpressionPath(42), []);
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

test("direct selection starts on the member receiver leaf", () => {
  assert.deepEqual(
    firstSelectableExpressionPath({
      kind: "member",
      receiver: { kind: "chart" },
      name: "notes",
    }),
    ["receiver"],
  );
  assert.deepEqual(
    firstSelectableExpressionPath({
      kind: "index",
      receiver: { kind: "chart" },
      index: { kind: "variable", name: "index" },
    }),
    ["index"],
  );
});

test("member expressions use human-readable text instead of source syntax", () => {
  const value = { kind: "member", receiver: { kind: "chart" }, name: "notes" };

  assert.equal(formatExpressionText(value, expressionTextLabels), "chart 的 notes 字段");
  assert.deepEqual(parseEditableScriptFormula("chart 的 notes 字段", " 的 ", " 字段"), value);
});

test("editable formulas accept the readable arithmetic symbols", () => {
  assert.deepEqual(parseEditableScriptFormula("(chart 的 notes 字段 × 2)", " 的 ", " 字段"), {
    kind: "binary",
    operator: "multiply",
    left: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
    right: 2,
  });
});

test("member receiver and property leaves share the complete member parent", () => {
  const member = {
    kind: "member",
    receiver: { kind: "chart" },
    name: "notes",
  };
  assert.deepEqual(parentExpressionPath(member, ["receiver"]), []);
  assert.deepEqual(parentExpressionPath(member, ["memberName"]), []);
  assert.equal(expressionValueAtPath(member, ["memberName"]), member);
  assert.deepEqual(childExpressionPathAt(member, []), ["receiver"]);
  assert.deepEqual(childExpressionPathAt(member, ["receiver"]), []);
  assert.deepEqual(childExpressionPathAt(member, ["memberName"]), ["receiver"]);
});

test("AST parent navigation stops at the root node", () => {
  const member = {
    kind: "member",
    receiver: { kind: "chart" },
    name: "notes",
  };
  assert.equal(parentExpressionPath(member, []), null);
  assert.equal(hasParentExpression(member, []), false);
  assert.deepEqual(parentExpressionPath({ kind: "variable", name: "index" }, []), null);
  assert.deepEqual(
    parentExpressionPath(
      { kind: "index", receiver: { kind: "chart" }, index: { kind: "variable", name: "index" } },
      ["index"],
    ),
    [],
  );
});

test("member receivers expose leaf constants without making composite parents clickable", () => {
  assert.equal(isDirectlySelectableExpression({ kind: "chart" }), true);
  assert.equal(
    isDirectlySelectableExpression({
      kind: "member",
      receiver: { kind: "chart" },
      name: "notes",
    }),
    false,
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

test("dragging a subtree moves it into another editable slot", () => {
  const value = { kind: "binary", operator: "add", left: 1, right: 2 };
  const next = moveExpressionValue(value, ["left"], ["right"]);

  assert.equal(next.left.kind, "empty");
  assert.equal(next.right, 1);
  assert.equal(value.left, 1);
  assert.equal(value.right, 2);
});

test("human drag simulation replaces an occupied target", () => {
  const value = { kind: "binary", operator: "add", left: 1, right: 2 };
  const preview = previewExpressionMove(value, ["left"], ["right"]);
  assert.equal(preview.status, "ready");
  assert.equal(preview.target, 2);
  assert.deepEqual(moveExpressionValue(value, ["left"], ["right"]), {
    kind: "binary",
    operator: "add",
    left: { kind: "empty" },
    right: 1,
  });
});

test("human drag simulation rejects empty, same, and descendant drops", () => {
  const value = {
    kind: "unary",
    operator: "negate",
    value: { kind: "binary", operator: "add", left: 1, right: 2 },
  };
  assert.equal(previewExpressionMove(value, ["value"], ["value", "left"]).status, "descendant");
  assert.equal(previewExpressionMove(value, ["value", "left"], ["value", "left"]).status, "same");
  assert.equal(
    previewExpressionMove(value, ["value", "missing"], ["value", "right"]).status,
    "empty-source",
  );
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
