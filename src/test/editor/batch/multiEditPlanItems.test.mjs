/** Verifies the value comparison that decides whether a plan changed an object. */
import assert from "node:assert/strict";
import test from "node:test";
import { sameBatchItem } from "../../../core/edit/multiEdit/plan.ts";

test("sameBatchItem reports a planned write only when a value moved", () => {
  const note = { type: 1, startTime: [4, 0, 8], endTime: [4, 0, 8], positionX: 12, isFake: 0 };
  const cases = [
    ["copies of one value are the same item", { ...note }, true],
    ["a replaced array with equal beats is not a change", { ...note, startTime: [4, 0, 8] }, true],
    ["a moved beat is a change", { ...note, startTime: [5, 0, 8] }, false],
    ["a moved scalar is a change", { ...note, positionX: 12.0001 }, false],
    ["clearing a field is a change", { ...note, isFake: undefined }, false],
    [
      "a dropped field is a change",
      { type: 1, startTime: [4, 0, 8], endTime: [4, 0, 8], positionX: 12 },
      false,
    ],
  ];
  for (const [message, right, expected] of cases) {
    assert.equal(sameBatchItem(note, right), expected, message);
  }
  const shader = { type: 1, startTime: [0, 0, 1], endTime: [0, 0, 1], start: [[0], [1]] };
  assert.equal(
    sameBatchItem(shader, structuredClone(shader)),
    true,
    "nested values compare by value",
  );
});
