/**
 * Full editing workflow journey: open a real chart and drive the authoring
 * pipeline through judge lines, notes, events, layers, selection, marquee
 * selection, batch editing, multi-line editing, cloning, curve notes, and
 * curve-trajectory generation using real window input.
 */
import { readFileSync } from "node:fs";
import { ensureFixtures } from "./fixtures.mjs";
import {
  KEYS,
  beatValue,
  boundsOf,
  boundsOfExpression,
  clickExpression,
  clickPoint,
  clickSelector,
  focusNotesCanvas,
  hover,
  openLineList,
  placeNote,
  pressKey,
  selectDrawnNote,
  settle,
  shiftClickPoint,
  zoomTimeline,
} from "./experienceJourneys.mjs";

const ENTER = { key: "Enter", code: "Enter", keyCode: 13, modifiers: 0 };
const TAB = { key: "Tab", code: "Tab", keyCode: 9, modifiers: 0 };
const CTRL_A = { key: "a", code: "KeyA", keyCode: 65, modifiers: 2 };
const BACKSPACE = { key: "Backspace", code: "Backspace", keyCode: 8, modifiers: 0 };
const KEY_J = { key: "j", code: "KeyJ", keyCode: 74, modifiers: 0 };

/** Read the document, chart collections, and current selection through the API. */
async function readEditor(runner) {
  return runner.evaluate(`(async () => {
    const doc = (await window.redux.document.state()).value;
    const [lines, notes, events, selection] = await Promise.all([
      window.redux.chart.read("lines"),
      window.redux.chart.read("notes"),
      window.redux.chart.read("events"),
      window.redux.selection.state(),
    ]);
    return {
      document: {
        status: doc.status,
        name: doc.name,
        dirty: doc.dirty,
        format: doc.format,
      },
      lines: lines.ok ? lines.value : null,
      notes: notes.ok ? notes.value : null,
      events: events.ok ? events.value : null,
      selection: selection.ok ? selection.value : null,
      title: document.title,
    };
  })()`);
}

/** Notes belonging to one judge line, whether the payload names it by index or id. */
function notesOnLine(state, lineIndex) {
  const lineId = state.lines?.[lineIndex]?.id;
  return (state.notes ?? []).filter(
    (entry) => entry.lineIndex === lineIndex || (lineId && entry.lineId === lineId),
  );
}

/** Events belonging to one judge line and layer. */
function eventsOnLine(state, lineIndex, layer = undefined) {
  const lineId = state.lines?.[lineIndex]?.id;
  return (state.events ?? []).filter(
    (entry) =>
      (entry.lineIndex === lineIndex || (lineId && entry.lineId === lineId)) &&
      (layer === undefined || entry.layer === layer),
  );
}

/** Open a sidebar inspector pane and wait for its panel to be visible. */
async function openPane(runner, pane, marker) {
  await clickSelector(
    runner,
    `.sidebar [data-pane="${pane}"]`,
    `Boolean(document.querySelector('#inspector [data-panel="${pane}"]:not([hidden])${marker ? ` ${marker}` : ""}'))`,
  );
  await runner.waitFor(
    `inspector pane ${pane}`,
    () =>
      runner.evaluate(
        `Boolean(document.querySelector('#inspector [data-panel="${pane}"]:not([hidden])${marker ? ` ${marker}` : ""}'))`,
      ),
    Date.now() + 5000,
  );
}

/** Type into the element at the resolved bounds and optionally commit it. */
async function typeIntoBounds(runner, bounds, text, commit) {
  await clickPoint(runner, { x: bounds.centerX, y: bounds.centerY });
  await pressKey(runner, CTRL_A);
  await pressKey(runner, BACKSPACE);
  await runner.command("Input.insertText", { text });
  await settle(80);
  if (commit === "Enter") {
    await pressKey(runner, ENTER);
  } else if (commit === "Tab") {
    await pressKey(runner, TAB);
  } else if (commit === "Blur") {
    await runner.evaluate(
      "document.activeElement instanceof HTMLElement && document.activeElement.blur(); true",
    );
  }
  await settle(160);
}

