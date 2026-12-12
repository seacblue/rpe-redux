/** Verifies the draft-only expression editor model used by the focused inspector. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_EXPRESSION,
  childExpressionPath,
  childExpressionPathAt,
  describeExpressionNode,
  expressionEditorModeForPath,
  formatExpressionFormula,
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
  recomposeExpression,
  updateExpressionValueAtPath,
} from "../../../frontend/screens/editor/inspector/scripts/scriptExpressionEditorModel.ts";
import {
  normalizeScriptFormulaText,
  parseEditableScriptFormula,
  parseScriptFormulaWithError,
} from "../../../frontend/screens/editor/inspector/scripts/scriptFormula.ts";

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

test("dragging a subtree swaps operands non-destructively without creating dead empty slots", () => {
  const value = { kind: "binary", operator: "add", left: 1, right: 2 };
  const next = moveExpressionValue(value, ["left"], ["right"]);

  assert.equal(next.left, 2);
  assert.equal(next.right, 1);
  assert.equal(hasEmptyExpression(next), false);
  assert.equal(value.left, 1);
  assert.equal(value.right, 2);
});

test("recomposeExpression swaps valid slots and rejects root, memberName, and descendant drops", () => {
  const value = { kind: "binary", operator: "add", left: 1, right: 2 };
  const preview = previewExpressionMove(value, ["left"], ["right"]);
  assert.equal(preview.status, "ready");
  assert.equal(preview.target, 2);

  const swapped = recomposeExpression(value, ["left"], ["right"], "swap");
  assert.equal(swapped.ok, true);
  assert.deepEqual(swapped.value, {
    kind: "binary",
    operator: "add",
    left: 2,
    right: 1,
  });

  const memberValue = {
    kind: "member",
    receiver: { kind: "identifier", name: "note" },
    name: "positionX",
  };
  assert.equal(recomposeExpression(memberValue, ["receiver"], ["memberName"]).ok, false);
  assert.equal(recomposeExpression(value, ["left"], []).ok, false);
});

test("scriptFormula protects quoted strings, parses Beat tuples, addBeat, and PR-4 math functions", () => {
  assert.equal(normalizeScriptFormulaText('"你 的 名字"'), '"你 的 名字"');
  assert.equal(normalizeScriptFormulaText('"Bob\'s song × 2 field"'), '"Bob\'s song × 2 field"');

  const quoted = parseScriptFormulaWithError('"你 的 名字"');
  assert.equal(quoted.ok, true);
  assert.equal(quoted.value, "你 的 名字");

  const beatParsed = parseScriptFormulaWithError("[1, 1, 4]", { expectedType: "beat" });
  assert.equal(beatParsed.ok, true);
  assert.deepEqual(beatParsed.value, [1, 1, 4]);

  const beatSum = parseScriptFormulaWithError("note.startTime + [0, 1, 4]");
  assert.equal(beatSum.ok, true);
  assert.deepEqual(beatSum.value.right, [0, 1, 4]);

  const addBeatParsed = parseScriptFormulaWithError("addBeat(note.startTime, [0, 1, 4])");
  assert.equal(addBeatParsed.ok, true);
  assert.equal(addBeatParsed.value.kind, "beatOffset");
  assert.equal(addBeatParsed.value.numerator, 1);
  assert.equal(addBeatParsed.value.denominator, 4);

  const mathParsed = parseScriptFormulaWithError("sin(i * 0.5) * 300");
  assert.equal(mathParsed.ok, true);
  assert.equal(mathParsed.value.kind, "binary");
  assert.equal(mathParsed.value.left.kind, "method");
  assert.equal(mathParsed.value.left.method, "sin");

  const powerParsed = parseScriptFormulaWithError("t ** 2");
  assert.equal(powerParsed.ok, true);
  assert.equal(powerParsed.value.kind, "method");
  assert.equal(powerParsed.value.method, "pow");

  const methodFieldText = formatExpressionFormula({
    kind: "method",
    receiver: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
    method: "min",
    field: "positionX",
  });
  assert.equal(methodFieldText, 'selection.notes.min("positionX")');

  const invalid = parseScriptFormulaWithError("sin(");
  assert.equal(invalid.ok, false);
  assert.ok(invalid.error.length > 0);
});

test("describeExpressionNode projects four-layer AST metadata and navigable parts", () => {
  const expr = {
    kind: "binary",
    operator: "add",
    left: { kind: "member", receiver: { kind: "identifier", name: "note" }, name: "positionX" },
    right: 100,
  };
  const descriptor = describeExpressionNode(expr, [], {
    bindings: [{ name: "note", object: "notes" }],
    variables: [],
    variableTypes: new Map(),
  });
  assert.equal(descriptor.role, "composite");
  assert.deepEqual(
    descriptor.parts.map((part) => part.key),
    ["left", "right"],
  );
  assert.equal(descriptor.parts[0].childPath.join("."), "left");
  assert.equal(descriptor.parts[1].childPath.join("."), "right");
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

test("semantic target expressions round-trip losslessly across all target modes", () => {
  const targets = [
    { kind: "target", entity: "line", target: { mode: "lineByIndex", index: 2 } },
    { kind: "target", entity: "line", target: { mode: "lineByName", name: "Main" } },
    { kind: "target", entity: "note", target: { mode: "selection", entity: "note", index: 1 } },
    { kind: "target", entity: "line", target: { mode: "binding", name: "carrier" } },
    { kind: "target", entity: "event", target: { mode: "param", name: "targetEvent" } },
  ];
  for (const node of targets) {
    const formula = formatExpressionFormula(node);
    const parsedFormula = parseScriptFormulaWithError(formula);
    assert.equal(parsedFormula.ok, true, `expected formula "${formula}" to parse`);
    assert.deepEqual(parsedFormula.value, node);

    const text = formatExpressionText(node, expressionTextLabels);
    const parsedText = parseEditableScriptFormula(
      text,
      expressionTextLabels.memberJoin,
      expressionTextLabels.propertySuffix,
    );
    assert.deepEqual(parsedText, node);
  }
});

test("Beat promotion covers equality and slotExpected='beat' does not pollute nested array arguments", () => {
  const eqParsed = parseScriptFormulaWithError("note.startTime == [1, 0, 4]");
  assert.equal(eqParsed.ok, true);
  assert.equal(eqParsed.value.operator, "equal");
  assert.deepEqual(eqParsed.value.right, [1, 0, 4]);

  const neqParsed = parseScriptFormulaWithError("note.startTime !== [2, 1, 4]");
  assert.equal(neqParsed.ok, true);
  assert.equal(neqParsed.value.operator, "notEqual");
  assert.deepEqual(neqParsed.value.right, [2, 1, 4]);

  const conditionalWithArray = parseScriptFormulaWithError(
    "sum([1, 2, 3]) > 0 ? [1, 0, 4] : [2, 0, 4]",
    { expectedType: "beat" },
  );
  assert.equal(conditionalWithArray.ok, true);
  assert.deepEqual(conditionalWithArray.value.condition.left.receiver, {
    kind: "numberList",
    items: [1, 2, 3],
  });
  assert.deepEqual(conditionalWithArray.value.whenTrue, [1, 0, 4]);
  assert.deepEqual(conditionalWithArray.value.whenFalse, [2, 0, 4]);

  const conditionalWithTwoItems = parseScriptFormulaWithError(
    "sum([1, 2]) > 0 ? [1, 0, 4] : [2, 0, 4]",
    { expectedType: "beat" },
  );
  assert.equal(conditionalWithTwoItems.ok, true);
  assert.deepEqual(conditionalWithTwoItems.value.condition.left.receiver, {
    kind: "numberList",
    items: [1, 2],
  });
});

test("random() supports 0-3 arguments and formats without receiver-wrap distortion", () => {
  const zeroArg = parseScriptFormulaWithError("random()");
  assert.equal(zeroArg.ok, true);
  assert.deepEqual(zeroArg.value, { kind: "method", receiver: 0, method: "random", args: [] });
  assert.equal(formatExpressionFormula(zeroArg.value), "random()");

  const seeded = parseScriptFormulaWithError("random(0, 0, 1)");
  assert.equal(seeded.ok, true);
  assert.deepEqual(seeded.value, { kind: "method", receiver: 0, method: "random", args: [0, 1] });
  assert.equal(formatExpressionFormula(seeded.value), "random(0, 0, 1)");
  assert.equal(formatExpressionText(seeded.value, expressionTextLabels), "random(0, 0, 1)");
  assert.equal(
    formatExpressionFormula({
      kind: "binary",
      operator: "add",
      left: 1,
      right: seeded.value,
    }),
    "(1 + random(0, 0, 1))",
  );

  const chartRandom = {
    kind: "method",
    receiver: { kind: "chart" },
    method: "random",
    args: ["seed", 0, 1],
  };
  assert.equal(formatExpressionFormula(chartRandom), 'chart.random("seed", 0, 1)');
});

test("normalizeScriptFormulaText preserves 'field' identifiers and enforces boundaries; heterogeneous arrays are rejected", () => {
  assert.equal(normalizeScriptFormulaText("1 + field", "'s ", " field"), "1 + field");
  assert.equal(
    normalizeScriptFormulaText("note.field + field", "'s ", " field"),
    "note.field + field",
  );
  assert.equal(
    normalizeScriptFormulaText("chart's notes field + field", "'s ", " field"),
    "chart.notes + field",
  );
  assert.equal(
    normalizeScriptFormulaText("chart 的 notes 字段 的 count 字段", " 的 ", " 字段"),
    "chart.notes.count",
  );
  assert.equal(normalizeScriptFormulaText("offset + proof", "of", ""), "offset + proof");

  const hetero = parseScriptFormulaWithError('["a", 1]');
  assert.equal(hetero.ok, false);
  assert.match(hetero.error, /numeric/iu);

  const mixedExpr = parseScriptFormulaWithError("[note, 2]");
  assert.equal(mixedExpr.ok, false);
});

test("ExpressionEditor undo/redo calls parent onChange cleanly outside React state updaters under StrictMode", async () => {
  const React = (await import("react")).default;
  const { setLanguage } = await import("../../../i18n/index.ts");
  const { createInteractiveDom, installTsxLoader } = await import("./tsxDomTestHarness.mjs");
  setLanguage("en");
  installTsxLoader();
  const dom = await createInteractiveDom({ reducedMotion: true });
  const { ExpressionEditor } =
    await import("../../../frontend/screens/editor/inspector/scripts/ExpressionEditor.tsx");

  const originalConsoleError = console.error;
  const consoleErrors = [];
  console.error = (...args) => {
    consoleErrors.push(args.map(String).join(" "));
  };

  try {
    const changes = [];
    function Harness() {
      const [val, setVal] = React.useState(1);
      return React.createElement(ExpressionEditor, {
        value: val,
        variable: "note",
        readOnly: false,
        defaultMode: "expression",
        onChange: (next) => {
          changes.push(next);
          setVal(next);
        },
      });
    }

    await dom.render(React.createElement(React.StrictMode, null, React.createElement(Harness)));
    const formulaInput = dom.container.querySelector(".redux-script-expression-formula-input");
    assert.ok(formulaInput, "expected formula input in expression mode");
    await dom.setInputValue(formulaInput, "2");
    assert.deepEqual(changes, [2]);

    const toolbarButtons = [
      ...dom.container.querySelectorAll(".redux-script-expression-toolbar button"),
    ];
    const undoButton = toolbarButtons.find((btn) =>
      /undo/iu.test(btn.getAttribute("aria-label") ?? ""),
    );
    assert.ok(undoButton, "expected expression undo button");
    await dom.act(async () => {
      undoButton.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
    });
    assert.deepEqual(
      changes,
      [2, 1],
      "undo must invoke parent onChange exactly once even in StrictMode",
    );

    const redoButton = toolbarButtons.find((btn) =>
      /redo/iu.test(btn.getAttribute("aria-label") ?? ""),
    );
    assert.ok(redoButton, "expected expression redo button");
    await dom.act(async () => {
      redoButton.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
    });
    assert.deepEqual(
      changes,
      [2, 1, 2],
      "redo must invoke parent onChange exactly once even in StrictMode",
    );

    const crossComponentWarnings = consoleErrors.filter((line) =>
      /Cannot update a component.*while rendering/iu.test(line),
    );
    assert.deepEqual(crossComponentWarnings, []);
  } finally {
    console.error = originalConsoleError;
    await dom.cleanup();
  }
});
