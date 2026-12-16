/**
 * Adversarial edge-case regression tests for declarative script triggers,
 * gesture dispatcher isolation, and keyboard modifier-sequence handling.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  LINE_JUMP_SHORTCUT_ID,
  registerEditorShortcuts,
} from "../../../core/edit/shortcuts/shortcutCatalog.ts";
import { setEditorVisibility } from "../../../core/edit/state/visibility.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { ScriptGestureDispatcher } from "../../../core/extensions/scriptGestureDispatcher.ts";
import {
  clearActiveSequencePreview,
  getActiveSequencePreview,
  scriptSequenceTokenOf,
  scriptTriggerRegistry,
  validateScriptTrigger,
} from "../../../core/extensions/scriptTriggers.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { ResourceScope } from "../../../core/utils/resourceScope.ts";
import { registerDeferredCatalogs } from "../../../i18n/deferred.ts";
import { setLanguage } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "../ui/tsxDomTestHarness.mjs";

installTsxLoader();
registerDeferredCatalogs();

/** Bind a live chart session with selectable notes for real script execution. */
function bindSessionWithNotes() {
  const chart = createChart();
  const baseNote = {
    type: 1,
    above: 1,
    isFake: 0,
    speed: 1,
    size: 1,
    yOffset: 0,
    visibleTime: 999999,
    alpha: 255,
  };
  chart.judgeLineList[0].notes = [
    { ...baseNote, startTime: [1, 0, 1], endTime: [1, 0, 1], positionX: 100 },
    { ...baseNote, startTime: [2, 0, 1], endTime: [2, 0, 1], positionX: -120 },
  ];
  const session = new EditorSession(chart);
  session.selection = new Set([0, 1]);
  const disconnects = [
    connectChartApi({ chart: () => session.chart }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  return {
    session,
    cleanup() {
      for (const disconnect of disconnects.reverse()) {
        disconnect();
      }
    },
  };
}

/** Build a minimal keyboard event object dispatched on the interactive test window. */
function keyEvent(type, init = {}, target = document.body) {
  const event = new KeyboardEvent(type, init);
  event.target = target;
  return event;
}

/** Mount `registerEditorKeyboardBindings` against a test session inside the DOM harness. */
async function mountEditorKeyboard(session) {
  const { registerEditorKeyboardBindings } =
    await import("../../../frontend/platform/shortcuts/editorKeyboard.ts");
  const scope = new ResourceScope();
  const undoCalls = [];
  const disposeShortcuts = registerEditorShortcuts();
  const noop = () => undefined;
  const asyncNoop = async () => undefined;
  const nope = () => false;
  setEditorVisibility({ atHome: false, hasDocument: true, dirty: false, readOnly: false });

  registerEditorKeyboardBindings({
    scope,
    batchControlsActive: nope,
    curveModeActive: nope,
    samplingActive: nope,
    canvasTarget: () => null,
    activeCanvasTarget: () => null,
    clearCanvasTarget: noop,
    invalidate: noop,
    hideLineInfo: noop,
    getSession: () => session,
    timeline: {
      viewport: { division: 4, gridCount: 9 },
      gestures: {
        hoverArea: undefined,
        pendingHold: null,
        clipboardMode: {},
        eventInteraction: { pending: null },
      },
      eventTypes: ["moveXEvents"],
      addAtCursor: nope,
      cancelPlacement: noop,
      quickPickAtCursor: nope,
    },
    eventInteraction: () => ({ pending: null, place: nope }),
    save: asyncNoop,
    travel: (direction) => undoCalls.push(direction),
    copySelection: noop,
    copySelectionAllLayers: noop,
    cutSelection: noop,
    pasteSelection: noop,
    jumpToClipboard: nope,
    clearClipboard: noop,
    selectEventLayer: noop,
    togglePlayback: asyncNoop,
    startPlayback: asyncNoop,
    stopPlayback: noop,
    stopPlaybackStay: noop,
    replayPlayback: asyncNoop,
    toggleNoteSnap: noop,
    toggleTimeSnap: noop,
    showLineInfo: noop,
    sampleSelection: nope,
    resetCamera: noop,
    toggleGameUi: noop,
    togglePreviewOnly: noop,
    beginPreviewAudition: noop,
    endPreviewAudition: noop,
    openMultiLinePanel: noop,
    captureCurve: noop,
    deleteSelection: noop,
    deleteCurveSelection: noop,
    currentBeat: () => 0,
    seekBeat: noop,
    stepLine: nope,
    reportError: (error) => {
      throw error;
    },
    prefixSequenceShortcut: {
      id: LINE_JUMP_SHORTCUT_ID,
      submit: noop,
    },
  });

  return {
    undoCalls,
    cleanup() {
      scope.dispose();
      disposeShortcuts();
      clearActiveSequencePreview();
      setEditorVisibility({ atHome: true, hasDocument: false, dirty: false, readOnly: false });
    },
  };
}

test("key trigger validation rejects pointer/wheel keys and sequence tokens fall back to Key[A-Z]", () => {
  assert.equal(validateScriptTrigger({ kind: "key", key: "MOUSE0", phase: "down" }).ok, false);
  assert.equal(validateScriptTrigger({ kind: "key", key: "WHEELUP", phase: "up" }).ok, false);
  assert.equal(
    scriptSequenceTokenOf({ key: "å", code: "KeyA", altKey: true }, "alphanumeric"),
    "A",
  );
  assert.equal(scriptSequenceTokenOf({ key: "å", code: "KeyA", altKey: true }, "digits"), null);
});

test("key-up triggers never misfire after normal shortcuts, text entry, or modifier sequences", async () => {
  const dom = await createInteractiveDom();
  const { session, cleanup: cleanupSession } = bindSessionWithNotes();
  const keyboard = await mountEditorKeyboard(session);

  const keyUpEvents = [];
  const seqEvents = [];
  const disposeUp = scriptTriggerRegistry.register("test:strict-key-up", {
    label: "Strict Key Up",
    triggers: [
      { kind: "key", key: "Z", modifiers: ["CTRL"], phase: "up" },
      { kind: "key", key: "ENTER", phase: "up" },
      { kind: "key", key: "CTRL", phase: "up" },
    ],
    invoke: (ctx) => keyUpEvents.push(ctx),
  });
  const disposeSeq = scriptTriggerRegistry.register("test:ctrl-seq-strict", {
    label: "Ctrl Seq",
    triggers: [{ kind: "modifier-sequence", modifier: "CTRL", inputKind: "digits" }],
    invoke: (ctx) => seqEvents.push(ctx),
  });

  try {
    // 1. Ctrl+Z consumed by built-in Undo must fire NEITHER Ctrl+Z key-up NOR bare Ctrl key-up.
    window.dispatchEvent(
      keyEvent("keydown", { key: "Control", code: "ControlLeft", ctrlKey: true }),
    );
    window.dispatchEvent(keyEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true }));
    window.dispatchEvent(keyEvent("keyup", { key: "z", code: "KeyZ", ctrlKey: true }));
    window.dispatchEvent(keyEvent("keyup", { key: "Control", code: "ControlLeft" }));
    assert.deepEqual(keyboard.undoCalls, ["undo"]);
    assert.equal(keyUpEvents.length, 0);

    // 2. Enter keydown inside text input followed by keyup over body must NOT fire Enter key-up.
    const input = document.createElement("input");
    input.type = "text";
    document.body.appendChild(input);
    window.dispatchEvent(keyEvent("keydown", { key: "Enter", code: "Enter" }, input));
    window.dispatchEvent(keyEvent("keyup", { key: "Enter", code: "Enter" }, document.body));
    assert.equal(keyUpEvents.length, 0);

    // 3. Ctrl+1+2 sequence must NOT also fire bare Ctrl key-up on release.
    window.dispatchEvent(
      keyEvent("keydown", { key: "Control", code: "ControlLeft", ctrlKey: true }),
    );
    window.dispatchEvent(keyEvent("keydown", { key: "1", code: "Digit1", ctrlKey: true }));
    window.dispatchEvent(keyEvent("keydown", { key: "2", code: "Digit2", ctrlKey: true }));
    window.dispatchEvent(keyEvent("keyup", { key: "Control", code: "ControlLeft" }));
    assert.equal(seqEvents.length, 1);
    assert.equal(seqEvents[0].text, "12");
    assert.equal(keyUpEvents.length, 0, "bare Ctrl key-up must be disarmed once a token is typed");

    // 4. A clean bare Ctrl tap with no other key pressed DOES fire bare Ctrl key-up once.
    window.dispatchEvent(
      keyEvent("keydown", { key: "Control", code: "ControlLeft", ctrlKey: true }),
    );
    window.dispatchEvent(keyEvent("keyup", { key: "Control", code: "ControlLeft" }));
    assert.deepEqual(keyUpEvents, [{ kind: "key", key: "CTRL", modifiers: [], phase: "up" }]);
  } finally {
    disposeUp();
    disposeSeq();
    keyboard.cleanup();
    cleanupSession();
    await dom.cleanup();
  }
});