/** Replace an input's text through real keyboard input and optionally commit it. */
async function replaceText(runner, selector, text, commit = "Tab") {
  await replaceTextExpression(
    runner,
    `document.querySelector(${JSON.stringify(selector)})`,
    text,
    commit,
  );
}

/** Replace the text of an input located by an element expression. */
async function replaceTextExpression(runner, expression, text, commit = "Tab") {
  const found = await runner.evaluate(
    `(() => {
      const element = ${expression};
      if (!element) return false;
      element.scrollIntoView({ block: "center", inline: "nearest" });
      return true;
    })()`,
  );
  runner.assert(Boolean(found), `input not found by expression: ${expression}`);
  await settle(120);
  const bounds = await boundsOfExpression(runner, expression);
  runner.assert(Boolean(bounds), `input not found by expression: ${expression}`);
  await typeIntoBounds(runner, bounds, text, commit);
}

/** Replace the nth input under one form root. */
async function replaceNthInput(runner, rootSelector, index, text, commit = "Tab") {
  await replaceTextExpression(
    runner,
    `document.querySelectorAll(${JSON.stringify(`${rootSelector} input`)})[${index}]`,
    text,
    commit,
  );
}

/** Set both batch bounds to one constant and commit the preview. */
async function applyBatchPosition(runner, value) {
  const pane = '#inspector [data-panel="multi"]:not([hidden]) .multi-edit-face:not([hidden])';
  await replaceText(runner, `${pane} [data-control="lower"] input`, value, "Blur");
  await replaceText(runner, `${pane} [data-control="upper"] input`, value, "Blur");
  await clickSelector(runner, `${pane} .batch-apply button`);
}

/** Click one radio option by its zero-based position in a Segmented control. */
async function clickNthRadio(runner, groupSelector, index) {
  await clickExpression(
    runner,
    `document.querySelectorAll(${JSON.stringify(`${groupSelector} button[role="radio"]`)})[${index}]`,
    `document.querySelectorAll(${JSON.stringify(`${groupSelector} button[role="radio"]`)})[${index}]?.getAttribute("aria-checked") === "true"`,
  );
}

/** Scroll a control into view, then click it through real pointer input. */
async function clickScrolledSelector(runner, selector, check) {
  const expression = `document.querySelector(${JSON.stringify(selector)})`;
  const found = await runner.evaluate(
    `(() => {
      const element = ${expression};
      if (!element) return false;
      element.scrollIntoView({ block: "center", inline: "nearest" });
      return true;
    })()`,
  );
  runner.assert(Boolean(found), `control not found: ${selector}`);
  await settle(150);
  await clickExpression(runner, expression, check);
}

/** Set all three BeatField parts through real typing, then commit with Enter. */
async function setBeatField(runner, selector, parts) {
  const partCount = await runner.evaluate(
    `document.querySelectorAll(${JSON.stringify(`${selector} input[data-beat-part]`)}).length`,
  );
  runner.assert(partCount === 3, `beat field ${selector} should have three parts`);
  for (let index = 0; index < 3; index += 1) {
    await replaceText(
      runner,
      `${selector} input[data-beat-part="${index}"]`,
      String(parts[index]),
      "none",
    );
  }
  await pressKey(runner, ENTER);
  await settle(160);
  await pressKey(runner, TAB);
  await settle(160);
}

/** Click one option in a Segmented control by its visible label. */
async function clickSegmented(runner, groupSelector, label) {
  const clicked = await clickExpression(
    runner,
    `[...document.querySelectorAll(${JSON.stringify(`${groupSelector} button[role="radio"]`)})].find((button) => button.textContent.trim() === ${JSON.stringify(label)})`,
    `(() => {
      const button = [...document.querySelectorAll(${JSON.stringify(`${groupSelector} button[role="radio"]`)})].find((entry) => entry.textContent.trim() === ${JSON.stringify(label)});
      return button?.getAttribute("aria-checked") === "true";
    })()`,
  );
  runner.assert(Boolean(clicked), `could not select segmented option ${label} in ${groupSelector}`);
}

