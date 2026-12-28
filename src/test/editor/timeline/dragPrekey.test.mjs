/** The RPE drag prekey is read from the dispatcher's held-key set. */
import assert from "node:assert/strict";
import test from "node:test";
import { holdPartAt } from "../../../core/edit/timeline/hitTest.ts";
import {
  dragPrekeyClaimsPress,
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
    parts.map((part) => prekeyHoldDrag(true, part, 0, true)),
    [
      { kind: "startTime", prekey: true, fromAnywhere: false },
      { kind: "move", prekey: false, fromAnywhere: false },
      { kind: "endTime", prekey: true, fromAnywhere: false },
    ],
  );
});

test("the secondary button trims a Hold tail from every region", () => {
  for (const part of ["head", "body", "tail", null]) {
    assert.deepEqual(prekeyHoldDrag(true, part, 2, false), {
      kind: "endTime",
      prekey: true,
      fromAnywhere: false,
    });
  }
});

test("a secondary Z press outside every Hold trims the single selected Hold's tail", () => {
  assert.deepEqual(prekeyHoldDrag(false, null, 2, true), {
    kind: "endTime",
    prekey: true,
    fromAnywhere: true,
  });
  assert.equal(prekeyHoldDrag(false, null, 2, false), null);
  assert.equal(prekeyHoldDrag(false, null, 1, true), null);
});

test("a primary Z press outside every Hold moves the single selected Hold's head to the pointer row", () => {
  assert.deepEqual(prekeyHoldDrag(false, null, 0, true), {
    kind: "startTime",
    prekey: true,
    fromAnywhere: true,
  });
  assert.deepEqual(prekeyHoldDrag(true, null, 0, true), {
    kind: "startTime",
    prekey: true,
    fromAnywhere: false,
  });
  assert.equal(prekeyHoldDrag(true, "body", 0, true).kind, "move");
  assert.equal(prekeyHoldDrag(true, "tail", 0, true).kind, "endTime");
  assert.equal(prekeyHoldDrag(false, null, 0, false), null);
  assert.deepEqual(prekeyHoldDrag(true, null, 0, false), {
    kind: "startTime",
    prekey: true,
    fromAnywhere: false,
  });
});

test("plain Z movement waits for key-up, while chords stay immediate", () => {
  assert.equal(deferPlainZMovement("selection.nudge.left", { key: "Z" }), true);
  assert.equal(deferPlainZMovement("playback.step.previous", { key: "z" }), true);
  assert.equal(deferPlainZMovement("selection.nudge.left", { key: "Z", ctrlKey: true }), false);
  assert.equal(deferPlainZMovement("selection.nudge.left", { key: "Z", shiftKey: true }), false);
  assert.equal(deferPlainZMovement("selection.nudge.right", { key: "X" }), false);
  assert.equal(deferPlainZMovement("selection.scale.narrower", { key: "Z", altKey: true }), false);
});

test("Z and Ctrl edge presses claim the pointer before a timeline sweep", () => {
  const base = {
    area: "notes",
    button: 2,
    ctrlKey: false,
    prekey: false,
    holdHit: false,
    eventHit: false,
    singleSelectedHold: false,
    singleSelectedEvent: false,
  };
  const claims = (input) => dragPrekeyClaimsPress({ ...base, ...input });

  // Hold field: right-drag on a Hold or with one selected Hold owns the press.
  assert.equal(claims({ holdHit: true }), false);
  assert.equal(claims({ holdHit: true, prekey: true }), true);
  assert.equal(claims({ holdHit: true, ctrlKey: true }), true);
  assert.equal(claims({ singleSelectedHold: true, prekey: true }), true);
  assert.equal(claims({ singleSelectedHold: true }), false);
  // Primary Z copies the same "hit or selected" ownership; Ctrl+left stays selection.
  assert.equal(claims({ button: 0, holdHit: true, prekey: true }), true);
  assert.equal(claims({ button: 0, singleSelectedHold: true, prekey: true }), true);
  assert.equal(claims({ button: 0, holdHit: true, ctrlKey: true }), false);
  assert.equal(claims({ button: 0, prekey: true }), false);

  // Event field: the same precedence applies to bars and to the single selection.
  assert.equal(claims({ area: "events", eventHit: true }), false);
  assert.equal(claims({ area: "events", eventHit: true, prekey: true }), true);
  assert.equal(claims({ area: "events", singleSelectedEvent: true, prekey: true }), true);
  assert.equal(claims({ area: "events", singleSelectedEvent: true }), false);
  assert.equal(claims({ area: "events", button: 0, eventHit: true, prekey: true }), true);
  assert.equal(
    claims({ area: "events", button: 0, singleSelectedEvent: true, prekey: true }),
    true,
  );
  assert.equal(claims({ area: "events", button: 0, prekey: true }), false);
  assert.equal(claims({ area: "events", eventHit: true, ctrlKey: true }), true);
  assert.equal(claims({ area: "events", singleSelectedEvent: true, ctrlKey: true }), false);
});
