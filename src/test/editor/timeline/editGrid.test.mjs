/** Vertical grid line counts may be fractional; the centre line follows floor parity. */
import assert from "node:assert/strict";
import test from "node:test";
import { snapPosition, verticalGrid } from "../../../core/global/chart/editing/editGrid.ts";

test("a whole count spans the chart with equal gaps", () => {
  const grid = verticalGrid(11);
  assert.deepEqual(grid, { spacing: 1350 / 10, first: -5, lineCount: 11 });
  assert.equal((0 + grid.first) * grid.spacing, -675);
  assert.equal((5 + grid.first) * grid.spacing, 0);
  assert.equal((grid.lineCount - 1 + grid.first) * grid.spacing, 675);

  // An even count has no line at x = 0 and keeps half a gap at each edge.
  const even = verticalGrid(10);
  assert.deepEqual(even, { spacing: 1350 / 9, first: -4.5, lineCount: 10 });
  assert.equal((0 + even.first) * even.spacing, -675);
  for (let index = 0; index < even.lineCount; index++) {
    assert.notEqual((index + even.first) * even.spacing, 0);
  }
});

test("a fractional count changes the spacing but keeps the line count", () => {
  const grid = verticalGrid(11.5);
  assert.equal(grid.spacing, 1350 / 10.5);
  assert.equal(grid.first, -5);
  assert.equal(grid.lineCount, 11);
  assert.equal((5 + grid.first) * grid.spacing, 0);
  assert.ok(Math.abs((grid.lineCount - 1 + grid.first) * grid.spacing - 642.857142857) < 1e-9);

  const even = verticalGrid(10.5);
  assert.equal(even.spacing, 1350 / 9.5);
  assert.equal(even.first, -4.5);
  assert.equal(even.lineCount, 10);
  assert.ok(Math.abs((even.lineCount - 1 + even.first) * even.spacing - 639.473684211) < 1e-9);
});

test("the centre line is the middle line and follows floor parity", () => {
  for (const count of [1, 11, 17.9]) {
    const grid = verticalGrid(count);
    assert.equal(grid.lineCount % 2, 1);
    assert.ok(Math.abs((Math.floor(grid.lineCount / 2) + grid.first) * grid.spacing) < 1e-9);
  }
  for (const count of [2, 10, 10.5, 18.9]) {
    const grid = verticalGrid(count);
    assert.equal(grid.lineCount % 2, 0);
    for (let index = 0; index < grid.lineCount; index++) {
      assert.notEqual((index + grid.first) * grid.spacing, 0);
    }
  }
});

test("invalid or out-of-range counts clamp to the control range", () => {
  for (const value of [0, -4, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(verticalGrid(value), { spacing: 1350, first: 0, lineCount: 1 });
  }
  assert.equal(verticalGrid(1e6).spacing, 1350 / 99);
});

test("snapping keeps the nearest line and both chart edges", () => {
  assert.equal(snapPosition(0, 11), 0);
  assert.equal(snapPosition(70, 11), 135);
  assert.equal(snapPosition(-675, 11), -675);
  assert.equal(snapPosition(675, 11), 675);

  // An even count has no centre line, so x = 0 snaps to the nearer half-offset line.
  assert.equal(snapPosition(0, 10), 75);
  assert.equal(snapPosition(30, 11), 0);
  assert.equal(snapPosition(70, 10.5), 1350 / 19);

  // A fractional count keeps both chart edges selectable.
  assert.equal(snapPosition(670, 10.5), 675);
  assert.equal(snapPosition(-670, 10.5), -675);
  assert.equal(snapPosition(674.9, 10.5), 675);

  assert.equal(snapPosition(0, 1), 0);
  assert.equal(snapPosition(300, 1), 0);
  assert.equal(snapPosition(400, 1), 675);

  assert.equal(snapPosition(100, 11, false), 100);
});
