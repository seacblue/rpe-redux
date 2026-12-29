/** Regression coverage for own-property writes on persisted chart records. */
import assert from "node:assert/strict";
import test from "node:test";
import { setOwnProperty } from "../../../core/utils/safeProperty.ts";

test("setOwnProperty creates an enumerable writable own data property", () => {
  const record = {};

  setOwnProperty(record, "notes", [1, 2]);

  assert.deepEqual(record.notes, [1, 2]);
  assert.deepEqual(Object.getOwnPropertyDescriptor(record, "notes"), {
    configurable: true,
    enumerable: true,
    writable: true,
    value: [1, 2],
  });
});

test("setOwnProperty rejects prototype control keys without mutating Object.prototype", () => {
  const record = {};
  const before = Object.getOwnPropertyNames(Object.prototype);

  for (const key of ["__proto__", "constructor", "prototype"]) {
    assert.throws(() => setOwnProperty(record, key, { polluted: true }), TypeError);
  }

  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype), before);
  assert.equal(Object.prototype.polluted, undefined);
});
