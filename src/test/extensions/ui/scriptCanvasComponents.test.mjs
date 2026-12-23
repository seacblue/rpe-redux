/**
 * Real React 19 interactive DOM tests for the Extension script parameter form
 * and deferred judge-line allocation used when a parameterized script runs.
 */
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { scriptRunEntries } from "../../../core/extensions/scriptRunHistory.ts";
import { connectScriptParameterHost } from "../../../core/extensions/scriptUi.ts";
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { setLanguage } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "./tsxDomTestHarness.mjs";

installTsxLoader();

const { ParameterForm } =
  await import("../../../frontend/screens/editor/inspector/scripts/ParameterForm.tsx");
const { NoticeEditor } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptNodeEditorFields.tsx");
const { commitPendingScriptJudgeLines, planScriptJudgeLineAllocation } =
  await import("../../../frontend/screens/editor/inspector/scripts/judgeLineAllocation.ts");

/** Build a minimal manifest accepted by `scriptRegistry.register`. */
function testManifest(owner, capabilities = []) {
  return {
    kind: "extension",
    id: owner,
    name: owner,
    version: "1.0.0",
    engines: { "rpe-redux": 1 },
    capabilities,
  };
}

/** Flush scheduled `requestAnimationFrame` callbacks inside React `act`. */
async function flushFrames(dom, count = 3) {
  for (let i = 0; i < count; i += 1) {
    await dom.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

/** Dispatch a real bubbling click event inside React `act` and settle animation frames. */
async function click(dom, element) {
  assert.ok(element, "expected target element to exist before clicking");
  await dom.act(async () => {
    element.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
  });
  await flushFrames(dom, 2);
}

test("SE-OP-05: ParameterForm blocks out-of-range numeric submits, pairs slider with numeric input, and resets defaults", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    const submitted = [];
    const schema = {
      parameters: {
        amount: {
          kind: "number",
          label: "Amount",
          default: 50,
          min: 0,
          max: 100,
          step: 5,
        },
      },
    };
    await dom.render(
      React.createElement(ParameterForm, {
        owner: "test.ext",
        scriptId: "range-check",
        schema,
        onSubmit: (values) => submitted.push(values),
        onCancel: () => {},
      }),
    );

    const rangeInput = dom.container.querySelector("input[type='range']");
    const numberInput = dom.container.querySelector(".redux-parameter-range-input");
    assert.ok(rangeInput, "bounded numeric parameter renders a slider");
    assert.ok(numberInput, "bounded numeric parameter pairs slider with a numeric text input");

    // Enter an out-of-range value: submit stays clickable and reports the field on submit.
    await dom.setInputValue(numberInput, "999");
    const submitButton = dom.container.querySelector("button[type='submit']");
    assert.ok(submitButton);
    assert.equal(submitButton.disabled, false, "validation feedback keeps submit clickable");
    const form = dom.container.querySelector("form");
    assert.ok(form);
    await dom.act(async () => {
      form.dispatchEvent(new dom.TestEvent("submit", { bubbles: true, cancelable: true }));
    });
    assert.equal(submitted.length, 0, "an invalid form must not submit");
    assert.equal(numberInput.getAttribute("aria-invalid"), "true");
    assert.equal(
      numberInput.getAttribute("data-validation-flash"),
      "true",
      "the invalid field flashes on submit instead of staying red",
    );
    assert.equal(
      dom.container.querySelector("[role='alert'], .redux-script-param-error"),
      null,
      "the form does not render a persistent inline error",
    );

    // Reset to defaults restores the valid value.
    const resetButton = [...dom.container.querySelectorAll("button")].find((button) =>
      /reset/iu.test(button.textContent),
    );
    assert.ok(resetButton, "expected Reset to defaults button");
    await click(dom, resetButton);
    assert.equal(numberInput.value, "50");

    await dom.act(async () => {
      form.dispatchEvent(new dom.TestEvent("submit", { bubbles: true, cancelable: true }));
    });
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].amount, 50);
  } finally {
    await dom.cleanup();
  }
});

