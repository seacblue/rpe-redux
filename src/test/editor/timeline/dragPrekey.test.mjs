/** The RPE drag prekey is read from the dispatcher's held-key set. */
import assert from "node:assert/strict";
import test from "node:test";
import { holdPartAt } from "../../../core/edit/timeline/hitTest.ts";
import {
  dragPrekeyHeld,
  deferPlainZMovement,
  prekeyHoldDrag,
  selectedHoldTarget,
} from "../../../core/edit/timeline/dragPrekey.ts";
import {
  clearShortcutKeys,
  pressShortcutKey,
  releaseShortcutKey,
} from "../../../core/shortcuts/inputKeys.ts";

test("Z is held for the pointer gesture and released with the key", () => {
  clearShortcutKeys();
  pressShortcutKey("KeyZ", "Z");
  assert.equal(dragPrekeyHeld(), true);

  releaseShortcutKey("KeyZ");
  assert.equal(dragPrekeyHeld(), false);
  clearShortcutKeys();
});

test("a Z drag owns exactly one selected Hold", () => {
  const hold = { lineIndex: 2, index: 5, note: { type: 2 } };
  const tap = { lineIndex: 0, index: 1, note: { type: 1 } };

  assert.equal(selectedHoldTarget([hold]), hold);
  assert.equal(selectedHoldTarget([hold, { ...hold, index: 6 }]), null);
  assert.equal(selectedHoldTarget([tap]), null);
  assert.equal(selectedHoldTarget([]), null);
});

test("a Z drag uses the painted Hold region instead of always trimming its head", () => {
  const hold = { type: 2 };
  const parts = [
    holdPartAt(hold, 100, 20, 88, 20, 12),
    holdPartAt(hold, 100, 20, 55, 20, 12),
    holdPartAt(hold, 100, 20, 28, 20, 12),
  ];

  assert.deepEqual(
    parts.map((part) => prekeyHoldDrag(true, part, 0, true, false)),
    [
      { kind: "startTime", prekey: true, fromAnywhere: false },
      { kind: "move", prekey: false, fromAnywhere: false },
      { kind: "endTime", prekey: true, fromAnywhere: false },
    ],
  );
});

test("the secondary button trims a Hold tail from every region", () => {
  for (const part of ["head", "body", "tail", null]) {
    assert.deepEqual(prekeyHoldDrag(true, part, 2, false, false), {
      kind: "endTime",
      prekey: true,
      fromAnywhere: false,
    });
  }
});

test("a secondary Z press outside every Hold trims the single selected Hold's tail", () => {
  assert.deepEqual(prekeyHoldDrag(false, null, 2, true, false), {
    kind: "endTime",
    prekey: true,
    fromAnywhere: true,
  });
  assert.equal(prekeyHoldDrag(false, null, 2, false, false), null);
  assert.equal(prekeyHoldDrag(false, null, 1, true, false), null);
});

test("a primary Z press before the single selected Hold moves its head to the pointer row", () => {
  assert.deepEqual(prekeyHoldDrag(false, null, 0, true, true), {
    kind: "startTime",
    prekey: true,
    fromAnywhere: true,
  });
  assert.deepEqual(prekeyHoldDrag(true, null, 0, true, true), {
    kind: "startTime",
    prekey: true,
    fromAnywhere: true,
  });
  assert.equal(prekeyHoldDrag(false, null, 0, false, true), null);
  assert.equal(prekeyHoldDrag(true, "body", 0, true, true).kind, "move");
});

test("the primary Z button does not trim a Hold from later or unrelated space", () => {
  assert.equal(prekeyHoldDrag(false, null, 0, true, false), null);
  assert.equal(prekeyHoldDrag(false, null, 0, false, false), null);
  assert.equal(prekeyHoldDrag(false, null, 0, false, true), null);
  assert.equal(prekeyHoldDrag(true, null, 0, true, false), null);
  assert.equal(prekeyHoldDrag(true, null, 0, false, false), null);
});

test("plain Z movement waits for key-up, while chords stay immediate", () => {
  assert.equal(deferPlainZMovement("selection.nudge.left", { key: "Z" }), true);
  assert.equal(deferPlainZMovement("playback.step.previous", { key: "z" }), true);
  assert.equal(deferPlainZMovement("selection.nudge.left", { key: "Z", ctrlKey: true }), false);
  assert.equal(deferPlainZMovement("selection.nudge.left", { key: "Z", shiftKey: true }), false);
  assert.equal(deferPlainZMovement("selection.nudge.right", { key: "X" }), false);
  assert.equal(deferPlainZMovement("selection.scale.narrower", { key: "Z", altKey: true }), false);
});
