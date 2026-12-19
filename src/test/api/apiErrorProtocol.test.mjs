import assert from "node:assert/strict";
import test from "node:test";
import { ApiProtocolError, createApiError } from "../../../src/core/contracts/result.ts";
import { errorResult, normalizeApiError } from "../../../src/core/api/support.ts";

test("ApiProtocolError preserves stable code, details, and retryability", () => {
  const error = new ApiProtocolError("conflict", "Chart revision changed", {
    details: { expectedRevision: "1", currentRevision: "2" },
    retryable: true,
  });
  assert.equal(error.code, "conflict");
  assert.deepEqual(error.details, { expectedRevision: "1", currentRevision: "2" });
  assert.equal(error.retryable, true);
  assert.deepEqual(normalizeApiError(error), {
    code: "conflict",
    message: "Chart revision changed",
    details: { expectedRevision: "1", currentRevision: "2" },
    retryable: true,
  });
});

test("errorResult preserves feature-owned stable error codes", () => {
  const result = errorResult({
    code: "scriptTimeout",
    message: "Script exceeded its time budget",
    details: { timeoutMs: 5000 },
  });
  assert.deepEqual(result, {
    ok: false,
    error: {
      code: "scriptTimeout",
      message: "Script exceeded its time budget",
      details: { timeoutMs: 5000 },
    },
  });
});

test("createApiError freezes the public envelope", () => {
  const error = createApiError("invalid_request", "Invalid cursor", {
    details: { field: "cursor" },
    retryable: false,
  });
  assert.equal(Object.isFrozen(error), true);
  assert.equal(error.code, "invalid_request");
});