test("SE-OP-06 & SE-OP-04: deferred judge-line allocation supports multiple lines without undo pollution and cancelled runs stay silent", async () => {
  const chart = createChart();
  const session = new EditorSession(chart);
  const disconnectSelection = connectSelectionApi({ session: () => session });
  try {
    // Stage two deferred scratch judge lines without touching chart history.
    const first = planScriptJudgeLineAllocation({ name: "Scratch 1" });
    assert.ok(first && first.created);
    const second = planScriptJudgeLineAllocation({
      name: "Scratch 2",
      exclude: [first.index],
      pending: [first],
    });
    assert.ok(second && second.created && second.index !== first.index);
    assert.equal(
      session.chart.judgeLineList.length,
      1,
      "staging deferred lines must not mutate chart before submit",
    );
    assert.equal(
      session.history.undoStack.length,
      0,
      "staging deferred lines must not pollute undo stack",
    );

    // Committing materializes both staged lines in one transaction.
    const remapped = commitPendingScriptJudgeLines(
      [first, second],
      new Set([first.index, second.index]),
    );
    assert.equal(remapped.size, 2);
    assert.equal(session.chart.judgeLineList.length, 3);
    assert.equal(session.history.undoStack.length, 1);

    // SE-OP-04: cancelling parameter dialog returns { ok: false, cancelled: true } with no failed history entry.
    const historyBefore = scriptRunEntries().length;
    const owner = `test.cancel.${Date.now()}`;
    const signal = new AbortController().signal;
    const disposeScript = scriptRegistry.register(
      owner,
      testManifest(owner),
      {
        id: "cancel-demo",
        label: "Cancel Demo",
        parameters: {
          parameters: {
            x: { kind: "number", label: "X", default: 1 },
          },
        },
        run: () => {},
      },
      signal,
      undefined,
      () => ({}),
    );
    const disconnectHost = connectScriptParameterHost({ collect: async () => null });
    try {
      const outcome = await scriptRegistry.run(`${owner}:cancel-demo`);
      assert.equal(outcome.ok, false);
      assert.equal(outcome.cancelled, true);
      assert.equal(
        scriptRunEntries().length,
        historyBefore,
        "cancelling parameter dialog must not record a failed run entry",
      );
    } finally {
      disconnectHost();
      disposeScript();
    }
  } finally {
    disconnectSelection();
  }
});

test("NoticeEditor fx picker inserts scoped variables, parameters, and object fields at the caret", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    function NoticeHarness() {
      const [step, setStep] = React.useState({ op: "notice", message: "Count: " });
      return React.createElement(NoticeEditor, {
        step,
        onChange: setStep,
        variables: ["updated"],
        parameterNames: ["limit"],
        bindings: [{ name: "note", object: "notes" }],
      });
    }
    await dom.render(React.createElement(NoticeHarness));
    let input = dom.container.querySelector("input");
    assert.ok(input, "notice text input renders");
    const fxButton = dom.container.querySelector(".reduxScriptExpressionFxButton");
    assert.ok(fxButton, "notice input has an fx button");
    assert.equal(fxButton.getAttribute("aria-expanded"), "false");

    const referenceButton = (placeholder) =>
      [...dom.document.body.querySelectorAll("button")].find(
        (button) => button.getAttribute("data-notice-reference") === placeholder,
      );
    input.selectionStart = 7;
    input.selectionEnd = 7;
    await click(dom, fxButton);
    assert.equal(fxButton.getAttribute("aria-expanded"), "true");
    assert.ok(
      dom.document.body.querySelector('[data-notice-reference-popover="true"]'),
      "the fx references open in a separate floating surface",
    );
    assert.ok(referenceButton("{updated}"));
    assert.ok(referenceButton("{params.limit}"));
    assert.ok(referenceButton("{note.positionX}"));
    assert.ok(referenceButton("{selection.notes.count()}"));

    await click(dom, referenceButton("{updated}"));
    input = dom.container.querySelector("input");
    assert.equal(input.value, "Count: {updated}");
    assert.equal(input.selectionStart, input.value.length);
    assert.equal(input.selectionEnd, input.value.length);
    assert.equal(fxButton.getAttribute("aria-expanded"), "false");
    assert.equal(dom.document.body.querySelector('[data-notice-reference-popover="true"]'), null);

    input.selectionStart = 0;
    input.selectionEnd = 0;
    await click(dom, fxButton);
    await click(dom, referenceButton("{note.positionX}"));
    input = dom.container.querySelector("input");
    assert.equal(input.value, "{note.positionX}Count: {updated}");
    assert.equal(input.selectionStart, "{note.positionX}".length);
  } finally {
    await dom.cleanup();
  }
});
