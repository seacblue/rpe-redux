/**
 * Verifies the quick curve panel's drag bounds: the title-row drag cannot put
 * the card over the window title row or outside the window, while the toolbar
 * below it stays reachable.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  centerFloatingPanel,
  clampFloatingPanelPosition,
  clampFloatingPanelSize,
  clampFloatingPanelSizeAtPosition,
} from "../../../design/components/floatingPanel/floatingPanelPlacement.ts";

const size = { width: 400, height: 181 };
const windowSize = { width: 1424, height: 958 };

test("dragging up stops below the window title row", () => {
  assert.deepEqual(clampFloatingPanelPosition(300, -500, size, 40, windowSize), {
    left: 300,
    top: 40,
  });
});

test("dragging past the edges keeps the whole card in the window", () => {
  assert.deepEqual(clampFloatingPanelPosition(-80, 2000, size, 40, windowSize), {
    left: 0,
    top: 777,
  });
  assert.deepEqual(clampFloatingPanelPosition(5000, 100, size, 40, windowSize), {
    left: 1024,
    top: 100,
  });
});

test("a hidden workspace falls back to the window's own top edge", () => {
  assert.deepEqual(clampFloatingPanelPosition(300, -10, size, 0, windowSize), {
    left: 300,
    top: 0,
  });
});

test("resizing never crosses configured or viewport bounds", () => {
  assert.deepEqual(
    clampFloatingPanelSize(
      { width: 1200, height: 900 },
      { min: { width: 420, height: 260 }, max: { width: 760, height: 720 } },
      { width: 800, height: 600 },
    ),
    { width: 760, height: 600 },
  );
  assert.deepEqual(
    clampFloatingPanelSize(
      { width: 100, height: 100 },
      { min: { width: 420, height: 260 } },
      { width: 800, height: 600 },
    ),
    { width: 420, height: 260 },
  );
});

test("lower-right resizing freezes at the anchored viewport edge", () => {
  assert.deepEqual(
    clampFloatingPanelSizeAtPosition(
      { width: 900, height: 600 },
      { min: { width: 280, height: 180 } },
      { left: 800, top: 300 },
      0,
      { width: 1200, height: 900 },
    ),
    { width: 400, height: 600 },
  );
});

test("a new panel starts centred inside the usable viewport", () => {
  assert.deepEqual(
    centerFloatingPanel({ width: 520, height: 380 }, 40, { width: 1424, height: 958 }),
    {
      left: 452,
      top: 309,
    },
  );
});
