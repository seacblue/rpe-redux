/** Context-aware completion covers methods, fields, variables, constants, and details. */
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { setLanguage } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "./tsxDomTestHarness.mjs";

installTsxLoader();

const { scriptFormulaCompletionAt } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptFormulaCompletion.ts");
const { ScriptEquationEditorPopup } =
  await import("../../../frontend/screens/editor/inspector/scripts/ScriptEquationEditorModal.tsx");

const context = {
  variableTypes: new Map([
    ["total", { kind: "primitive", name: "number" }],
    ["label", { kind: "primitive", name: "string" }],
    ["updatedNotes", { kind: "primitive", name: "string" }],
  ]),
  variables: ["total", "label", "updatedNotes"],
  parameterNames: ["limit", "speed"],
  bindings: [
    { name: "event", object: "events" },
    { name: "note", object: "notes" },
  ],
};

const namesOf = (completion) => completion?.candidates.map((candidate) => candidate.name);

test("dot completion offers methods plus typed fields for the receiver", () => {
  const array = scriptFormulaCompletionAt("selection.events.", 17, context);
  assert.ok(array);
  for (const name of ["count", "sum", "filter", "map", "isNumber"]) {
    assert.ok(
      array.candidates.some((candidate) => candidate.name === name),
      name,
    );
  }
  assert.ok(array.candidates.every((candidate) => candidate.kind === "method"));
  const count = array.candidates.find((candidate) => candidate.name === "count");
  assert.equal(count?.callable, true);
  assert.match(count?.detailKey ?? "", /help\.count$/u);
  assert.equal(count?.signature, "count(): number");

  const selection = scriptFormulaCompletionAt("selection.", 10, context);
  const selectionFields = selection?.candidates.filter((candidate) => candidate.kind === "field");
  assert.deepEqual(
    selectionFields?.map((candidate) => candidate.name),
    ["lines", "notes", "events"],
  );
  assert.match(selectionFields?.[1]?.signature ?? "", /^notes: array</u);
  assert.match(selectionFields?.[0]?.detailKey ?? "", /completion\.fieldDescription$/u);

  const note = scriptFormulaCompletionAt("note.", 5, context);
  assert.ok(
    note?.candidates.some(
      (candidate) => candidate.name === "positionX" && candidate.kind === "field",
    ),
  );
  const event = scriptFormulaCompletionAt("event.", 6, context);
  assert.ok(
    event?.candidates.some((candidate) => candidate.name === "start" && candidate.kind === "field"),
  );
  assert.ok(
    event?.candidates.some(
      (candidate) => candidate.name === "eventType" && candidate.kind === "field",
    ),
  );

  const parameters = scriptFormulaCompletionAt("params.", 7, context);
  assert.deepEqual(namesOf(parameters), ["limit", "speed"]);
  assert.ok(parameters?.candidates.every((candidate) => candidate.kind === "parameter"));

  assert.deepEqual(namesOf(scriptFormulaCompletionAt("selection.events.cou", 20, context)), [
    "count",
  ]);
  const dynamic = scriptFormulaCompletionAt("event.start.", 12, context);
  assert.ok(dynamic?.candidates.some((candidate) => candidate.name === "abs"));
  assert.ok(
    dynamic?.candidates.some((candidate) => candidate.name === "toUpperCase"),
    "a dynamic track offers numeric and string methods",
  );
  const binary = scriptFormulaCompletionAt("1 + selection.events.", 21, context);
  assert.ok(namesOf(binary)?.includes("count"));
  assert.equal(namesOf(binary)?.includes("sin"), false);
});

test("bare words autocomplete from three characters and include variables and constants", () => {
  assert.equal(scriptFormulaCompletionAt("se", 2, context), null);

  const variable = scriptFormulaCompletionAt("upd", 3, context);
  const updated = variable?.candidates.find((candidate) => candidate.name === "updatedNotes");
  assert.equal(updated?.kind, "variable");
  assert.equal(updated?.callable, false);
  assert.match(updated?.detailKey ?? "", /help\.variable$/u);
  assert.equal(updated?.signature, "string");

  const typed = scriptFormulaCompletionAt("total", 5, context);
  assert.ok(
    typed?.candidates.some(
      (candidate) => candidate.name === "total" && candidate.kind === "variable",
    ),
  );

  const constant = scriptFormulaCompletionAt("sel", 3, context);
  assert.ok(
    constant?.candidates.some(
      (candidate) => candidate.name === "selection" && candidate.kind === "constant",
    ),
  );
  assert.ok(
    constant?.candidates.some(
      (candidate) =>
        candidate.kind === "constant" && candidate.detailKey.endsWith("help.selection"),
    ),
  );

  assert.ok(namesOf(scriptFormulaCompletionAt("lim", 3, context))?.includes("params.limit"));
  assert.ok(namesOf(scriptFormulaCompletionAt("par", 3, context))?.includes("params.limit"));
  assert.ok(namesOf(scriptFormulaCompletionAt("eve", 3, context))?.includes("event"));
  assert.ok(
    scriptFormulaCompletionAt("sin", 3, context)?.candidates.some(
      (candidate) =>
        candidate.kind === "function" && candidate.name === "sin" && candidate.callable,
    ),
  );
  assert.ok(namesOf(scriptFormulaCompletionAt("1 + sel", 7, context))?.includes("selection"));
});

