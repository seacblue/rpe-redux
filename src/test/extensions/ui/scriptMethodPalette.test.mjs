/**
 * Built-in methods are discoverable where expressions are authored, and the
 * palette inserts callable syntax instead of leaving names only in the runtime.
 */
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { setLanguage } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "./tsxDomTestHarness.mjs";

installTsxLoader();

const { ExpressionReferences } =
  await import("../../../frontend/screens/editor/inspector/scripts/ExpressionReferences.tsx");
const { ScriptEquationEditorPopup } =
  await import("../../../frontend/screens/editor/inspector/scripts/ScriptEquationEditorModal.tsx");
const { parseScriptFormula } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptFormula.ts");
const { getRecentExpressionPaletteItems, resetExpressionPaletteRecents } =
  await import("../../../frontend/screens/editor/inspector/scripts/expressionPaletteRecents.ts");

/** Dispatch one bubbling click and let React commit the resulting state. */
async function click(dom, element) {
  assert.ok(element, "expected target element");
  await dom.act(async () => {
    element.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
  });
}

test("expression references list collection, string, and type predicate methods", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    resetExpressionPaletteRecents();
    const calls = [];
    await dom.render(
      React.createElement(ExpressionReferences, {
        bindings: [],
        variables: ["updated"],
        parameterNames: ["limit"],
        onChoose() {},
        onInsertFormula(snippet, isFunction) {
          calls.push([snippet, isFunction]);
        },
      }),
    );
    const textFamily = dom.container.querySelector(
      '[data-expression-palette-toggle="method-family:text"]',
    );
    assert.equal(textFamily?.getAttribute("aria-expanded"), "false");
    await click(dom, textFamily);
    assert.equal(textFamily.getAttribute("aria-expanded"), "true");
    assert.ok(
      dom.container.querySelector('[data-expression-palette-toggle="method-family:numbers"]'),
    );
    const collection = dom.container.querySelector(
      '[data-expression-palette-toggle="method-group:collection"]',
    );
    assert.equal(collection?.getAttribute("aria-expanded"), "true");

    const buttons = [...dom.container.querySelectorAll("button")];
    for (const name of ["count", "sum", "filter", "map", "toUpperCase", "trim", "isNumber"]) {
      assert.ok(
        buttons.some((button) => button.textContent?.trim() === name),
        `reference list exposes ${name}`,
      );
    }
    const count = buttons.find((button) => button.textContent?.trim() === "count");
    assert.ok(count, "reference list exposes count");
    await click(dom, collection);
    assert.equal(
      [...dom.container.querySelectorAll("button")].some(
        (button) => button.textContent?.trim() === "count",
      ),
      false,
      "collapsing a nested category hides its chips",
    );
    await click(dom, collection);
    const reopenedCount = [...dom.container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "count",
    );
    await click(dom, reopenedCount);
    assert.deepEqual(calls.at(-1), ["count", true]);
    assert.deepEqual(getRecentExpressionPaletteItems(), ["method:count"]);
    const recent = dom.container.querySelector('[data-expression-palette-recent="true"]');
    assert.ok(recent, "using a chip adds a separate recent section");
    assert.ok(recent.querySelector('[data-expression-palette-item="method:count"]'));

    const scopeFamily = dom.container.querySelector(
      '[data-expression-palette-toggle="reference-family:scope"]',
    );
    await click(dom, scopeFamily);
    assert.ok(
      [...dom.container.querySelectorAll("button")].some(
        (button) => button.textContent?.trim() === "params.limit",
      ),
    );
  } finally {
    await dom.cleanup();
  }
});

test("formula palette appends count and isNumber as method calls at the caret", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    resetExpressionPaletteRecents();
    const changes = [];
    const renderPopup = (value) =>
      dom.render(
        React.createElement(ScriptEquationEditorPopup, {
          value,
          variables: [],
          bindings: [],
          readOnly: false,
          onChange(next) {
            changes.push(next);
          },
          onClose() {},
          style: {},
          onHeaderPointerDown() {},
          onHeaderPointerMove() {},
          onHeaderPointerUp() {},
          onHeaderPointerCancel() {},
        }),
      );

    await renderPopup("selection.events");
    let field = dom.container.querySelector("textarea");
    assert.ok(field, "formula editor exposes its text field");
    field.selectionStart = field.selectionEnd = "selection.events".length;
    const textFamily = dom.container.querySelector(
      '[data-expression-palette-toggle="method-family:text"]',
    );
    assert.ok(textFamily, "formula palette renders a collapsible text family");
    await click(dom, textFamily);
    const count = [...dom.container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "count",
    );
    assert.ok(count, "formula palette lists count");
    await click(dom, count);
    assert.equal(changes.at(-1), "selection.events.count()");
    assert.deepEqual(getRecentExpressionPaletteItems(), ["method:count"]);
    const recent = dom.container.querySelector('[data-expression-palette-recent="true"]');
    assert.ok(recent?.querySelector('[data-expression-palette-item="method:count"]'));
    assert.ok(
      dom.container.querySelector(".reduxScriptExpressionFxInputPane")?.contains(recent),
      "formula history sits below the input in the left column",
    );
    assert.equal(
      dom.container.querySelector(
        '.reduxScriptExpressionFxPalettePane [data-expression-palette-recent="true"]',
      ),
      null,
      "the right palette contains only categories",
    );
    assert.ok(recent.querySelector(".redux-expression-palette-toggle"));
    assert.ok(recent.querySelector(".redux-expression-palette-chip"));
    assert.equal(recent.querySelector(".is-recent"), null);

    await renderPopup("event.start");
    field = dom.container.querySelector("textarea");
    field.selectionStart = field.selectionEnd = "event.start".length;
    const isNumber = [...dom.container.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "isNumber",
    );
    assert.ok(isNumber, "formula palette lists isNumber");
    await click(dom, isNumber);
    assert.equal(changes.at(-1), "event.start.isNumber()");
    assert.deepEqual(getRecentExpressionPaletteItems(), ["method:isNumber", "method:count"]);

    const prefix = parseScriptFormula("isNumber(event.start)");
    assert.ok(prefix && typeof prefix === "object", "isNumber is callable in prefix form");
    assert.equal(prefix.kind, "method");
    assert.equal(prefix.method, "isNumber");
    assert.equal(prefix.receiver.kind, "member");
  } finally {
    await dom.cleanup();
  }
});
