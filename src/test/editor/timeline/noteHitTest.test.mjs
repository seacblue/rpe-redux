/** Timeline note hit geometry keeps Hold interaction zones unambiguous. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  HOLD_EDGE_MIN_GRIP,
  NOTE_HIT_PADDING,
  holdPartAt,
} from "../../../core/edit/timeline/hitTest.ts";

test("a Hold's head, body, and tail zones select different drag operations", () => {
  const hold = { type: 2 };

  assert.equal(holdPartAt(hold, 100, 20, 88, 20, 12), "head");
  assert.equal(holdPartAt(hold, 100, 20, 55, 20, 12), "body");
  assert.equal(holdPartAt(hold, 100, 20, 28, 20, 12), "tail");
});

test("thin Hold caps keep a minimum inward grip for dragging", () => {
  const hold = { type: 2 };
  const partAt = (pointY) =>
    holdPartAt(hold, 100, 20, pointY, 5, 5, HOLD_EDGE_MIN_GRIP, NOTE_HIT_PADDING);

  assert.equal(partAt(88), "head");
  assert.equal(partAt(78), "body");
  assert.equal(partAt(42), "body");
  assert.equal(partAt(32), "tail");
});

test("the padded note hit rectangle still resolves to the nearest Hold cap", () => {
  const hold = { type: 2 };
  const partAt = (pointY) =>
    holdPartAt(hold, 100, 20, pointY, 5, 5, HOLD_EDGE_MIN_GRIP, NOTE_HIT_PADDING);

  assert.equal(partAt(108), "head");
  assert.equal(partAt(112), null);
  assert.equal(partAt(12), "tail");
  assert.equal(partAt(8), null);
});

test("the minimum grip keeps a body zone on a short Hold", () => {
  const hold = { type: 2 };
  const partAt = (pointY) =>
    holdPartAt(hold, 100, 70, pointY, 5, 5, HOLD_EDGE_MIN_GRIP, NOTE_HIT_PADDING);

  assert.equal(partAt(90), "head");
  assert.equal(partAt(85), "body");
  assert.equal(partAt(80), "tail");
});
