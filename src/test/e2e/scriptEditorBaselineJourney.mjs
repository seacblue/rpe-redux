/** Stable script-editor baseline: recover, open a chart, expand the workbench, and capture it. */

/** Wait for a short animation without making it the test's readiness signal. */
function settle(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Return a visible element's viewport bounds for a CDP pointer action. */
async function boundsOf(runner, selector) {
  return runner.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      centerX: Math.round(rect.x + rect.width / 2),
      centerY: Math.round(rect.y + rect.height / 2),
    };
  })()`);
}

/** Click a visible selector through the real browser input path. */
async function clickSelector(runner, selector) {
  await runner.evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    node?.scrollIntoView({ block: "nearest", inline: "nearest" });
    return Boolean(node);
  })()`);
  const bounds = await boundsOf(runner, selector);
  if (!bounds) {
    return false;
  }
  await runner.command("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: bounds.centerX,
    y: bounds.centerY,
    button: "none",
  });
  await runner.command("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: bounds.centerX,
    y: bounds.centerY,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await runner.command("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: bounds.centerX,
    y: bounds.centerY,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
  await settle(250);
  return true;
}

/** Dispatch the editor's real Ctrl+N shortcut when recovery lands on the home screen. */
async function openBlankChart(runner) {
  const event = {
    key: "n",
    code: "KeyN",
    windowsVirtualKeyCode: 78,
    nativeVirtualKeyCode: 78,
    modifiers: 2,
  };
  await runner.command("Input.dispatchKeyEvent", { type: "keyDown", ...event });
  await runner.command("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  try {
    await runner.waitFor(
      "blank chart after refresh",
      () => runner.evaluate("window.redux.document.state().status === 'open'"),
      Date.now() + 6000,
    );
  } catch {
    const opened = await clickSelector(runner, '.redux-library-action[data-onboarding="new"]');
    if (!opened) {
      throw new Error("the home screen has no New chart action");
    }
    await runner.waitFor(
      "blank chart from home action",
      () => runner.evaluate("window.redux.document.state().status === 'open'"),
      Date.now() + 10000,
    );
  }
  await runner.waitFor(
    "chart surface after refresh",
    () =>
      runner.evaluate(`(() => {
        const state = window.redux.document.state();
        return state.status === 'open' &&
          !document.querySelector('dialog.redux-chart-loading[open]') &&
          !document.querySelector('.redux-modal-scrim') &&
          Boolean(document.querySelector('#notes'));
      })()`),
    Date.now() + 15000,
  );
}

/** Ensure a chart exists after a refresh or an unexpected return to the home screen. */
async function ensureChartOpen(runner) {
  const status = await runner.evaluate("window.redux.document.state().status");
  if (status === "open") {
    return;
  }
  await openBlankChart(runner);
}

/** Create and select one local script so the expanded workbench has a real owner. */
async function ensureWorkbenchScript(runner) {
  const create = async (kind, name) => {
    const opened = await clickSelector(runner, `[data-library-create="${kind}"]`);
    if (!opened) {
      throw new Error(`the script library has no ${kind} creation action`);
    }
    await runner.waitFor("script creation dialog", () =>
      runner.evaluate("Boolean(document.querySelector('dialog[open] input'))"),
    );
    await clickSelector(runner, "dialog[open] input");
    await runner.command("Input.insertText", { text: name });
    await clickSelector(runner, "dialog[open] .redux-button-solid");
    await runner.waitFor("script creation dialog close", () =>
      runner.evaluate("!document.querySelector('dialog[open]')"),
    );
  };
  if (
    await runner.evaluate(
      "Boolean(document.querySelector('.redux-script-library-detail-heading')) || Boolean(document.querySelector('[data-mode-phase]'))",
    )
  ) {
    return;
  }
  await runner.screenshot("script-editor-baseline-library");
  if (!(await runner.evaluate("Boolean(document.querySelector('[data-library-create=script]'))"))) {
    throw new Error(
      "the script extension is not enabled; build the baseline with VITE_ENABLE_DEV_FIXTURES=true",
    );
  }
  await create("script", "Script editor baseline");
}

/** Wait for a visible control and click it deterministically without masking freezes via reloads. */
async function waitAndClick(runner, selector, readyExpression, label) {
  if (await runner.evaluate(readyExpression)) {
    return;
  }
  await runner.waitFor(
    `${label} trigger`,
    () =>
      runner.evaluate(
        `(() => {
          const node = document.querySelector(${JSON.stringify(selector)});
          if (!node) return false;
          const rect = node.getBoundingClientRect();
          return rect.width >= 1 && rect.height >= 1;
        })()`,
      ),
    Date.now() + 8000,
  );
  // Retry clicking up to three times so an enter/reposition transition on a floating
  // card cannot make a single-shot pointer click miss the moving button.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const clicked = await clickSelector(runner, selector);
    runner.assert(clicked, `could not click ${label} (${selector})`);
    if (await runner.evaluate(readyExpression)) {
      return;
    }
    await settle(250);
    if (await runner.evaluate(readyExpression)) {
      return;
    }
  }
  await runner.waitFor(label, () => runner.evaluate(readyExpression), Date.now() + 8000);
}