/** Open the smoke chart fixture through the document byte-loading boundary. */
async function openFixture(runner) {
  const paths = ensureFixtures();
  const bytes = readFileSync(paths.json).toString("base64");
  const fixtureName = `smoke-${process.pid}-${Date.now()}.json`;
  // Let the home surface finish its first paint before the document opens.
  await settle(600);
  let opened = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      opened = await runner.callFunction(
        `async function(base64, name) {
          const binary = atob(base64);
          const data = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index += 1) {
            data[index] = binary.charCodeAt(index);
          }
          return await window.redux.document.openBytes(data, {
            name,
            replace: "discard",
          });
        }`,
        [bytes, fixtureName],
      );
      if (opened?.ok) {
        break;
      }
    } catch (error) {
      opened = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    await settle(750);
  }
  runner.assert(opened?.ok === true, `fixture chart open failed: ${JSON.stringify(opened)}`);
  await runner.waitFor("fixture chart loading", () =>
    runner.evaluate(`(async () => {
      const state = (await window.redux.document.state()).value;
      return (
        state.status === "open" &&
        !document.querySelector("dialog.redux-chart-loading[open]") &&
        !document.querySelector(".redux-modal-scrim") &&
        Boolean(document.querySelector("#notes"))
      );
    })()`),
  );
  await runner.waitFor(
    "fixture chart data",
    async () => {
      const state = await readEditor(runner);
      return state.lines?.length === 3 && state.notes?.length === 6;
    },
    Date.now() + 10000,
  );
  const state = await readEditor(runner);
  runner.assert(state.lines?.length === 3, "the fixture should load three judge lines");
  runner.assert(state.notes?.length === 6, "the fixture should load its six notes");
  runner.screenshot("workflow-01-fixture-open");
  return state;
}

/** Place a note, retrying a dropped key press with fresh canvas focus, and verify its line. */
async function placeNoteUntil(
  runner,
  canvas,
  fraction,
  descriptor,
  xFraction,
  lineIndex,
  expected,
) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) {
      await clickPoint(runner, {
        x: canvas.x + 8,
        y: canvas.y + Math.round(canvas.height * 0.08),
      });
      await settle(150);
    }
    const point = await placeNote(runner, canvas, fraction, descriptor, xFraction);
    try {
      await runner.waitFor(
        `authored note ${expected}`,
        async () => notesOnLine(await readEditor(runner), lineIndex).length === expected,
        Date.now() + 1200,
      );
      return point;
    } catch (error) {
      lastError = error;
    }
  }
  const state = await readEditor(runner);
  throw new Error(
    `note placement ${expected} failed: ${lastError instanceof Error ? lastError.message : String(lastError)}; ` +
      `line=${lineIndex} notes=${notesOnLine(state, lineIndex).length} total=${state.notes?.length} ` +
      `selection=${JSON.stringify(state.selection)}`,
  );
}

