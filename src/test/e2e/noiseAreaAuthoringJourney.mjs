/** Independent end-to-end journey for native noise-area creation and transforms. */

import { createCanonical } from "./journeySupport.mjs";
import {
  boundsOf,
  clickPoint,
  clickExpression,
  clickSelector,
  dragPoint,
  openLineList,
  pressKey,
  settle,
} from "./experienceJourneys.mjs";

const CTRL_A = { key: "a", code: "KeyA", keyCode: 65, modifiers: 2 };
const BACKSPACE = { key: "Backspace", code: "Backspace", keyCode: 8, modifiers: 0 };

/** Read native noise areas through the same public chart boundary as the app. */
async function readBlockAreas(runner) {
  const result = await runner.callApi('window.redux.chart.read("blockAreas")');
  runner.assert(result.ok === true, `block-area read failed: ${JSON.stringify(result)}`);
  return result.value;
}

/** Replace an input value through real pointer and keyboard input, then blur it. */
async function replaceInput(runner, selector, value) {
  const bounds = await boundsOf(runner, selector);
  runner.assert(Boolean(bounds), `input not found: ${selector}`);
  await clickPoint(runner, { x: bounds.centerX, y: bounds.centerY });
  await pressKey(runner, CTRL_A);
  await pressKey(runner, BACKSPACE);
  await runner.command("Input.insertText", { text: value });
  await runner.evaluate(
    "document.activeElement instanceof HTMLElement && document.activeElement.blur(); true",
  );
  await settle(180);
}

/** Add one native noise area through the visible chart-element face. */
async function addNoiseArea(runner) {
  await openLineList(runner);
  // Chart elements now have separate list faces: switch to the noise-area face
  // first, then use its direct create action. Keep the journey on the visible
  // product path instead of reaching into the chart API.
  await clickSelector(
    runner,
    '.line-panel-element-kind [role="radio"]:nth-of-type(2)',
    `Boolean(document.querySelector('.line-element-tree--noise'))`,
  );
  await clickExpression(
    runner,
    `[...document.querySelectorAll('.line-element-tree--noise .redux-footer-actions button')].find((button) => /^(Add noise area|新增噪域)$/u.test(button.getAttribute('aria-label') ?? ''))`,
    `Boolean(document.querySelector('.noise-area-row[data-noise-area-key]'))`,
  );
  await runner.waitFor(
    "native noise area created",
    async () => (await readBlockAreas(runner)).length === 1,
    Date.now() + 5000,
  );
  await runner.waitFor("noise area row mounted", () =>
    runner.evaluate("Boolean(document.querySelector('.noise-area-row[data-noise-area-key]'))"),
  );
  await clickSelector(
    runner,
    ".noise-area-row[data-noise-area-key]",
    `Boolean(document.querySelector('.noise-area-inspector'))`,
  );
}

/** Return a stable snapshot of the transform tracks used by one native area. */
function transformTrackSignature(area) {
  return JSON.stringify(
    ["moveXEvents", "moveYEvents", "rotateEvents", "scaleXEvents", "scaleYEvents"].map(
      (track) => area?.[track] ?? [],
    ),
  );
}

/** Create a noise area, rename it, and commit a real stage resize drag. */
export async function experienceNoiseAreaAuthoring(runner) {
  await runner.waitFor("editor document runtime", async () => {
    const state = await runner.callApi("window.redux.document.state()");
    return state?.ok === true;
  });
  await createCanonical(runner, "Noise area authoring");
  await addNoiseArea(runner);

  const nameInput = '.noise-area-inspector input[type="text"]';
  await replaceInput(runner, nameInput, "E2E Noise Area");
  await runner.waitFor(
    "noise area renamed",
    async () => (await readBlockAreas(runner))[0]?.Name === "E2E Noise Area",
    Date.now() + 5000,
  );

  await clickSelector(
    runner,
    ".noise-inspector-stage-btn",
    `Boolean(document.querySelector('.noise-transform-overlay'))`,
  );
  await runner.waitFor(
    "noise transform gizmo mounted",
    () =>
      runner.evaluate(
        `Boolean(document.querySelector('.editor-transform-gizmo [data-stage-handle="se"]'))`,
      ),
    Date.now() + 5000,
  );

  const before = (await readBlockAreas(runner))[0];
  const handle = await boundsOf(runner, '.editor-transform-gizmo [data-stage-handle="se"]');
  runner.assert(Boolean(handle), "noise resize handle has no visible bounds");
  await dragPoint(
    runner,
    { x: handle.centerX, y: handle.centerY },
    { x: handle.centerX + 40, y: handle.centerY + 24 },
  );
  await runner.waitFor(
    "noise transform committed",
    async () => {
      const after = (await readBlockAreas(runner))[0];
      return transformTrackSignature(after) !== transformTrackSignature(before);
    },
    Date.now() + 5000,
  );
  runner.assert(
    (await readBlockAreas(runner))[0]?.Name === "E2E Noise Area",
    "noise transform should preserve the authored area name",
  );
  await runner.screenshot("experience-noise-area-authoring");

  await clickSelector(
    runner,
    ".noise-transform-dock-exit",
    `!document.querySelector('.noise-transform-overlay')`,
  );
}

experienceNoiseAreaAuthoring.startsAtHome = true;
