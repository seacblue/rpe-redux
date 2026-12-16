/** The built-in judge-line jump prefix sequence stays independent of removed script triggers. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  LINE_JUMP_SHORTCUT_ID,
  registerEditorShortcuts,
} from "../../../core/edit/shortcuts/shortcutCatalog.ts";
import {
  clearActivePrefixSequencePreview,
  createPrefixSequenceBridge,
  getActivePrefixSequencePreview,
} from "../../../frontend/platform/shortcuts/prefixSequenceBridge.ts";

function keyEvent(type, token, ctrlKey = true) {
  if (token === "CTRL") {
    return { type, key: "Control", code: "ControlLeft", ctrlKey };
  }
  if (token === "BACKSPACE") {
    return { type, key: "Backspace", code: "Backspace", ctrlKey };
  }
  const digit = token.slice(-1);
  return { type, key: digit, code: `Digit${digit}`, ctrlKey };
}

function digitToken(event) {
  const match = /^Digit([0-9])$/u.exec(event.code ?? "");
  return match ? `DIGIT${match[1]}` : null;
}

test("judge-line jump collects Ctrl+digits, supports Backspace, and clears on Escape", () => {
  const disposeShortcuts = registerEditorShortcuts();
  const submissions = [];
  const bridge = createPrefixSequenceBridge({
    id: LINE_JUMP_SHORTCUT_ID,
    tokenOf: digitToken,
    submit: (submission) => submissions.push(submission),
  });
  try {
    const ctrlDown = keyEvent("keydown", "CTRL");
    bridge.handleKeyDown(ctrlDown);

    bridge.handleKeyDown(keyEvent("keydown", "DIGIT1"));
    bridge.handleKeyDown(keyEvent("keydown", "DIGIT2"));
    assert.deepEqual(getActivePrefixSequencePreview(), {
      modifier: "CTRL",
      tokens: ["DIGIT1", "DIGIT2"],
      text: "12",
      overflow: false,
    });
    bridge.handleKeyDown(keyEvent("keydown", "BACKSPACE"));
    assert.equal(getActivePrefixSequencePreview()?.text, "1");
    bridge.handleKeyUp(keyEvent("keyup", "CTRL", false));
    assert.deepEqual(submissions, [{ kind: "tokens", tokens: ["DIGIT1"] }]);
    assert.equal(getActivePrefixSequencePreview(), null);

    bridge.handleKeyDown(ctrlDown);
    bridge.handleKeyDown(keyEvent("keydown", "DIGIT4"));
    assert.equal(bridge.handleEscape({ key: "Escape", code: "Escape" }), true);
    assert.equal(getActivePrefixSequencePreview(), null);
    bridge.handleKeyUp(keyEvent("keyup", "CTRL", false));
    assert.equal(submissions.length, 1, "Escape must cancel the pending jump");
  } finally {
    disposeShortcuts();
    clearActivePrefixSequencePreview();
  }
});