/** Add a judge line through the line tree, rename it, and edit its fields. */
async function addAndEditLine(runner) {
  await openLineList(runner);
  await clickExpression(
    runner,
    `document.querySelector(".line-tree-footer button")`,
    `Boolean(document.querySelector('.redux-popconfirm[data-state="open"] input'))`,
  );
  await replaceText(runner, ".redux-popconfirm input", "E2E Line", "none");
  await clickSelector(runner, ".redux-popconfirm-actions button:last-child");
  await runner.waitFor(
    "judge line added",
    async () => (await readEditor(runner)).lines?.length === 4,
    Date.now() + 5000,
  );
  await openLineList(runner);
  await clickSelector(
    runner,
    '.line-tree [data-line-index="3"]',
    `document.querySelector('.line-panel')?.dataset.view === "properties" && Boolean(document.querySelector('#line-field-name'))`,
  );
  await runner.waitFor("new line inspector", () =>
    runner.evaluate("document.querySelector('#line-field-name')?.value === 'E2E Line'"),
  );
  await replaceText(runner, "#line-field-name", "E2E Judge Line", "Blur");
  await runner.waitFor(
    "judge line renamed",
    async () => (await readEditor(runner)).lines?.[3]?.Name === "E2E Judge Line",
    Date.now() + 5000,
  );
  await replaceText(runner, "#line-field-bpm-factor", "1.5", "Blur");
  await runner.waitFor(
    "judge line bpmfactor edited",
    async () => Number((await readEditor(runner)).lines?.[3]?.bpmfactor) === 1.5,
    Date.now() + 5000,
  );
  await runner.screenshot("workflow-02-line-edited");
}

/** Place notes on the active line, edit one through the inspector, then marquee and batch edit. */
async function editNotesAndBatch(runner) {
  const notesCanvas = await boundsOf(runner, "#notes");
  runner.assert(Boolean(notesCanvas), "the notes timeline canvas is missing");
  await focusNotesCanvas(runner, notesCanvas);
  const noteA = await placeNoteUntil(runner, notesCanvas, 0.3, KEYS.tap, 0.3, 3, 1);
  await placeNoteUntil(runner, notesCanvas, 0.62, KEYS.tap, 0.7, 3, 2);
  const placed = await readEditor(runner);
  runner.assert(placed.selection?.focus === "notes", "placing a note should focus notes");
  runner.assert(
    placed.selection?.notes?.length === 1,
    `placing a note should select it: ${JSON.stringify(placed.selection)}`,
  );

  // Click the first authored note body to verify direct selection.
  await selectDrawnNote(runner, noteA);
  await runner.waitFor("note inspector visible", () =>
    runner.evaluate(
      `Boolean(document.querySelector('#inspector [data-panel="notes"]:not([hidden]) [data-inspector-field="positionX"]'))`,
    ),
  );
  await replaceText(
    runner,
    '#inspector [data-panel="notes"]:not([hidden]) [data-inspector-field="positionX"]',
    "25",
    "Blur",
  );
  await runner.waitFor(
    "note positionX edited",
    async () =>
      notesOnLine(await readEditor(runner), 3).some((entry) => Number(entry.note.positionX) === 25),
    Date.now() + 5000,
  );

  await runner.screenshot("workflow-03-note-selected");

  // The active line only carries the two authored notes, so a canvas-sized
  // marquee is stable across timeline snapping and scroll offsets.
  const marqueeCanvas = (await boundsOf(runner, "#notes")) ?? notesCanvas;
  const marqueeStart = {
    x: marqueeCanvas.x + 24,
    y: marqueeCanvas.y + 24,
  };
  const marqueeEnd = {
    x: marqueeCanvas.x + marqueeCanvas.width - 24,
    y: marqueeCanvas.y + marqueeCanvas.height - 24,
  };
  await shiftClickPoint(runner, marqueeStart);
  await shiftClickPoint(runner, marqueeEnd);
  await runner.waitFor(
    "marquee note selection",
    async () => (await readEditor(runner)).selection?.notes?.length === 2,
    Date.now() + 5000,
  );
  await runner.waitFor("multi-edit inspector opened", () =>
    runner.evaluate(
      `Boolean(document.querySelector('#inspector [data-panel="multi"]:not([hidden]) .multi-edit-face:not([hidden]) .multi-edit-form'))`,
    ),
  );
  const beforeBatch = notesOnLine(await readEditor(runner), 3)
    .map((entry) => Number(entry.note.positionX))
    .sort((left, right) => left - right);
  await applyBatchPosition(runner, "10");
  await runner.waitFor(
    "batch note edit applied",
    async () => {
      const values = notesOnLine(await readEditor(runner), 3)
        .map((entry) => Number(entry.note.positionX))
        .sort((left, right) => left - right);
      return (
        values.length === beforeBatch.length &&
        values.every((value, index) => value === beforeBatch[index] + 10)
      );
    },
    Date.now() + 5000,
  );
  await runner.screenshot("workflow-04-batch-edited");
}

