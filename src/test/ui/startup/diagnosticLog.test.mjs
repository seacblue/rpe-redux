/** Keeps stack-only WebKit failures from hiding their actual error message. */
import assert from "node:assert/strict";
import test from "node:test";
import { diagnosticText } from "../../../frontend/platform/diagnosticLog.ts";

test("diagnosticText preserves a WebKit stack and its message", () => {
  assert.equal(
    diagnosticText({
      message: "Array.prototype.toSorted is not a function",
      stack: "@tauri://localhost/assets/app.js:2:3594",
    }),
    "Array.prototype.toSorted is not a function\n@tauri://localhost/assets/app.js:2:3594",
  );
});
