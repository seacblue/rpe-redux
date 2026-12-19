/** Verifies the public chart beat arithmetic helpers preserve exact triples. */
import assert from "node:assert/strict";
import test from "node:test";
import { beats } from "../../core/api/beats.ts";

test("beats.addFraction preserves exact beat arithmetic", () => {
  assert.deepEqual(beats.addFraction([2, 0, 1], 1, 2), {
    ok: true,
    value: [2, 1, 2],
  });
});

test("beats.add and subtract preserve reduced triples", () => {
  assert.deepEqual(beats.add([1, 1, 2], [0, 1, 2]), {
    ok: true,
    value: [2, 0, 1],
  });
  assert.deepEqual(beats.subtract([3, 0, 1], [0, 1, 2]), {
    ok: true,
    value: [2, 1, 2],
  });
});

test("beats rejects malformed triples", () => {
  const result = beats.add([0, 0, 0], [0, 0, 1]);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.error.message, /valid beat triple/);
  }
});