/** Place an event, edit its value through the inspector, and switch event layers. */
async function editEventsAndLayers(runner) {
  const eventsCanvas = await boundsOf(runner, "#events");
  runner.assert(Boolean(eventsCanvas), "the events timeline canvas is missing");
  await zoomTimeline(runner, { x: eventsCanvas.centerX, y: eventsCanvas.centerY }, "out");
  const before = await readEditor(runner);
  const beforeCount = eventsOnLine(before, 3, 0).length;
  // A click focuses the events surface so the placement keys target it.
  await clickPoint(runner, {
    x: eventsCanvas.centerX,
    y: eventsCanvas.y + Math.round(eventsCanvas.height * 0.1),
  });
  await settle(200);
  await hover(runner, {
    x: eventsCanvas.centerX,
    y: eventsCanvas.y + Math.round(eventsCanvas.height * 0.12),
  });
  await settle(200);
  await pressKey(runner, KEYS.tap);
  await hover(runner, {
    x: eventsCanvas.centerX,
    y: eventsCanvas.y + Math.round(eventsCanvas.height * 0.22),
  });
  await settle(200);
  await pressKey(runner, KEYS.event);
  await runner.waitFor(
    "event placement",
    async () => eventsOnLine(await readEditor(runner), 3, 0).length === beforeCount + 1,
    Date.now() + 5000,
  );
  const placed = await readEditor(runner);
  runner.assert(
    placed.selection?.focus === "events",
    `event placement should focus events: ${JSON.stringify(placed.selection)}`,
  );
  await runner.waitFor("event inspector visible", () =>
    runner.evaluate(
      `Boolean(document.querySelector('#inspector [data-panel="events"]:not([hidden]) [data-inspector-field="start"]'))`,
    ),
  );
  await replaceText(
    runner,
    '#inspector [data-panel="events"]:not([hidden]) [data-inspector-field="start"]',
    "42",
    "Enter",
  );
  await runner.waitFor(
    "event start edited",
    async () =>
      eventsOnLine(await readEditor(runner), 3, 0).some(
        (entry) => Number(entry.event.start) === 42,
      ),
    Date.now() + 5000,
  );
  await replaceText(
    runner,
    '#inspector [data-panel="events"]:not([hidden]) [data-inspector-field="end"]',
    "84",
    "Enter",
  );
  await runner.waitFor(
    "event end edited",
    async () =>
      eventsOnLine(await readEditor(runner), 3, 0).some(
        (entry) => Number(entry.event.start) === 42 && Number(entry.event.end) === 84,
      ),
    Date.now() + 5000,
  );

  // Switch the event layer through the visible layer control and place an event there.
  await clickExpression(
    runner,
    `[...document.querySelectorAll(".layer-buttons button")].find((button) => button.textContent.trim() === "1")`,
    `[...document.querySelectorAll(".layer-buttons button")].find((button) => button.textContent.trim() === "1")?.getAttribute("aria-checked") === "true"`,
  );
  const beforeLayer = eventsOnLine(await readEditor(runner), 3, 1).length;
  await clickPoint(runner, {
    x: eventsCanvas.centerX,
    y: eventsCanvas.y + Math.round(eventsCanvas.height * 0.1),
  });
  await settle(200);
  await hover(runner, {
    x: eventsCanvas.centerX,
    y: eventsCanvas.y + Math.round(eventsCanvas.height * 0.16),
  });
  await settle(200);
  await pressKey(runner, KEYS.tap);
  await hover(runner, {
    x: eventsCanvas.centerX,
    y: eventsCanvas.y + Math.round(eventsCanvas.height * 0.28),
  });
  await settle(200);
  await pressKey(runner, KEYS.event);
  await runner.waitFor(
    "layer 1 event placement",
    async () => eventsOnLine(await readEditor(runner), 3, 1).length === beforeLayer + 1,
    Date.now() + 5000,
  );
  await clickSegmented(runner, ".layer-buttons", "0");
  await runner.screenshot("workflow-05-events-edited");
}

