/**
 * Experience journeys: the packaged app driven the way a person uses it.
 *
 * The contract journeys in `journeys.mjs` call the public API; these journeys
 * press real keys, move a real pointer over the canvases, click the toolbar and
 * the settings window, and then read the resulting document, selection, and DOM
 * state. They cover the interaction seam between the window, the editor engine,
 * and the surfaces a user actually touches, which unit tests cannot reach.
 *
 * Every journey starts on the home screen (`startsAtHome`) and creates its own
 * chart, so a failed step leaves no shared fixture state behind.
 */

/** Keyboard descriptors for the editor's real shortcut path. */
const KEYS = {
  newDocument: { key: "n", code: "KeyN", keyCode: 78, modifiers: 2 },
  undo: { key: "z", code: "KeyZ", keyCode: 90, modifiers: 2 },
  tap: { key: "q", code: "KeyQ", keyCode: 81 },
  hold: { key: "r", code: "KeyR", keyCode: 82 },
  event: { key: "r", code: "KeyR", keyCode: 82 },
  arrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  delete: { key: "Delete", code: "Delete", keyCode: 46 },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  selectAll: { key: "a", code: "KeyA", keyCode: 65, modifiers: 2 },
};

/** Resolve a page expression to its rounded viewport rectangle, or null. */
async function boundsOfExpression(runner, expression) {
  return runner.evaluate(`(() => {
    const node = ${expression};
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

/** Resolve a CSS selector to its rounded viewport rectangle, or null. */
async function boundsOf(runner, selector) {
  return boundsOfExpression(runner, `document.querySelector(${JSON.stringify(selector)})`);
}

/** Send one browser-protocol key press through the real keyboard dispatcher. */
async function pressKey(runner, descriptor) {
  const event = {
    key: descriptor.key,
    code: descriptor.code,
    windowsVirtualKeyCode: descriptor.keyCode,
    nativeVirtualKeyCode: descriptor.keyCode,
    modifiers: descriptor.modifiers ?? 0,
  };
  await runner.command("Input.dispatchKeyEvent", { type: "keyDown", ...event });
  await runner.command("Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

/** Move the pointer without pressing, so the canvas hover state follows it. */
async function hover(runner, point) {
  await runner.command("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: point.x,
    y: point.y,
    button: "none",
  });
}

/** Click one viewport point with a plain primary-button press and release. */
async function clickPoint(runner, point) {
  await hover(runner, point);
  await runner.command("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: point.x,
    y: point.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await runner.command("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: point.x,
    y: point.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

/** Drag a real timeline point through the WebView pointer path. */
async function dragPoint(runner, from, to) {
  await hover(runner, from);
  await runner.command("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: from.x,
    y: from.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await runner.command("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: to.x,
    y: to.y,
    button: "left",
    buttons: 1,
  });
  await runner.command("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: to.x,
    y: to.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

/** Click an element, retrying until the follow-up check passes. */
async function clickExpression(runner, expression, check, attempts = 3) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const bounds = await boundsOfExpression(runner, expression);
    if (bounds) {
      await clickPoint(runner, { x: bounds.centerX, y: bounds.centerY });
      // Dialogs run an opening or exit transform, so the effect of the click is
      // not observable on the next protocol call.
      await settle(300);
      if (!check || (await runner.evaluate(check))) {
        return bounds;
      }
    }
    await settle(350);
  }
  return null;
}

/** Click a selector's center, retrying until the follow-up check passes. */
async function clickSelector(runner, selector, check, attempts = 3) {
  return clickExpression(
    runner,
    `document.querySelector(${JSON.stringify(selector)})`,
    check,
    attempts,
  );
}

/** Document, chart, and selection snapshot used by the experience assertions. */
async function readState(runner) {
  return runner.evaluate(`(() => {
    const doc = window.redux.document.state();
    const notes = window.redux.chart.notes();
    const events = window.redux.chart.events();
    const selection = window.redux.selection.state();
    return {
      document: { status: doc.status, name: doc.name, dirty: doc.dirty },
      notes: notes.ok ? notes.value : null,
      events: events.ok ? events.value.length : null,
      lastEventInst: events.ok ? (events.value.at(-1)?.event.inst ?? 0) : null,
      selection: selection.ok ? selection.value : null,
      title: document.title,
    };
  })()`);
}

/** Convert the chart's [whole, numerator, denominator] beat tuple to a number. */
function beatValue(tuple) {
  if (!Array.isArray(tuple) || tuple.length < 3) {
    return Number.NaN;
  }
  return tuple[0] + tuple[1] / tuple[2];
}

/** Wait for a settled UI step the journey cannot observe directly. */
function settle(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

/**
 * Ctrl+N into a blank chart and wait until the editor is ready for pointer input.
 *
 * Falls back to the home screen's New button when the shortcut is swallowed by a
 * still-closing startup surface, so the journey reports the editor state instead
 * of a stray timing failure.
 */
async function createBlankChart(runner) {
  await runner.waitFor(
    "home screen",
    () =>
      runner.evaluate(
        "document.querySelector('.redux-app-shell')?.dataset.atHome === 'true' && document.querySelector('#home')?.hidden === false",
      ),
    Date.now() + 15000,
  );
  await pressKey(runner, KEYS.newDocument);
  const opened = await runner
    .waitFor(
      "blank chart open",
      () => runner.evaluate("window.redux.document.state().status === 'open'"),
      Date.now() + 6000,
    )
    .then(() => true)
    .catch(() => false);
  if (!opened) {
    await clickSelector(
      runner,
      '.redux-library-action[data-onboarding="new"]',
      "window.redux.document.state().status === 'open'",
    );
  }
  await runner.waitFor(
    "blank chart ready",
    () =>
      runner.evaluate(`(() => {
        const state = window.redux.document.state();
        return (
          state.status === 'open' &&
          !document.querySelector('dialog.redux-chart-loading[open]') &&
          !document.querySelector('.redux-modal-scrim') &&
          Boolean(document.querySelector('#notes'))
        );
      })()`),
    Date.now() + 15000,
  );
}

/** Focus the notes canvas so the following shortcut reaches the timeline. */
async function focusNotesCanvas(runner, canvas) {
  await clickPoint(runner, {
    x: canvas.centerX,
    y: canvas.y + Math.round(canvas.height * 0.2),
  });
  await settle(200);
}

/** Place one note at a canvas-relative height fraction of the visible timeline. */
async function placeNote(runner, canvas, fraction, descriptor) {
  const point = {
    x: canvas.centerX,
    y: canvas.y + Math.round(canvas.height * fraction),
  };
  await hover(runner, point);
  await settle(250);
  await pressKey(runner, descriptor);
  await settle(300);
  return point;
}

/** Assert that one paned document is open and clean. */
function assertFreshChart(runner, state, source) {
  runner.assert(state.document.status === "open", `${source} did not open a blank chart`);
  runner.assert(state.notes?.length === 0, "a blank chart should start without notes");
  runner.assert(state.document.dirty === false, "a new blank chart must start clean");
  runner.assert(
    !state.title.includes("*"),
    `a clean chart must not show the unsaved marker: ${state.title}`,
  );
}

/**
 * First-chart journey: create, place notes, nudge, undo, delete, hold, toggle a
 * region, and run playback entirely through window input.
 */
export async function experienceFirstChart(runner) {
  await createBlankChart(runner);
  const opened = await readState(runner);
  assertFreshChart(runner, opened, "Ctrl+N");
  await runner.screenshot("experience-first-chart-home");

  const notesCanvas = await boundsOf(runner, "#notes");
  runner.assert(Boolean(notesCanvas), "the notes timeline canvas is missing");
  await focusNotesCanvas(runner, notesCanvas);

  const placed = await placeNote(runner, notesCanvas, 0.35, KEYS.tap);
  await runner.waitFor(
    "tap placement",
    async () => (await readState(runner)).notes?.length === 1,
    Date.now() + 5000,
  );
  const afterTap = await readState(runner);
  await runner.screenshot("experience-first-chart-after-placement");
  runner.assert(
    afterTap.notes[0]?.note?.type === 1,
    `Q should place a tap note: ${JSON.stringify(afterTap.notes[0])}`,
  );
  runner.assert(afterTap.selection?.notes?.length === 1, "placing a note should select it");
  runner.assert(
    (await runner.evaluate(
      "Boolean(document.querySelector('#inspector [data-panel=\"notes\"]:not([hidden])'))",
    )) === true,
    "the note inspector panel did not replace the empty inspector",
  );
  await runner.waitFor("unsaved marker after placement", () =>
    runner.evaluate("document.title.includes('*') && window.redux.document.state().dirty === true"),
  );

  const tapBeat = beatValue(afterTap.notes[0].note.startTime);
  await pressKey(runner, KEYS.arrowUp);
  await runner.waitFor(
    "arrow-key nudge",
    async () => beatValue((await readState(runner)).notes[0]?.note.startTime) !== tapBeat,
    Date.now() + 5000,
  );
  const nudgedBeat = beatValue((await readState(runner)).notes[0].note.startTime);
  runner.assert(
    nudgedBeat > tapBeat,
    `ArrowUp should move the selected note forwards: ${tapBeat} -> ${nudgedBeat}`,
  );
  await pressKey(runner, KEYS.undo);
  await runner.waitFor(
    "undo nudge",
    async () => beatValue((await readState(runner)).notes[0]?.note.startTime) === tapBeat,
    Date.now() + 5000,
  );

  // Clicking the drawn note selects it; Delete then empties the chart and returns
  // the document to its saved baseline, so the unsaved marker must disappear.
  // The timeline snaps the requested pointer row to the nearest beat; the drawn
  // note is a few pixels above the raw placement point, so hit its rendered body.
  await clickPoint(runner, { x: placed.x, y: placed.y - 14 });
  await runner.screenshot("experience-first-chart-note-hit");
  await runner.waitFor(
    "note selection",
    async () => (await readState(runner)).selection?.notes?.length === 1,
    Date.now() + 5000,
  );
  await pressKey(runner, KEYS.delete);
  await runner.waitFor(
    "note delete",
    async () => (await readState(runner)).notes?.length === 0,
    Date.now() + 5000,
  );
  const afterDelete = await readState(runner);
  runner.assert(afterDelete.notes?.length === 0, "Delete should remove the selected note");
  await runner.screenshot("experience-first-chart-note-deleted");
  await pressKey(runner, KEYS.undo);
  await runner.waitFor(
    "undo delete",
    async () => (await readState(runner)).notes?.length === 1,
    Date.now() + 5000,
  );
  const restored = await readState(runner);
  const restoredBeat = beatValue(restored.notes[0].note.startTime);
  await runner.screenshot("experience-first-chart-note-restored");
  await dragPoint(runner, { x: placed.x, y: placed.y - 14 }, { x: placed.x, y: placed.y + 70 });
  await runner.waitFor(
    "note drag",
    async () => beatValue((await readState(runner)).notes[0]?.note.startTime) !== restoredBeat,
    Date.now() + 5000,
  );
  await runner.screenshot("experience-first-chart-note-dragged");

  // Two R presses place a hold: the first sets the head, the second the tail.
  const holdStart = {
    x: notesCanvas.centerX,
    y: notesCanvas.y + Math.round(notesCanvas.height * 0.3),
  };
  await hover(runner, holdStart);
  await settle(250);
  await pressKey(runner, KEYS.hold);
  await hover(runner, {
    x: holdStart.x,
    y: notesCanvas.y + Math.round(notesCanvas.height * 0.55),
  });
  await settle(250);
  await pressKey(runner, KEYS.hold);
  await runner.waitFor(
    "hold placement",
    async () => (await readState(runner)).notes?.length === 2,
    Date.now() + 5000,
  );
  const hold = (await readState(runner)).notes.find((entry) => entry.note.type === 2);
  runner.assert(Boolean(hold), "two R presses should place a hold note");
  runner.assert(
    beatValue(hold.note.endTime) > beatValue(hold.note.startTime),
    `the hold tail must follow its head: ${JSON.stringify(hold.note)}`,
  );

  // The toolbar region buttons are the real layout control.
  await clickSelector(
    runner,
    "#stage-notes",
    "document.querySelector('.editor')?.className.includes('notes-hidden') === true",
  );
  const hidden = await runner.evaluate("document.querySelector('.editor')?.className ?? ''");
  runner.assert(hidden.includes("notes-hidden"), "the notes region toggle did not hide the field");
  await clickSelector(
    runner,
    "#stage-notes",
    "document.querySelector('.editor')?.className.includes('notes-hidden') === false",
  );
  runner.assert(
    (await runner.evaluate("document.querySelector('.editor')?.className ?? ''")).includes(
      "notes-hidden",
    ) === false,
    "the notes region toggle did not restore the field",
  );

  // Playback through the shared transport button: playing advances the clock and
  // a second click pauses it.
  const play = await boundsOf(runner, "#play");
  runner.assert(Boolean(play), "the transport play button is missing");
  await clickPoint(runner, { x: play.centerX, y: play.centerY });
  await runner.waitFor(
    "playback start",
    () =>
      runner.evaluate(
        "window.redux.playback.state().ok && window.redux.playback.state().value.playing === true",
      ),
    Date.now() + 5000,
  );
  const playing = await runner.evaluate("window.redux.playback.state().value");
  await runner.waitFor(
    "playback clock advance",
    () =>
      runner.evaluate(
        `window.redux.playback.state().value.chartSeconds > ${playing.chartSeconds + 0.03}`,
      ),
    Date.now() + 5000,
  );
  await clickPoint(runner, { x: play.centerX, y: play.centerY });
  await runner.waitFor(
    "playback pause",
    () =>
      runner.evaluate(
        "window.redux.playback.state().ok && window.redux.playback.state().value.playing === false",
      ),
    Date.now() + 5000,
  );
  await runner.screenshot("experience-first-chart-edited");
}

/**
 * Event-field journey: place an event through the keyboard path on the event
 * canvas, verify the double-press commit, and undo it.
 */
export async function experienceEventField(runner) {
  await createBlankChart(runner);
  const before = await readState(runner);
  runner.assert(Number.isInteger(before.events), "the chart did not report its events");
  assertFreshChart(runner, before, "Ctrl+N");
  const eventCanvas = await boundsOf(runner, "#events");
  runner.assert(Boolean(eventCanvas), "the event timeline canvas is missing");

  // Q over the event field starts one event; R completes its range without a hook.
  await hover(runner, {
    x: eventCanvas.centerX,
    y: eventCanvas.y + Math.round(eventCanvas.height * 0.4),
  });
  await settle(250);
  await pressKey(runner, KEYS.tap);
  await hover(runner, {
    x: eventCanvas.centerX,
    y: eventCanvas.y + Math.round(eventCanvas.height * 0.55),
  });
  await settle(250);
  await pressKey(runner, KEYS.event);
  await runner.waitFor(
    "event placement",
    async () => (await readState(runner)).events === before.events + 1,
    Date.now() + 5000,
  );
  const placed = await readState(runner);
  runner.assert(placed.document.dirty === true, "placing an event should mark the chart unsaved");
  runner.assert(
    placed.lastEventInst === 0,
    `Q-R event placement should finish unhooked: ${JSON.stringify(placed)}`,
  );
  runner.assert(
    placed.selection?.focus === "events",
    `event placement must move focus to the event field: ${JSON.stringify(placed.selection)}`,
  );

  await pressKey(runner, KEYS.undo);
  await runner.waitFor(
    "undo event placement",
    async () => (await readState(runner)).events === before.events,
    Date.now() + 5000,
  );
  const undone = await readState(runner);
  runner.assert(
    undone.document.dirty === false,
    "undoing the only event edit should return the chart to its clean baseline",
  );
  await runner.screenshot("experience-event-field");
}

/** Create a workbench script with the real library dialog and enter its flow. */
async function createWorkbenchScript(runner, kind, name) {
  const action = `[data-library-create="${kind}"]`;
  runner.assert(
    Boolean(
      await clickSelector(runner, action, "Boolean(document.querySelector('dialog[open] input'))"),
    ),
    "creation dialog did not open",
  );
  await clickSelector(runner, "dialog[open] input");
  await runner.command("Input.insertText", { text: name });
  await clickSelector(
    runner,
    "dialog[open] .redux-button-solid",
    "!document.querySelector('dialog[open]')",
  );
}

/** Scroll a card control into view and require the pointer action's outcome. */
async function clickWorkbenchControl(runner, selector, check, message) {
  await runner.evaluate(`(() => {
    const control = document.querySelector(${JSON.stringify(selector)});
    control?.scrollIntoView({ block: "nearest", inline: "nearest" });
    return Boolean(control);
  })()`);
  runner.assert(Boolean(await clickSelector(runner, selector, check)), message);
}

/** Verify narrow script list, auto-expanded secondary page, clean create summary, FX formula, preview, drag, and undo. */
export async function experienceScriptWorkbench(runner) {
  await createBlankChart(runner);
  const evalCheck = (expr) => runner.evaluate(expr);
  const card = '[data-editor-card="true"]';
  const closeBtn = `${card} .redux-script-editor-card-footer button:not(.redux-button-solid)`;
  const stepCountExpr =
    "document.querySelectorAll('.redux-script-flow-canvas-surface [data-script-step-id]').length";
  const expandCheck =
    "Boolean(document.querySelector('[data-mode-phase=expanded]') && document.querySelector('[data-script-workbench-view=\"editor\"]'))";
  await clickWorkbenchControl(
    runner,
    "#script-workbench-pane",
    "Boolean(document.querySelector('[data-script-workbench-view=\"list\"] [data-library-create=script]'))",
    "script library did not open in narrow list mode",
  );
  runner.assert(
    !(await evalCheck("Boolean(document.querySelector('.redux-script-flow-scroll'))")),
    "narrow script sidebar must not mount the flow canvas",
  );
  await createWorkbenchScript(runner, "folder", "Workbench test folder");
  await createWorkbenchScript(runner, "script", "Workbench note shift");
  await runner.waitFor("auto-expanded script secondary page", () => evalCheck(expandCheck));
  runner.assert(
    await evalCheck(
      "Boolean(document.querySelector('[data-script-shortcut-slot=\"true\"]') && document.querySelector('[data-script-trigger-slot=\"true\"]') && document.querySelector('[data-script-quick-run=\"true\"]') && document.querySelector('.redux-script-canvas-controls .redux-script-canvas-zoom-readout'))",
    ),
    "secondary page did not render header shortcut/trigger/quick-run and viewport zoom controls",
  );
  await clickWorkbenchControl(
    runner,
    '[data-script-action="create-note"]',
    `Boolean(document.querySelector('${card}'))`,
    "create-note action did not insert a step",
  );
  await clickWorkbenchControl(runner, closeBtn, `!document.querySelector('${card}')`, "close card");
  runner.assert(
    await evalCheck(
      "/Create note as newNote(?![a-z0-9])|创建 音符 记为 newNote(?![a-z0-9])/u.test(document.querySelector('.redux-script-flow-canvas-surface')?.textContent ?? '')",
    ),
    "create-note summary did not render a clean newNote binding",
  );
  await clickWorkbenchControl(
    runner,
    '[data-script-action="update-note"]',
    `document.querySelectorAll('${card}').length === 1 && document.querySelectorAll('${card} .redux-script-assignment-editor').length === 1`,
    "update-note did not open one assignment editor card",
  );

  // Open the Plan-A FX popup, verify Backspace stays in the textarea, and enter a valid formula.
  await clickWorkbenchControl(
    runner,
    `${card} .reduxScriptExpressionFxButton`,
    "document.querySelectorAll('.reduxScriptExpressionFxWindow').length === 1 && Boolean(document.querySelector('.reduxScriptExpressionFxWindow textarea'))",
    "clicking fx did not open one equation popup with a textarea",
  );
  const stepCountBeforeKey = await evalCheck(stepCountExpr);
  await pressKey(runner, KEYS.selectAll);
  await pressKey(runner, KEYS.backspace);
  runner.assert(
    (await evalCheck(stepCountExpr)) === stepCountBeforeKey,
    "Backspace inside the FX popup leaked to the canvas and deleted a step",
  );
  await runner.command("Input.insertText", { text: "clamp(40 * 2 + 20, 0, 100)" });
  await runner.waitFor("valid formula syntax in FX popup", () =>
    evalCheck(
      "!document.querySelector('.reduxScriptExpressionFxWindow .redux-script-expression-error')",
    ),
  );
  await runner.screenshot("experience-script-editor-fx-formula");
  await clickWorkbenchControl(
    runner,
    `${card} .redux-script-editor-card-footer .redux-button-solid`,
    `!document.querySelector('${card}')`,
    "the edited formula step was not applied",
  );
  runner.assert(
    await evalCheck(
      "document.querySelector('.redux-script-diagnostics-toggle .redux-script-status-pill')?.getAttribute('data-has-issues') === 'false'",
    ),
    "applied formula script reported unexpected diagnostics",
  );
  await clickWorkbenchControl(
    runner,
    '[data-script-preview-plan="true"]',
    "Boolean(document.querySelector('.redux-script-workbench-insights [role=\"status\"]'))",
    "detached plan preview did not render a status summary",
  );
  await runner.screenshot("experience-script-editor-plan-preview");
  await clickWorkbenchControl(
    runner,
    '[data-script-back="true"]',
    "!document.querySelector('[data-mode-phase=expanded]') && Boolean(document.querySelector('[data-script-workbench-view=\"list\"]')) && !document.querySelector('.redux-script-flow-scroll')",
    "Back to scripts did not return to the narrow script list",
  );
  await clickWorkbenchControl(
    runner,
    '.redux-script-package-row[role="treeitem"]',
    expandCheck,
    "clicking a script row did not auto-expand back to the secondary page",
  );
  const stepsBeforeDrop = await evalCheck(stepCountExpr);
  const forEachSel = '.redux-script-action-library [data-script-action="forEach"]';
  await evalCheck(`document.querySelector('${forEachSel}')?.scrollIntoView({ block: "center" })`);
  const paletteBounds = await boundsOf(runner, forEachSel);
  const stepBounds = await boundsOf(
    runner,
    ".redux-script-flow-canvas-surface .redux-script-step-surface",
  );
  runner.assert(Boolean(paletteBounds && stepBounds), "palette action or flow step is missing");
  const from = { x: paletteBounds.centerX, y: paletteBounds.centerY };
  const initialTo = { x: stepBounds.centerX, y: stepBounds.y + stepBounds.height + 10 };
  const mid = {
    x: Math.round((from.x + initialTo.x) / 2),
    y: Math.round((from.y + initialTo.y) / 2),
  };
  const mouse = (type, pt, buttons, clickCount) =>
    runner.command("Input.dispatchMouseEvent", {
      type,
      ...pt,
      button: "left",
      buttons,
      clickCount,
    });
  await mouse("mousePressed", from, 1, 1);
  await mouse("mouseMoved", mid, 1, 0);
  const dropBounds = await boundsOf(
    runner,
    ".redux-script-flow-canvas-surface [data-script-drop-slot].is-dragging",
  );
  const to = dropBounds ? { x: dropBounds.centerX, y: dropBounds.centerY } : initialTo;
  await mouse("mouseMoved", to, 1, 0);
  await runner.waitFor(
    "palette drag ghost and slot",
    () =>
      evalCheck(
        "Boolean(document.querySelector('[data-script-drag-ghost]') && document.querySelector('[data-script-drop-slot].is-drag-target'))",
      ),
    Date.now() + 4000,
  );
  await runner.screenshot("experience-script-editor-palette-drag-ghost");
  await mouse("mouseReleased", to, 0, 1);
  await runner.waitFor("palette step inserted into flow", () =>
    evalCheck(`${stepCountExpr} > ${stepsBeforeDrop}`),
  );
  await runner.screenshot("experience-script-editor-palette-drop");
  if (await evalCheck(`Boolean(document.querySelector('${card}'))`)) {
    await clickWorkbenchControl(runner, closeBtn, `!document.querySelector('${card}')`, "close");
  }
  await clickSelector(runner, ".redux-script-flow-scroll");
  await pressKey(runner, KEYS.undo);
  await runner.waitFor("script-local undo restores step count", () =>
    evalCheck(`${stepCountExpr} === ${stepsBeforeDrop}`),
  );
}

/**
 * Settings journey: open the window from the home screen, navigate, toggle a
 * real setting checkbox, close and reopen, and confirm the value persisted.
 */
export async function experienceSettingsWindow(runner) {
  const opened = await clickSelector(
    runner,
    ".redux-welcome-settings",
    "Boolean(document.querySelector('dialog.redux-settings[open]'))",
  );
  runner.assert(Boolean(opened), "the home settings button did not open the settings window");
  await runner.waitFor("settings pages ready", () =>
    runner.evaluate(`(() => {
        const sections = [...document.querySelectorAll('dialog.redux-settings[open] [data-settings-section]')];
        return sections.length > 0 && sections.every((section) => section.dataset.settingsReady === 'true');
      })()`),
  );
  const categories = await runner.evaluate(
    "document.querySelectorAll('dialog.redux-settings[open] .redux-settings-nav-item[data-category]').length",
  );
  runner.assert(categories >= 8, `the settings rail lost categories: ${categories}`);

  const filesCategory = `document.querySelector('dialog.redux-settings[open] .redux-settings-nav-item[data-category="files"]')`;
  // Navigate to the file and data page through its rail item.
  await clickExpression(
    runner,
    filesCategory,
    `${filesCategory}?.getAttribute('aria-current') === 'true'`,
  );
  runner.assert(
    (await runner.evaluate(`${filesCategory}?.getAttribute('aria-current')`)) === "true",
    "clicking a settings category did not mark it current",
  );

  // Bring the setting into view and toggle it with a real pointer click.
  const autosaveToggle = "dialog.redux-settings[open] #autosave-enabled";
  await runner.evaluate(`(() => {
    const input = document.querySelector('${autosaveToggle}');
    input?.scrollIntoView({ block: 'center' });
    return Boolean(input);
  })()`);
  await settle(400);
  const toggle = await boundsOf(runner, autosaveToggle);
  runner.assert(Boolean(toggle), "the autosave setting is missing from the files page");
  const before = await runner.evaluate(`document.querySelector('${autosaveToggle}').checked`);
  await clickPoint(runner, { x: toggle.centerX, y: toggle.centerY });
  await runner.waitFor("toggle setting", () =>
    runner.evaluate(`document.querySelector('${autosaveToggle}').checked !== ${before}`),
  );
  const after = await runner.evaluate(`document.querySelector('${autosaveToggle}').checked`);
  runner.assert(
    (await runner.evaluate("window.redux.values.byId.get('autosave-enabled')")) === after,
    "the settings checkbox and the stored value disagree",
  );
  await runner.screenshot("experience-settings-window-open");

  // Close through the heading's close button; the dialog must leave the top layer.
  const closeButton = `document.querySelector('dialog.redux-settings[open] .redux-settings-heading button')`;
  const closed = await clickExpression(
    runner,
    closeButton,
    "!document.querySelector('dialog.redux-settings[open]')",
  );
  runner.assert(Boolean(closed), "the settings heading has no working close button");
  await runner.waitFor("settings closed", () =>
    runner.evaluate("!document.querySelector('dialog.redux-settings[open]')"),
  );

  // Reopening shows the persisted value, then the journey restores the default.
  await clickSelector(
    runner,
    ".redux-welcome-settings",
    "Boolean(document.querySelector('dialog.redux-settings[open]'))",
  );
  await runner.waitFor("settings reopened", () =>
    runner.evaluate("Boolean(document.querySelector('dialog.redux-settings[open]'))"),
  );
  await clickExpression(
    runner,
    filesCategory,
    `${filesCategory}?.getAttribute('aria-current') === 'true'`,
  );
  await runner.waitFor("settings value persisted", () =>
    runner.evaluate(`document.querySelector('${autosaveToggle}')?.checked === ${after}`),
  );
  await runner.evaluate(`(() => {
    const input = document.querySelector('${autosaveToggle}');
    input?.scrollIntoView({ block: 'center' });
    return Boolean(input);
  })()`);
  await settle(300);
  const restore = await boundsOf(runner, autosaveToggle);
  await clickPoint(runner, { x: restore.centerX, y: restore.centerY });
  await runner.waitFor("restore setting", () =>
    runner.evaluate(`document.querySelector('${autosaveToggle}').checked === ${before}`),
  );
  await clickExpression(
    runner,
    closeButton,
    "!document.querySelector('dialog.redux-settings[open]')",
  );
  await runner.screenshot("experience-settings-window");
}

/** Experience journeys start on the home screen instead of a startup chart. */
for (const journey of [
  experienceFirstChart,
  experienceEventField,
  experienceScriptWorkbench,
  experienceSettingsWindow,
]) {
  journey.startsAtHome = true;
}
