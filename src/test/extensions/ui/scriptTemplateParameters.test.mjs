/** Script parameter dialogs expose an idle judge-line allocation mode. */
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { getLanguage, setLanguage } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "./tsxDomTestHarness.mjs";

installTsxLoader();

const { ParameterForm } =
  await import("../../../frontend/screens/editor/inspector/scripts/ParameterForm.tsx");

/** Dispatch a bubbling click inside React act and settle animation frames. */
async function click(dom, element) {
  assert.ok(element, "expected target element to exist before clicking");
  await dom.act(async () => {
    element.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
  });
  await dom.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

test("idle judge-line mode allocates a free line and disables the selector", async () => {
  const previous = getLanguage();
  setLanguage("zh");
  const session = new EditorSession(createChart());
  const disconnectSelection = connectSelectionApi({ session: () => session });
  const dom = await createInteractiveDom({ reducedMotion: true });
  const schema = {
    parameters: {
      targetLine: { kind: "judgeLine", label: "目标判定线", count: 1 },
    },
  };
  try {
    await dom.render(
      React.createElement(ParameterForm, {
        owner: "test.template",
        scriptId: "split-line",
        schema,
        onSubmit: () => {},
        onCancel: () => {},
      }),
    );

    const modeOptions = [
      ...dom.container.querySelectorAll(".redux-parameter-line-control .redux-segmented-option"),
    ];
    assert.deepEqual(
      modeOptions.map((option) => option.textContent?.trim()),
      ["精确", "范围", "全局", "空闲判定线"],
    );
    const idleOption = modeOptions.find((option) => option.textContent?.trim() === "空闲判定线");
    await click(dom, idleOption);
    assert.equal(idleOption.classList.contains("is-selected"), true);
    const selector = dom.container.querySelector(".redux-parameter-line-control select");
    assert.ok(selector);
    assert.equal(selector.disabled, true);
    const submitButton = dom.container.querySelector("button[type='submit']");
    assert.ok(submitButton);
    assert.equal(submitButton.disabled, false);
  } finally {
    await dom.cleanup();
    disconnectSelection();
    setLanguage(previous);
  }
});