/** Enter multi-line editing, batch-edit notes across lines, switch fields, and leave. */
async function editMultipleLines(runner) {
  const notesCanvas = await boundsOf(runner, "#notes");
  runner.assert(
    Boolean(notesCanvas),
    "the notes timeline canvas is missing for multi-line editing",
  );
  await clickPoint(runner, {
    x: notesCanvas.centerX,
    y: notesCanvas.y + Math.round(notesCanvas.height * 0.08),
  });
  await settle(200);
  await pressKey(runner, KEY_J);
  await runner.waitFor("multi-line inspector", () =>
    runner.evaluate(
      `Boolean(document.querySelector('#inspector [data-panel="multi-line"]:not([hidden]) [data-multi-line-lines="true"]'))`,
    ),
  );
  await replaceText(runner, '[data-multi-line-lines="true"]', "1-3", "Enter");
  await runner.waitFor("three lines selected", () =>
    runner.evaluate(`(() => {
      const rows = [...document.querySelectorAll("[data-multi-line-line-list] [data-line-index]")];
      return [1, 2, 3].every((index) =>
        rows.find((row) => row.dataset.lineIndex === String(index))?.getAttribute("aria-pressed") === "true",
      );
    })()`),
  );
  await clickNthRadio(runner, ".multi-line-mode-field", 0);
  await settle(200);
  const beforeState = await readEditor(runner);
  const beforePositions = new Map(
    (beforeState.notes ?? []).map((entry) => [
      `${entry.lineIndex}:${entry.index}`,
      Number(entry.note.positionX),
    ]),
  );
  const multiCanvas = (await boundsOf(runner, "#notes")) ?? notesCanvas;
  await shiftClickPoint(runner, {
    x: multiCanvas.x + 24,
    y: multiCanvas.y + 24,
  });
  await shiftClickPoint(runner, {
    x: multiCanvas.x + multiCanvas.width - 24,
    y: multiCanvas.y + multiCanvas.height - 24,
  });
  await runner.waitFor(
    "multi-line note selection",
    async () => ((await readEditor(runner)).selection?.notes?.length ?? 0) >= 2,
    Date.now() + 5000,
  );
  await runner.waitFor("multi-edit inspector in multi-line", () =>
    runner.evaluate(
      `Boolean(document.querySelector('#inspector [data-panel="multi"]:not([hidden]) .multi-edit-face:not([hidden]) .multi-edit-form'))`,
    ),
  );
  await applyBatchPosition(runner, "2");
  await runner.waitFor(
    "multi-line batch applied across lines",
    async () => {
      const state = await readEditor(runner);
      let changed = 0;
      const changedLines = new Set();
      for (const entry of state.notes ?? []) {
        const before = beforePositions.get(`${entry.lineIndex}:${entry.index}`);
        if (before !== undefined && Number(entry.note.positionX) !== before) {
          changed += 1;
          changedLines.add(entry.lineIndex);
        }
      }
      return changed >= 2 && changedLines.size >= 2;
    },
    Date.now() + 5000,
  );
  await runner.screenshot("workflow-06-multi-line");

  // A batch commit routes the Inspector back to the selection; re-enter
  // multi-line editing to exercise the field switch as a second pass.
  await openPane(runner, "multi-line", ".multi-line-mode-field");
  await clickNthRadio(runner, ".multi-line-mode-field", 1);
  await runner.waitFor("multi-line events mode", () =>
    runner.evaluate(
      "(async () => (await window.redux.selection.state()).value.focus === 'events')()",
    ),
  );
  await clickNthRadio(runner, ".multi-line-mode-field", 0);
  await runner.waitFor("multi-line notes mode", () =>
    runner.evaluate(
      "(async () => (await window.redux.selection.state()).value.focus === 'notes')()",
    ),
  );
  // Switching to a single-line Inspector pane closes the multi-line surface and
  // returns the timeline to ordinary single-line editing.
  await openLineList(runner);
  await clickSelector(
    runner,
    '.line-tree [data-line-index="3"]',
    `document.querySelector('.line-tree [data-line-index="3"]')?.getAttribute('aria-current') === 'true'`,
  );
  await runner.waitFor("events timeline restored", async () =>
    Boolean(await boundsOf(runner, "#events")),
  );
}