test("dispatcher consumes repeated key triggers, survives trailing Backspace, and clears HUD on unregister", () => {
  const keyCalls = [];
  const seqCalls = [];
  const disposeKeys = scriptTriggerRegistry.register("test:repeat-keys", {
    label: "Repeat Keys",
    triggers: [
      { kind: "key", key: "J", modifiers: ["ALT"], phase: "down" },
      { kind: "key", key: "K", modifiers: ["ALT"], phase: "up" },
    ],
    invoke: (ctx) => keyCalls.push(ctx),
  });
  const disposeSeq = scriptTriggerRegistry.register("test:backspace-seq", {
    label: "Backspace Seq",
    triggers: [{ kind: "modifier-sequence", modifier: "CTRL", inputKind: "digits" }],
    invoke: (ctx) => seqCalls.push(ctx),
  });
  const disposeAlt = scriptTriggerRegistry.register("test:ephemeral-alt", {
    label: "Ephemeral Alt",
    triggers: [{ kind: "modifier-sequence", modifier: "ALT", inputKind: "digits" }],
    invoke: () => undefined,
  });
  const dispatcher = new ScriptGestureDispatcher();

  try {
    // Repeated keydown of down/up triggers is consumed without duplicate execution.
    assert.deepEqual(dispatcher.handleKeyDown({ key: "j", code: "KeyJ", altKey: true }), {
      handled: true,
      invokedCount: 1,
    });
    assert.deepEqual(
      dispatcher.handleKeyDown({ key: "j", code: "KeyJ", altKey: true, repeat: true }),
      { handled: true, invokedCount: 0 },
    );
    assert.deepEqual(dispatcher.handleKeyDown({ key: "k", code: "KeyK", altKey: true }), {
      handled: true,
      invokedCount: 0,
    });
    assert.deepEqual(
      dispatcher.handleKeyDown({ key: "k", code: "KeyK", altKey: true, repeat: true }),
      { handled: true, invokedCount: 0 },
    );
    dispatcher.handleKeyUp({ key: "k", code: "KeyK", altKey: true });
    assert.equal(keyCalls.length, 2);

    // Backspacing past empty keeps the held Ctrl sequence alive for new digits.
    dispatcher.handleKeyDown({ key: "Control", code: "ControlLeft", ctrlKey: true });
    dispatcher.handleKeyDown({ key: "1", code: "Digit1", ctrlKey: true });
    assert.equal(
      dispatcher.handleKeyDown({ key: "Backspace", code: "Backspace", ctrlKey: true }).handled,
      true,
    );
    assert.equal(
      dispatcher.handleKeyDown({ key: "Backspace", code: "Backspace", ctrlKey: true }).handled,
      true,
    );
    assert.equal(
      dispatcher.handleKeyDown({ key: "5", code: "Digit5", ctrlKey: true }).handled,
      true,
    );
    assert.equal(getActiveSequencePreview()?.text, "5");
    dispatcher.handleKeyUp({ key: "Control", code: "ControlLeft" });
    assert.equal(seqCalls.length, 1);
    assert.equal(seqCalls[0].number, 5);

    // Unregistering the script mid-sequence clears the HUD immediately.
    dispatcher.handleKeyDown({ key: "Alt", code: "AltLeft", altKey: true });
    dispatcher.handleKeyDown({ key: "7", code: "Digit7", altKey: true });
    assert.equal(getActiveSequencePreview()?.text, "7");
    disposeAlt();
    assert.equal(getActiveSequencePreview(), null);
  } finally {
    dispatcher.cancel();
    disposeKeys();
    disposeSeq();
    disposeAlt();
    clearActiveSequencePreview();
  }
});

