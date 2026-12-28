/** Automatic procedure placement keeps clearance and leans toward a square procedure footprint. */
import assert from "node:assert/strict";
import test from "node:test";
import { placeFlowGroup } from "../../../frontend/screens/editor/inspector/scripts/scriptFlowLayout.ts";

const GAP = 64;
const WIDTH = 200;
const HEIGHT = 50;

function clear(a, b) {
  return (
    a.left >= b.left + b.width + GAP ||
    a.left + a.width + GAP <= b.left ||
    a.top >= b.top + b.height + GAP ||
    a.top + a.height + GAP <= b.top
  );
}

test("a new procedure is placed clear of the main flow without growing a single row", () => {
  const main = { left: 0, top: 0, width: 300, height: 800 };
  const obstacles = [main];
  const procedures = [];
  for (let index = 0; index < 9; index += 1) {
    const placement = placeFlowGroup({
      width: WIDTH,
      height: HEIGHT,
      obstacles,
      procedures,
      gap: GAP,
    });
    const rect = { left: placement.left, top: placement.top, width: WIDTH, height: HEIGHT };
    assert.ok(obstacles.every((obstacle) => clear(rect, obstacle)));
    obstacles.push(rect);
    procedures.push(rect);
  }
  const columns = new Set(procedures.map((rect) => rect.left)).size;
  const rows = new Set(procedures.map((rect) => rect.top)).size;
  assert.ok(columns > 1, "procedures must wrap into columns instead of staying one flat row");
  assert.ok(rows > 1, "a single vertical column is not square-leaning either");

  const left = Math.min(...procedures.map((rect) => rect.left));
  const top = Math.min(...procedures.map((rect) => rect.top));
  const right = Math.max(...procedures.map((rect) => rect.left + rect.width));
  const bottom = Math.max(...procedures.map((rect) => rect.top + rect.height));
  const aspect = (right - left) / (bottom - top);
  assert.ok(aspect > 0.5 && aspect < 2, `procedure bounds aspect ${aspect} should lean square`);
});

test("the first procedure sits to the right of main with the requested gap", () => {
  const main = { left: 0, top: 120, width: 300, height: 800 };
  const placement = placeFlowGroup({
    width: WIDTH,
    height: HEIGHT,
    obstacles: [main],
    procedures: [],
    gap: GAP,
  });
  assert.equal(placement.left, main.left + main.width + GAP);
  assert.equal(placement.top, main.top);
});

test("a short main flow still keeps the first procedure in a separate lane", () => {
  const main = { left: 0, top: 0, width: 300, height: 200 };
  const placement = placeFlowGroup({
    width: WIDTH,
    height: HEIGHT,
    obstacles: [main],
    procedures: [],
    gap: GAP,
  });
  assert.equal(placement.left, main.left + main.width + GAP);
  assert.equal(placement.top, main.top);
});