/** Select many events by marquee and apply the event clone tool to another line. */
async function cloneEvents(runner) {
  const eventsCanvas = await boundsOf(runner, "#events");
  runner.assert(Boolean(eventsCanvas), "the events timeline canvas is missing for clone");
  await clickSegmented(runner, ".layer-buttons", "0");
  await runner.waitFor("base event layer active", () =>
    runner.evaluate(
      "(async () => (await window.redux.selection.state()).value.eventLayer === 0)()",
    ),
  );
  await clickPoint(runner, {
    x: eventsCanvas.centerX,
    y: eventsCanvas.y + Math.round(eventsCanvas.height * 0.08),
  });
  await settle(200);
  await shiftClickPoint(runner, {
    x: eventsCanvas.x + 24,
    y: eventsCanvas.y + 24,
  });
  await shiftClickPoint(runner, {
    x: eventsCanvas.x + eventsCanvas.width - 24,
    // Keep clear of the layer-button strip over the bottom of the event field.
    y: eventsCanvas.y + Math.round(eventsCanvas.height * 0.4),
  });
  await runner.waitFor(
    "event marquee selection",
    async () => ((await readEditor(runner)).selection?.events?.length ?? 0) >= 1,
    Date.now() + 5000,
  );
  await runner.waitFor("multi-edit event inspector", () =>
    runner.evaluate(
      `Boolean(document.querySelector('#inspector [data-panel="multi"]:not([hidden]) .multi-edit-mode'))`,
    ),
  );
  await clickNthRadio(runner, ".multi-edit-mode", 1);
  await runner.waitFor("clone form visible", () =>
    runner.evaluate(
      `Boolean(document.querySelector('#inspector [data-panel="multi"]:not([hidden]) .multi-edit-face:not([hidden]) .batch-clone-form'))`,
    ),
  );
  const beforeClone = eventsOnLine(await readEditor(runner), 2, 0).length;
  const cloneRoot =
    '#inspector [data-panel="multi"]:not([hidden]) .multi-edit-face:not([hidden]) .batch-clone-form';
  await replaceNthInput(runner, cloneRoot, 0, "2", "Blur");
  await replaceNthInput(runner, cloneRoot, 1, "16", "Blur");
  const applySelector = `${cloneRoot} .batch-apply button:last-child`;
  await runner.waitFor("clone preview ready", () =>
    runner.evaluate(`document.querySelector(${JSON.stringify(applySelector)})?.disabled === false`),
  );
  await clickSelector(runner, applySelector);
  await runner.waitFor(
    "cloned events land on target line",
    async () => eventsOnLine(await readEditor(runner), 2, 0).length > beforeClone,
    Date.now() + 5000,
  );
  await runner.screenshot("workflow-07-cloned-events");
}

