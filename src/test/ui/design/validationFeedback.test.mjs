/** Submit-time validation feedback marks controls briefly without persistent error UI. */
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { createInteractiveDom, installTsxLoader } from "../../extensions/ui/tsxDomTestHarness.mjs";

installTsxLoader();
const { flashValidationControl, reportValidationIssues } =
  await import("../../../design/patterns/validationFeedback.ts");
const { useTooltipHost } = await import("../../../design/patterns/TooltipHost.tsx");

test("a validation flash marks the field and clears itself", async () => {
  const dom = await createInteractiveDom();
  try {
    const input = dom.document.createElement("input");
    dom.container.appendChild(input);

    flashValidationControl(input);
    assert.equal(input.getAttribute("data-validation-flash"), "true");

    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(input.hasAttribute("data-validation-flash"), false);
  } finally {
    await dom.cleanup();
  }
});

test("reportValidationIssues flashes the named control and falls back to the action", async () => {
  const dom = await createInteractiveDom();
  try {
    const input = dom.document.createElement("input");
    const button = dom.document.createElement("button");
    dom.container.appendChild(input);
    dom.container.appendChild(button);

    assert.equal(reportValidationIssues(button, []), false);
    assert.equal(reportValidationIssues(button, [{ control: input, message: "Required" }]), true);
    assert.equal(input.getAttribute("data-validation-flash"), "true");
    assert.equal(button.hasAttribute("data-validation-flash"), false);

    assert.equal(reportValidationIssues(button, [{ control: null, message: "Retry later" }]), true);
    assert.equal(button.getAttribute("data-validation-flash"), "true");
  } finally {
    await dom.cleanup();
  }
});

test("a focusout-time validation tooltip survives the host's focusout dismissal", async () => {
  const dom = await createInteractiveDom();
  try {
    const prototype = Object.getPrototypeOf(dom.document.createElement("div"));
    prototype.showPopover = function showPopover() {
      this.setAttribute("data-test-open", "true");
    };
    prototype.hidePopover = function hidePopover() {
      this.removeAttribute("data-test-open");
    };

    function TooltipOnly() {
      return useTooltipHost().element;
    }

    await dom.render(createElement(TooltipOnly));
    const input = dom.document.createElement("input");
    const button = dom.document.createElement("button");
    dom.document.body.appendChild(input);
    dom.document.body.appendChild(button);
    button.setBoundingClientRect({ left: 100, top: 80, width: 120, height: 32 });

    input.addEventListener(
      "focusout",
      () => {
        reportValidationIssues(button, [{ control: input, message: "Required" }]);
      },
      { once: true },
    );
    await dom.act(async () => {
      input.focus();
      input.blur();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    const tooltip = dom.document.getElementById("redux-rich-tooltip");
    assert.ok(tooltip, "the shared tooltip host renders the validation tip");
    assert.equal(tooltip.getAttribute("data-tone"), "danger");
    assert.equal(tooltip.getAttribute("data-test-open"), "true");
    assert.equal(tooltip.querySelector("p")?.textContent, "Required");
  } finally {
    await dom.cleanup();
  }
});
