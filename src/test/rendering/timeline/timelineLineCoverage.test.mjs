/** Verifies subpixel timeline lines keep linear area coverage instead of point-sampled pops. */
import assert from "node:assert/strict";
import test from "node:test";
import { splitRectCoverage } from "../../../frontend/screens/editor/canvas/timelineLineBatch.ts";

/** Device-space area of one slice. */
function sliceArea(slice, scaleX, scaleY) {
  return slice.width * scaleX * slice.height * scaleY;
}

/** Sum weighted slice coverage into its device-pixel row on the Y axis. */
function rowCoverage(slices, scaleX, scaleY) {
  const rows = new Map();
  for (const slice of slices) {
    const key = Math.round(slice.y * scaleY);
    const area = slice.width * scaleX;
    rows.set(key, (rows.get(key) ?? 0) + slice.coverage * area);
  }
  return rows;
}

test("pixel-aligned rectangles stay a single full-coverage slice", () => {
  assert.deepEqual(splitRectCoverage(2, 10, 96, 2, 1, 1), [
    { x: 2, y: 10, width: 96, height: 2, coverage: 1 },
  ]);
  assert.deepEqual(splitRectCoverage(1, 5, 3, 2, 2, 2), [
    { x: 1, y: 5, width: 3, height: 2, coverage: 1 },
  ]);
});

test("fractional lines split on device-pixel boundaries with exact area", () => {
  const scale = 1.25;
  const slices = splitRectCoverage(2, 10.4, 96, 1, scale, scale);
  assert.ok(slices.length > 1 && slices.length <= 9);
  let area = 0;
  for (const slice of slices) {
    assert.ok(slice.coverage > 0 && slice.coverage <= 1 + 1e-9);
    for (const edge of [
      slice.x * scale,
      (slice.x + slice.width) * scale,
      slice.y * scale,
      (slice.y + slice.height) * scale,
    ]) {
      assert.ok(Math.abs(edge - Math.round(edge)) < 1e-9, `edge ${edge} is not pixel aligned`);
    }
    const sliceDeviceArea = sliceArea(slice, scale, scale);
    area += slice.coverage * sliceDeviceArea;
  }
  assert.ok(Math.abs(area - 96 * scale * 1 * scale) < 1e-9);
});

test("scrolling a fractional line shifts coverage continuously without popping", () => {
  const thickness = 1;
  const step = 1 / 64;
  const scaleX = 1;
  const scaleY = 1.25;
  let previousRows = rowCoverage(
    splitRectCoverage(0, 10, 1, thickness, scaleX, scaleY),
    scaleX,
    scaleY,
  );
  for (let index = 1; index <= 64; index += 1) {
    const offset = 10 + index * step;
    const slices = splitRectCoverage(0, offset, 1, thickness, scaleX, scaleY);
    const rows = rowCoverage(slices, scaleX, scaleY);
    const area = [...rows.values()].reduce((sum, value) => sum + value, 0);
    assert.ok(Math.abs(area - 1.25) < 1e-8);
    for (const [key, value] of [...rows, ...previousRows]) {
      const delta = Math.abs((rows.get(key) ?? 0) - (previousRows.get(key) ?? 0));
      assert.ok(delta < 0.05, `row ${key} jumped by ${delta}`);
      assert.ok(value >= 0);
    }
    previousRows = rows;
  }
});

test("tall rectangles coalesce interior pixels into bounded slices", () => {
  const scaleX = 1.5;
  const scaleY = 1.25;
  const slices = splitRectCoverage(0.3, 0.4, 40.2, 30.3, scaleX, scaleY);
  assert.ok(slices.length <= 9, `expected at most 9 slices, got ${slices.length}`);
  const area = slices.reduce(
    (sum, slice) => sum + slice.coverage * sliceArea(slice, scaleX, scaleY),
    0,
  );
  assert.ok(Math.abs(area - 40.2 * scaleX * 30.3 * scaleY) < 1e-8);
});

test("empty and non-finite rectangles produce no slices", () => {
  assert.deepEqual(splitRectCoverage(0, 0, 0, 2, 1, 1), []);
  assert.deepEqual(splitRectCoverage(0, 0, 2, -1, 1, 1), []);
  assert.deepEqual(splitRectCoverage(Number.NaN, 0, 2, 1, 1, 1), []);
  assert.deepEqual(splitRectCoverage(0, 0, 2, 1, 0, 1), []);
});
