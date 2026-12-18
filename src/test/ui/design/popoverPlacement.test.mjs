/** Anchored-popover geometry: start, centre, and right-edge alignment clamping. */
import assert from "node:assert/strict";
import test from "node:test";
import { stableButtonAnchorRect } from "../../../design/patterns/floatingAnchor.ts";
import { POPOVER_EDGE, resolvePopoverLeft } from "../../../design/patterns/useAnchoredPopover.ts";

test("end alignment puts the measured panel's right edge on the anchor's right edge", () => {
  // A 304px menu under a trigger whose right edge is at 1360px.
  assert.equal(resolvePopoverLeft(1360, 304, 1440, "end"), 1056);
  assert.equal(1056 + 304, 1360);
});

test("end alignment keeps the viewport edge gap when the anchor is flush right", () => {
  const left = resolvePopoverLeft(1436, 304, 1440, "end");
  assert.equal(left, 1440 - 304 - POPOVER_EDGE);
  assert.equal(left + 304, 1432);
});

test("end alignment still clamps a menu that would cross the left edge", () => {
  assert.equal(resolvePopoverLeft(100, 304, 1440, "end"), POPOVER_EDGE);
});

test("start and centre align to their own baselines", () => {
  assert.equal(resolvePopoverLeft(200, 304, 1440, "start"), 200);
  assert.equal(resolvePopoverLeft(200, 304, 1440), 200);
  assert.equal(resolvePopoverLeft(720, 304, 1440, "center"), 568);
});

test("start alignment clamps at the right edge instead of overflowing", () => {
  assert.equal(resolvePopoverLeft(1400, 304, 1440, "start"), 1440 - 304 - POPOVER_EDGE);
});

test("a button press scale does not move its anchored surface", () => {
  const pressed = {
    x: 1072.389404296875,
    y: 822.670654296875,
    left: 1072.389404296875,
    top: 822.670654296875,
    right: 1095.360595703125,
    bottom: 845.641845703125,
    width: 22.97119140625,
    height: 22.97119140625,
    toJSON() {
      return this;
    },
  };

  const resting = stableButtonAnchorRect(pressed, "matrix(0.94, 0, 0, 0.94, 0, 0)");

  assert.ok(Math.abs(resting.left - 1071.65625) < 0.001);
  assert.ok(Math.abs(resting.top - 821.9375) < 0.001);
  assert.ok(Math.abs(resting.width - 24.4375) < 0.001);
  assert.ok(Math.abs(resting.height - 24.4375) < 0.001);
  assert.equal(resting.right, resting.left + resting.width);
  assert.equal(resting.bottom, resting.top + resting.height);
});

test("positioned or distorted transforms keep their measured geometry", () => {
  const measured = {
    x: 10,
    y: 20,
    left: 10,
    top: 20,
    right: 110,
    bottom: 60,
    width: 100,
    height: 40,
    toJSON() {
      return this;
    },
  };

  assert.equal(stableButtonAnchorRect(measured, "matrix(0.94, 0, 0, 0.94, 2, 3)"), measured);
  assert.equal(stableButtonAnchorRect(measured, "matrix(0.94, 0.2, 0, 0.94, 0, 0)"), measured);
});
