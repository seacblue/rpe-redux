/**
 * One plain-JSON predicate now guards both Extension storage and public hook
 * payloads, including the sparse-array rule that previously diverged.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { isPlainJsonValue } from "../../../core/extensions/plainJsonValue.ts";
import {
  encodeExtensionStorageJson,
  ExtensionStorageJsonError,
} from "../../../core/extensions/extensionStorageJson.ts";

test("plain JSON validation rejects sparse arrays, non-JSON values, and cycles", () => {
  assert.equal(isPlainJsonValue({ nested: [1, "two", true, null] }), true);
  assert.equal(isPlainJsonValue({ nested: new Array(1) }), false);
  const sparse = [1, 2, 3];
  delete sparse[1];
  assert.equal(isPlainJsonValue(sparse), false);
  assert.equal(isPlainJsonValue({ number: Number.NaN }), false);
  assert.equal(isPlainJsonValue({ date: new Date() }), false);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.equal(isPlainJsonValue(cyclic), false);
});

test("Extension storage rejects a sparse array instead of filling holes with null", () => {
  assert.equal(encodeExtensionStorageJson({ rows: [1, 2] }), '{"rows":[1,2]}');
  assert.throws(
    () => encodeExtensionStorageJson({ rows: new Array(1) }),
    (error) => error instanceof ExtensionStorageJsonError && error.code === "storageValueNotJson",
  );
});
