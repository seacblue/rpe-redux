/** The single note direction rule: the `above` values, each kind's below encoding and the round trip. */
import assert from "node:assert/strict";
import test from "node:test";
import { createNote } from "../../../core/global/chart/chart.ts";
import { NOTE_TYPE_HOLD } from "../../../core/global/chart/chartVocabulary.ts";
import {
  NOTE_ABOVE,
  NOTE_BELOW,
  NOTE_BELOW_HOLD,
  NOTE_DIRECTION_VALUES,
  isAboveFlag,
  noteBelowValue,
  noteDirectionValue,
  noteIsAbove,
} from "../../../core/global/chart/noteDirection.ts";

test("the direction constants name one above flag and both below encodings", () => {
  assert.deepEqual([NOTE_BELOW_HOLD, NOTE_ABOVE, NOTE_BELOW], [0, 1, 2]);
  assert.deepEqual([...NOTE_DIRECTION_VALUES], [0, 1, 2]);
  assert.equal(NOTE_TYPE_HOLD, 2);
});

test("a missing, numeric or boolean flag reads above only for 1", () => {
  for (const above of [1, "1", true]) {
    assert.equal(isAboveFlag(above), true, `above ${String(above)} is above`);
  }
  for (const above of [0, 2, "0", "2", false]) {
    assert.equal(isAboveFlag(above), false, `above ${String(above)} is below`);
  }
  assert.equal(isAboveFlag(undefined), true);
  assert.equal(isAboveFlag(null), true);
  assert.equal(isAboveFlag(Number.NaN), false);
});

test("a note reads its direction through the same flag", () => {
  const note = createNote(1, [0, 0, 1], 0);
  assert.equal(note.above, NOTE_ABOVE);
  assert.equal(noteIsAbove(note), true);
  assert.equal(noteIsAbove({ ...note, above: NOTE_BELOW }), false);
  assert.equal(noteIsAbove({ above: NOTE_ABOVE }), true);
});

test("Hold keeps a 0/1 domain while Tap, Drag and Flick keep 1/2", () => {
  assert.equal(noteBelowValue(NOTE_TYPE_HOLD), NOTE_BELOW_HOLD);
  for (const type of [1, 3, 4]) {
    assert.equal(noteBelowValue(type), NOTE_BELOW);
  }
  const domains = [NOTE_TYPE_HOLD, 1, 3, 4].map((type) => [
    noteDirectionValue(type, true),
    noteDirectionValue(type, false),
  ]);
  assert.deepEqual(domains, [
    [1, 0],
    [1, 2],
    [1, 2],
    [1, 2],
  ]);
});

test("a written direction reads back as the side that produced it", () => {
  for (const type of [NOTE_TYPE_HOLD, 1, 3, 4]) {
    for (const above of [true, false]) {
      const value = noteDirectionValue(type, above);
      assert.equal(noteIsAbove({ above: value }), above);
    }
  }
});