/** Fill a curved run of notes on the empty fixture line through the curve pane. */
async function generateCurveNotes(runner) {
  await openLineList(runner);
  await clickSelector(
    runner,
    '.line-tree [data-line-index="2"]',
    `document.querySelector('.line-tree [data-line-index="2"]')?.getAttribute('aria-current') === 'true'`,
  );
  await openPane(runner, "curve", ".curve-actions");
  const panel = '#inspector [data-panel="curve"]:not([hidden])';
  await runner.waitFor("curve note fields", () =>
    runner.evaluate(
      `Boolean(document.querySelector('${panel} [data-control="startTime"] input[data-beat-part]'))`,
    ),
  );
  // Move the end first because the start field refuses a beat after the end.
  await setBeatField(runner, `${panel} [data-control="endTime"]`, [10, 0, 1]);
  await setBeatField(runner, `${panel} [data-control="startTime"]`, [8, 0, 1]);
  await replaceText(runner, `${panel} [data-control="startX"] input`, "-120", "Blur");
  await replaceText(runner, `${panel} [data-control="endX"] input`, "120", "Blur");
  await replaceText(runner, `${panel} [data-control="density"] input`, "4", "Blur");
  const before = notesOnLine(await readEditor(runner), 2).length;
  await clickScrolledSelector(runner, `${panel} .curve-actions button`);
  await runner.waitFor(
    "curve notes generated",
    async () => {
      const notes = notesOnLine(await readEditor(runner), 2);
      return (
        notes.length >= before + 2 && notes.some((entry) => beatValue(entry.note.startTime) >= 8)
      );
    },
    Date.now() + 5000,
  );
  await runner.screenshot("workflow-08-curve-notes");
}

/** Generate a curve trajectory from a parametric equation on the event layer. */
async function generateCurveTrajectory(runner) {
  await openLineList(runner);
  await clickSelector(
    runner,
    '.line-tree [data-line-index="1"]',
    `document.querySelector('.line-tree [data-line-index="1"]')?.getAttribute('aria-current') === 'true'`,
  );
  await openPane(runner, "curve-preview", ".curve-inspector");
  const panel = '#inspector [data-panel="curve-preview"]:not([hidden])';
  await clickNthRadio(runner, ".curve-mode-toggle", 1);
  await runner.waitFor("trajectory equation mode", () =>
    runner.evaluate(
      `document.querySelector('${panel} .curve-inspector')?.dataset.mode === "equation"`,
    ),
  );
  await replaceText(runner, `${panel} .curve-equation-x`, "t * 100", "Blur");
  await replaceText(runner, `${panel} .curve-equation-y`, "t * 60", "Blur");
  await setBeatField(runner, `${panel} [data-inspector-field="curveEndBeat"]`, [4, 0, 1]);
  await setBeatField(runner, `${panel} [data-inspector-field="curveStartBeat"]`, [2, 0, 1]);
  await runner.waitFor(
    "trajectory draft ready",
    () =>
      runner.evaluate(`(() => {
        const button = document.querySelector('${panel} .curve-generate');
        return Boolean(button) && button.getAttribute("data-validation-state") !== "incomplete";
      })()`),
    Date.now() + 8000,
  );
  const before = eventsOnLine(await readEditor(runner), 1, 0).length;
  await clickScrolledSelector(runner, `${panel} .curve-generate`);
  await runner.waitFor(
    "trajectory events generated",
    async () => {
      const events = eventsOnLine(await readEditor(runner), 1, 0);
      return (
        events.length > before &&
        events.some(
          (entry) =>
            beatValue(entry.event.startTime) >= 1.9 && beatValue(entry.event.endTime) <= 4.1,
        )
      );
    },
    Date.now() + 5000,
  );
  await runner.screenshot("workflow-09-curve-trajectory");
}

/** Complete editing workflow entry used by the smoke registry. */
export async function experienceEditingWorkflow(runner) {
  await openFixture(runner);
  await addAndEditLine(runner);
  await editNotesAndBatch(runner);
  await editEventsAndLayers(runner);
  await editMultipleLines(runner);
  await cloneEvents(runner);
  await generateCurveNotes(runner);
  await generateCurveTrajectory(runner);
}

experienceEditingWorkflow.startsAtHome = true;
