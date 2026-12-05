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
  if (await clickSelector(runner, ".redux-script-package-row")) {
    await runner.waitFor("selected script detail", () =>
      runner.evaluate("Boolean(document.querySelector('.redux-script-library-detail-heading'))"),
    );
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

/** Refresh once when the page is stuck, then retry the user-visible navigation. */
async function recoverAndClick(runner, selector, readyExpression, label) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (await runner.evaluate(readyExpression)) {
      return;
    }
    if (!(await clickSelector(runner, selector))) {
      await runner.reload();
      await ensureChartOpen(runner);
      continue;
    }
    try {
      await runner.waitFor(label, () => runner.evaluate(readyExpression), Date.now() + 7000);
      return;
    } catch {
      await runner.reload();
      await ensureChartOpen(runner);
    }
  }
  throw new Error(`could not reach ${label} after refresh recovery`);
}

/** Prove the stable manual path into the expanded script editor and save its screenshot. */
export async function scriptEditorBaseline(runner) {
  await ensureChartOpen(runner);
  runner.assert(
    (await runner.evaluate("window.redux.document.state().status")) === "open",
    "the baseline chart is not open",
  );
  await recoverAndClick(
    runner,
    "#script-workbench-pane",
    "(() => { const node = document.querySelector('[data-library-create=script]'); const rect = node?.getBoundingClientRect(); return Boolean(node && rect && rect.width > 0 && rect.height > 0); })()",
    "script library",
  );
  await ensureWorkbenchScript(runner);
  await recoverAndClick(
    runner,
    ".inspector-status-expand",
    "Boolean(document.querySelector('[data-mode-phase=expanded]'))",
    "expanded script workbench",
  );
  await runner.waitFor("expanded script surface", () =>
    runner.evaluate(
      "Boolean(document.querySelector('.redux-script-workbench')) && Boolean(document.querySelector('[data-mode-phase=expanded]'))",
    ),
  );
  runner.assert(
    await runner.evaluate(
      "Boolean(document.querySelector('.redux-script-workbench')) && Boolean(document.querySelector('[data-mode-phase=expanded]'))",
    ),
    "the script editor did not reach its expanded surface",
  );
  const screenshot = await runner.screenshot("script-editor-baseline-expanded");
  runner.assert(Boolean(screenshot), "the expanded script editor screenshot was not written");

  // Open one real Step editor after the refresh. The expanded canvas alone is
  // not a floating-window screenshot and can hide a lost plugin mount.
  const openedCard = await clickSelector(runner, '[data-script-action="update-note"]');
  runner.assert(openedCard, "the refreshed plugin did not expose the move action");
  await runner.waitFor("primary script editor card", () =>
    runner.evaluate("document.querySelectorAll('[data-editor-card]').length === 1"),
  );
  const primary = await runner.screenshot("script-editor-baseline-primary-floating");
  runner.assert(Boolean(primary), "the primary floating editor screenshot was not written");

  runner.assert(
    (await runner.evaluate(
      "document.querySelectorAll('[data-editor-card] .redux-script-assignment-editor').length",
    )) === 1,
    "modify-note did not open the field-assignment editor",
  );
  runner.assert(
    (await runner.evaluate(
      "document.querySelectorAll('[data-editor-card] .reduxScriptExpressionFxButton').length",
    )) === 1,
    "field-assignment editor did not expose the value expression button",
  );
  runner.assert(
    (await runner.evaluate(
      "document.querySelectorAll('[data-editor-card] .reduxScriptExpressionFxWindow').length",
    )) === 0,
    "CRUD editor opened an advanced expression window",
  );
}

scriptEditorBaseline.startsAtHome = true;
