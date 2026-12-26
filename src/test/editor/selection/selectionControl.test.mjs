/** Covers selection planning on hosts without ES2023 array methods. */
import assert from "node:assert/strict";
import test from "node:test";
import { selectionScaleAnchor } from "../../../core/edit/selection/control.ts";

test("selection scale anchor works when Array.prototype.toSorted is unavailable", () => {
  const original = Array.prototype.toSorted;
  try {
    // WebKitGTK releases used by some Linux distributions do not provide this
    // ES2023 method, so the selection path must not require it at runtime.
    Object.defineProperty(Array.prototype, "toSorted", {
      configurable: true,
      value: undefined,
      writable: true,
    });

    const snapshot = {
      notes: [
        { lineIndex: 0, note: { startTime: [2, 0, 1], positionX: 300 } },
        { lineIndex: 0, note: { startTime: [1, 0, 1], positionX: -100 } },
      ],
    };
    assert.equal(selectionScaleAnchor(snapshot, 1), -100);
    assert.equal(selectionScaleAnchor(snapshot, 2), 300);
    assert.equal(selectionScaleAnchor(snapshot), 100);
  } finally {
    if (original === undefined) {
      delete Array.prototype.toSorted;
    } else {
      Object.defineProperty(Array.prototype, "toSorted", {
        configurable: true,
        value: original,
        writable: true,
      });
    }
  }
});