async function settle(dom) {
  await dom.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function placeCaret(dom, field) {
  await dom.act(async () => {
    field.selectionStart = field.selectionEnd = field.value.length;
    field.dispatchEvent(new dom.TestEvent("keyup", { bubbles: true, cancelable: true }));
  });
  await settle(dom);
}

test("completion surface shows kinds, icons and the active candidate detail", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    function Harness() {
      const [value, setValue] = React.useState("selection.events");
      return React.createElement(ScriptEquationEditorPopup, {
        value,
        variables: ["updatedNotes"],
        bindings: [],
        parameterNames: ["limit"],
        readOnly: false,
        onChange: setValue,
        onClose() {},
        style: {},
        onHeaderPointerDown() {},
        onHeaderPointerMove() {},
        onHeaderPointerUp() {},
        onHeaderPointerCancel() {},
      });
    }
    await dom.render(React.createElement(Harness));
    let field = dom.container.querySelector("textarea");
    assert.ok(field, "formula editor renders its textarea");
    await placeCaret(dom, field);
    await dom.setInputValue(field, "selection.events.");
    await placeCaret(dom, field);

    const list = dom.container.querySelector('[data-script-formula-completion-list="true"]');
    assert.ok(list, "typing a dot opens a suggestion surface");
    let count = dom.container.querySelector('[data-script-formula-completion="count"]');
    assert.equal(count?.getAttribute("data-script-formula-completion-kind"), "method");
    const methodIcon = count?.querySelector(".reduxScriptExpressionCompletionIcon");
    assert.ok(methodIcon);
    assert.ok(methodIcon.getAttribute("aria-label"));
    assert.equal(count?.querySelector(".reduxScriptExpressionCompletionKind"), null);
    assert.ok(dom.container.querySelector(".reduxScriptExpressionCompletionMain"));
    const detail = dom.container.querySelector('[data-script-formula-completion-detail="true"]');
    assert.ok(detail, "the active candidate has a detail section");
    assert.equal(detail.getAttribute("data-script-formula-completion-detail-kind"), "method");
    assert.ok(detail.querySelector(".reduxScriptExpressionCompletionDescription"));

    await dom.setInputValue(field, "selection.events.cou");
    await placeCaret(dom, field);
    count = dom.container.querySelector('[data-script-formula-completion="count"]');
    assert.ok(count);
    assert.equal(dom.container.querySelectorAll("[data-script-formula-completion]").length, 1);
    const enter = new dom.TestEvent("keydown", { bubbles: true, cancelable: true });
    enter.key = "Enter";
    await dom.act(async () => {
      field.dispatchEvent(enter);
    });
    await settle(dom);
    field = dom.container.querySelector("textarea");
    assert.equal(field.value, "selection.events.count()");
    assert.equal(field.selectionStart, "selection.events.count(".length);
    assert.equal(dom.container.querySelector('[data-script-formula-completion-list="true"]'), null);

    await dom.setInputValue(field, "upd");
    await placeCaret(dom, field);
    const variable = dom.container.querySelector('[data-script-formula-completion="updatedNotes"]');
    assert.equal(variable?.getAttribute("data-script-formula-completion-kind"), "variable");
    assert.ok(variable?.querySelector(".reduxScriptExpressionCompletionIcon"));
    const variableDetail = dom.container.querySelector(
      '[data-script-formula-completion-detail="true"]',
    );
    assert.equal(
      variableDetail?.getAttribute("data-script-formula-completion-detail-kind"),
      "variable",
    );
    await dom.act(async () => {
      variable.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
    });
    await settle(dom);
    field = dom.container.querySelector("textarea");
    assert.equal(field.value, "updatedNotes");
  } finally {
    await dom.cleanup();
  }
});