test("alphanumeric CTRL trigger and overflowed invalid sequence do not swallow built-in lineJump", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  const { cleanup: cleanupSession } = bindSessionWithNotes();
  try {
    const dispatcher = new ScriptGestureDispatcher();
    const lineJumpSubmissions = [];
    const alphaCalls = [];
    const disposeAlpha = scriptTriggerRegistry.register("test:ctrl-alpha-coexist", {
      label: "Ctrl Alpha",
      triggers: [{ kind: "modifier-sequence", modifier: "CTRL", inputKind: "alphanumeric" }],
      invoke: (ctx) => alphaCalls.push(ctx),
    });
    const coexisting = {
      prefix: "CTRL",
      tokenOf: (event) =>
        /^Digit[0-9]$/.test(event.code ?? "") ? `DIGIT${event.code.slice(-1)}` : null,
      submit: (submission) => lineJumpSubmissions.push(submission),
    };
    try {
      dispatcher.handleKeyDown({ key: "Control", code: "ControlLeft", ctrlKey: true }, coexisting);
      dispatcher.handleKeyDown({ key: "1", code: "Digit1", ctrlKey: true }, coexisting);
      dispatcher.handleKeyDown({ key: "2", code: "Digit2", ctrlKey: true }, coexisting);
      dispatcher.handleKeyUp({ key: "Control", code: "ControlLeft" }, coexisting);
      assert.equal(alphaCalls.length, 1);
      assert.deepEqual(lineJumpSubmissions, [{ kind: "tokens", tokens: ["DIGIT1", "DIGIT2"] }]);

      // Overflow (>6 digits) still delivers invalid submission to lineJump instead of swallowing it.
      lineJumpSubmissions.length = 0;
      const disposeDigits = scriptTriggerRegistry.register("test:ctrl-digits-overflow", {
        label: "Ctrl Digits",
        triggers: [{ kind: "modifier-sequence", modifier: "CTRL", inputKind: "digits" }],
        invoke: () => undefined,
      });
      try {
        dispatcher.handleKeyDown(
          { key: "Control", code: "ControlLeft", ctrlKey: true },
          coexisting,
        );
        for (let i = 0; i < 7; i += 1) {
          dispatcher.handleKeyDown({ key: "1", code: "Digit1", ctrlKey: true }, coexisting);
        }
        dispatcher.handleKeyUp({ key: "Control", code: "ControlLeft" }, coexisting);
        assert.deepEqual(lineJumpSubmissions, [{ kind: "invalid" }]);
      } finally {
        disposeDigits();
      }
    } finally {
      disposeAlpha();
    }
  } finally {
    clearActiveSequencePreview();
    cleanupSession();
    await dom.cleanup();
  }
});