/** Prove the expanded script editor mounts, edits formulas safely without focus/delete leaks, and applies cleanly. */
export async function scriptEditorBaseline(runner) {
  await ensureChartOpen(runner);
  runner.assert(
    (await runner.evaluate("window.redux.document.state().status")) === "open",
    "the baseline chart is not open",
  );
  await waitAndClick(
    runner,
    "#script-workbench-pane",
    "(() => { const node = document.querySelector('[data-script-workbench-view=\"list\"] [data-library-create=script]'); const rect = node?.getBoundingClientRect(); return Boolean(node && rect && rect.width > 0 && rect.height > 0); })()",
    "script library",
  );
  runner.assert(
    !(await runner.evaluate("Boolean(document.querySelector('.redux-script-flow-scroll'))")),
    "the narrow script sidebar mounted a flow canvas before selecting a script",
  );
  await ensureWorkbenchScript(runner);
  await runner.waitFor(
    "auto-expanded script secondary page",
    () =>
      runner.evaluate(
        "Boolean(document.querySelector('[data-script-workbench-view=\"editor\"]')) && Boolean(document.querySelector('[data-mode-phase=expanded]'))",
      ),
    Date.now() + 8000,
  );
  runner.assert(
    await runner.evaluate(
      "Boolean(document.querySelector('[data-script-back=\"true\"]')) && Boolean(document.querySelector('[data-script-shortcut-slot=\"true\"]')) && Boolean(document.querySelector('[data-script-trigger-slot=\"true\"]')) && Boolean(document.querySelector('[data-script-quick-run=\"true\"]'))",
    ),
    "the secondary script page header did not render back, shortcut, trigger, and quick-run controls",
  );
  runner.assert(
    await runner.evaluate(
      "Boolean(document.querySelector('.redux-script-canvas-controls .redux-script-canvas-zoom-readout'))",
    ),
    "the expanded script editor did not render viewport zoom controls",
  );
  const screenshot = await runner.screenshot("script-editor-baseline-expanded");
  runner.assert(Boolean(screenshot), "the expanded script editor screenshot was not written");

  // Verify create-note inserts a clean `newNote` summary without mangled random text.
  const openedCreate = await clickSelector(runner, '[data-script-action="create-note"]');
  runner.assert(openedCreate, "the workbench did not expose the create-note action");
  await runner.waitFor("create-note editor card", () =>
    runner.evaluate(
      "document.querySelectorAll('[data-editor-card=\"true\"].is-entered').length === 1",
    ),
  );
  runner.assert(
    await runner.evaluate(
      "/Create note as newNote(?![a-z0-9])|创建 音符 记为 newNote(?![a-z0-9])/u.test(document.querySelector('.redux-script-flow-canvas-surface')?.textContent ?? '')",
    ),
    "create-note did not render a clean newNote summary",
  );
  await waitAndClick(
    runner,
    '[data-editor-card="true"] .redux-script-editor-card-footer button:not(.redux-button-solid)',
    "!document.querySelector('[data-editor-card=\"true\"]')",
    "close create-note editor card",
  );

  // Insert one real step and verify the primary floating card and Plan-A expression controls.
  const openedCard = await clickSelector(runner, '[data-script-action="update-note"]');
  runner.assert(openedCard, "the workbench did not expose the update-note action");
  await runner.waitFor("primary script editor card", () =>
    runner.evaluate("document.querySelectorAll('[data-editor-card=\"true\"]').length === 1"),
  );
  const primary = await runner.screenshot("script-editor-baseline-primary-floating");
  runner.assert(Boolean(primary), "the primary floating editor screenshot was not written");

  runner.assert(
    (await runner.evaluate(
      "document.querySelectorAll('[data-editor-card=\"true\"] .redux-script-assignment-editor').length",
    )) === 1,
    "update-note did not open the field-assignment editor",
  );
  runner.assert(
    (await runner.evaluate(
      "document.querySelectorAll('[data-editor-card=\"true\"] .reduxScriptExpressionFxButton').length",
    )) === 1,
    "field-assignment editor did not expose the value expression button",
  );
  runner.assert(
    (await runner.evaluate(
      "document.querySelectorAll('.reduxScriptExpressionFxWindow').length",
    )) === 0,
    "CRUD editor opened an advanced expression window before fx was clicked",
  );

  // Open the FX popup, confirm the textarea holds keyboard focus, verify Backspace does not delete steps, and apply.
  const openedFx = await clickSelector(
    runner,
    '[data-editor-card="true"] .reduxScriptExpressionFxButton',
  );
  runner.assert(openedFx, "could not open the FX popup from the assignment card");
  await runner.waitFor("FX popup textarea focused", () =>
    runner.evaluate(
      "document.querySelectorAll('.reduxScriptExpressionFxWindow').length === 1 && document.activeElement?.tagName === 'TEXTAREA'",
    ),
  );
  const stepCountBefore = await runner.evaluate(
    "document.querySelectorAll('.redux-script-flow-canvas-surface [data-script-step-id]').length",
  );
  const selectAll = {
    key: "a",
    code: "KeyA",
    windowsVirtualKeyCode: 65,
    nativeVirtualKeyCode: 65,
    modifiers: 2,
  };
  await runner.command("Input.dispatchKeyEvent", { type: "keyDown", ...selectAll });
  await runner.command("Input.dispatchKeyEvent", { type: "keyUp", ...selectAll });
  await runner.command("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Backspace",
    code: "Backspace",
    windowsVirtualKeyCode: 8,
  });
  await runner.command("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Backspace",
    code: "Backspace",
    windowsVirtualKeyCode: 8,
  });
  const stepCountAfter = await runner.evaluate(
    "document.querySelectorAll('.redux-script-flow-canvas-surface [data-script-step-id]').length",
  );
  runner.assert(
    stepCountAfter === stepCountBefore,
    "Backspace inside the FX popup deleted a step on the canvas",
  );
  await runner.command("Input.insertText", { text: "120" });
  await runner.waitFor("valid edited FX formula", () =>
    runner.evaluate(
      "!document.querySelector('.reduxScriptExpressionFxWindow .redux-script-expression-error') && Boolean(document.querySelector('[data-editor-card=\"true\"] .redux-script-editor-card-footer .redux-button-solid:not(:disabled)'))",
    ),
  );
  await waitAndClick(
    runner,
    '[data-editor-card="true"] .redux-script-editor-card-footer .redux-button-solid:not(:disabled)',
    "!document.querySelector('[data-editor-card=\"true\"]')",
    "applied card closes",
  );
  runner.assert(
    await runner.evaluate(
      "Boolean(document.querySelector('.redux-script-flow-canvas-surface')?.textContent?.includes('120'))",
    ),
    "applied assignment value did not appear on the flow canvas",
  );
}

scriptEditorBaseline.startsAtHome = true;
