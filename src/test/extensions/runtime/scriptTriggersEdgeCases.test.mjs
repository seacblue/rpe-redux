/**
 * Adversarial edge-case regression tests for declarative script triggers,
 * gesture dispatcher isolation, quick-run surface/text-entry safety, and
 * localized single-toast reporting for code and cancelled scripts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { redux } from "../../../core/api/index.ts";
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  LINE_JUMP_SHORTCUT_ID,
  QUICK_RUN_ACTIVE_SCRIPT_SHORTCUT_ID,
  registerEditorShortcuts,
} from "../../../core/edit/shortcuts/shortcutCatalog.ts";
import { setEditorVisibility } from "../../../core/edit/state/visibility.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import {
  clearActiveWorkbenchScript,
  connectActiveWorkbenchScriptNotifier,
  runActiveWorkbenchScript,
  setActiveWorkbenchScript,
} from "../../../core/extensions/activeWorkbenchScript.ts";
import { extensionCatalogKey } from "../../../core/extensions/i18n.ts";
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { ScriptGestureDispatcher } from "../../../core/extensions/scriptGestureDispatcher.ts";
import {
  clearActiveSequencePreview,
  getActiveSequencePreview,
  scriptSequenceTokenOf,
  scriptTriggerRegistry,
  validateScriptTrigger,
} from "../../../core/extensions/scriptTriggers.ts";
import { connectScriptUiHost } from "../../../core/extensions/scriptUi.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import { ResourceScope } from "../../../core/utils/resourceScope.ts";
import { isLocalShortcutSurface } from "../../../frontend/platform/shortcuts/focus.ts";
import { registerDeferredCatalogs } from "../../../i18n/deferred.ts";
import { registerExternalCatalog, setLanguage } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "../ui/tsxDomTestHarness.mjs";

installTsxLoader();
registerDeferredCatalogs();

/** Build a minimal manifest suitable for registering test scripts. */
function manifestFor(owner, capabilities = ["chart.read", "chart.write", "selection.read"]) {
  return {
    kind: "extension",
    id: owner,
    name: owner,
    version: "1.0.0",
    engines: { "rpe-redux": 1 },
    capabilities,
  };
}

/** Generate a process-unique owner id so tests never share registry entries. */
function uniqueOwner(label) {
  return `test.triggers.edge.${label}.${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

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

test("quick-run never fires inside text entry inputs (input, textarea, contenteditable) and stays blocked inside menus, dialogs, and pickers", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  const { session, cleanup: cleanupSession } = bindSessionWithNotes();
  const keyboard = await mountEditorKeyboard(session);

  try {
    let customRuns = 0;
    setActiveWorkbenchScript({
      key: "workbench-local:surface-guard",
      label: "Surface Guard",
      run: () => {
        customRuns += 1;
        return { ok: true, affectedCount: 0, status: "unchanged" };
      },
    });

    const workbenchCanvas = document.createElement("div");
    workbenchCanvas.setAttribute("data-redux-local-shortcuts", "true");
    document.body.appendChild(workbenchCanvas);

    // Inside input, textarea, and contenteditable: Ctrl+Shift+Enter, F5, and plain R must all be blocked.
    const workbenchInput = document.createElement("input");
    workbenchInput.type = "text";
    workbenchCanvas.appendChild(workbenchInput);
    const workbenchTextarea = document.createElement("textarea");
    workbenchCanvas.appendChild(workbenchTextarea);
    const editableDiv = document.createElement("div");
    editableDiv.setAttribute("contenteditable", "true");
    editableDiv.isContentEditable = true;
    workbenchCanvas.appendChild(editableDiv);

    for (const target of [workbenchInput, workbenchTextarea, editableDiv]) {
      window.dispatchEvent(
        keyEvent("keydown", { key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true }, target),
      );
    }
    shortcutRegistry.replaceAllBindings(QUICK_RUN_ACTIVE_SCRIPT_SHORTCUT_ID, ["F5"]);
    window.dispatchEvent(keyEvent("keydown", { key: "F5", code: "F5" }, workbenchInput));
    shortcutRegistry.replaceAllBindings(QUICK_RUN_ACTIVE_SCRIPT_SHORTCUT_ID, ["R"]);
    window.dispatchEvent(keyEvent("keydown", { key: "r", code: "KeyR" }, workbenchInput));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(customRuns, 0, "quick-run must never fire inside text entry controls");

    // Non-text workbench surface still runs both default and rebound quick-run bindings.
    window.dispatchEvent(keyEvent("keydown", { key: "r", code: "KeyR" }, workbenchCanvas));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(customRuns, 1, "rebound quick-run still runs on non-text workbench surfaces");
    shortcutRegistry.resetShortcut(QUICK_RUN_ACTIVE_SCRIPT_SHORTCUT_ID);
    window.dispatchEvent(
      keyEvent(
        "keydown",
        { key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true },
        workbenchCanvas,
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(customRuns, 2, "default quick-run still runs on non-text workbench surfaces");

    // Menus and dialogs (both standalone and nested inside workbench) must block quick-run.
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.appendChild(menu);
    window.dispatchEvent(
      keyEvent("keydown", { key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true }, menu),
    );
    const nestedDialog = document.createElement("div");
    nestedDialog.setAttribute("role", "dialog");
    workbenchCanvas.appendChild(nestedDialog);
    window.dispatchEvent(
      keyEvent(
        "keydown",
        { key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true },
        nestedDialog,
      ),
    );
    const standaloneDialog = document.createElement("div");
    standaloneDialog.setAttribute("role", "dialog");
    document.body.appendChild(standaloneDialog);
    window.dispatchEvent(
      keyEvent(
        "keydown",
        { key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true },
        standaloneDialog,
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(customRuns, 2, "menus and dialogs must block quick-run");

    // Picker listbox inside workbench blocks local shortcuts while inline listbox does not.
    const pickerListboxTarget = {
      closest(selector) {
        if (selector === "[data-redux-local-shortcuts]") {
          return this;
        }
        return selector.includes('[role="listbox"]:not([data-inline-shortcut-surface])')
          ? this
          : null;
      },
    };
    const inlineListboxTarget = {
      closest(selector) {
        return selector === "[data-redux-local-shortcuts]" ? this : null;
      },
    };
    assert.equal(isLocalShortcutSurface(pickerListboxTarget), false);
    assert.equal(isLocalShortcutSurface(inlineListboxTarget), true);
  } finally {
    shortcutRegistry.resetShortcut(QUICK_RUN_ACTIVE_SCRIPT_SHORTCUT_ID);
    clearActiveWorkbenchScript();
    keyboard.cleanup();
    cleanupSession();
    await dom.cleanup();
  }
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

test("quick-run localizes extension labels, reports code-script affected counts, deduplicates error toasts, and silences cancellation", async () => {
  setLanguage("en");
  const { session, cleanup: cleanupSession } = bindSessionWithNotes();
  const quickRunNotices = [];
  const hostNotices = [];
  const disconnectNotifier = connectActiveWorkbenchScriptNotifier((notice) =>
    quickRunNotices.push(notice),
  );
  const disconnectUiHost = connectScriptUiHost({
    notice: (_request, message, options) => hostNotices.push({ message, options }),
    confirm: async () => false,
    input: async () => null,
    select: async () => null,
    progress: () => ({ update() {}, done() {} }),
    guide: async () => ({ ok: false, cancelled: true }),
  });
  const owner = uniqueOwner("code-toast");
  const disposeCatalog = registerExternalCatalog(owner, {
    en: { [extensionCatalogKey(owner, "script.shift.label")]: "Localized Shift X" },
  });
  const controller = new AbortController();
  const disposeCode = scriptRegistry.register(
    owner,
    manifestFor(owner),
    {
      id: "shift",
      label: { key: "script.shift.label" },
      run(ctx) {
        const notes = ctx.editor.chart.snapshot().value?.judgeLineList[0]?.notes ?? [];
        const updates = notes.map((note) => ({
          id: note.id,
          patch: { positionX: note.positionX + 25 },
        }));
        ctx.editor.transaction.apply({ label: "Shift X", notes: { update: updates } });
      },
    },
    controller.signal,
    { en: { "script.shift.label": "Localized Shift X" } },
    () => redux,
  );
  const disposeBoom = scriptRegistry.register(
    owner,
    manifestFor(owner),
    {
      id: "boom",
      label: "Boom Script",
      run() {
        throw new Error("synthetic failure");
      },
    },
    controller.signal,
    undefined,
    () => redux,
  );
  let markWaitStarted;
  const waitStarted = new Promise((resolve) => {
    markWaitStarted = resolve;
  });
  const waitController = new AbortController();
  const disposeWait = scriptRegistry.register(
    owner,
    manifestFor(owner),
    {
      id: "wait-cancel",
      label: "Cancel Script",
      async run() {
        markWaitStarted();
        await new Promise(() => {});
      },
    },
    waitController.signal,
    undefined,
    () => redux,
  );

  try {
    // 1. JS code script reports real transaction affectedCount + localized label.
    const shiftSnapshot = scriptRegistry.list().find((entry) => entry.id === `${owner}:shift`);
    assert.ok(shiftSnapshot);
    setActiveWorkbenchScript({
      key: shiftSnapshot.id,
      label: shiftSnapshot.label,
      readOnly: true,
    });
    const shiftOutcome = await runActiveWorkbenchScript();
    assert.equal(shiftOutcome.ok, true);
    assert.ok((shiftOutcome.affectedCount ?? 0) >= 2);
    assert.equal(session.chart.judgeLineList[0].notes[0].positionX, 125);
    assert.equal(quickRunNotices.at(-1)?.level, "success");
    assert.match(quickRunNotices.at(-1)?.message ?? "", /Localized Shift X/);
    assert.match(
      quickRunNotices.at(-1)?.message ?? "",
      new RegExp(`${shiftOutcome.affectedCount} affected`),
    );

    // 2. Failed registered script emits ONE quick-run error toast (no duplicate host issue toast).
    quickRunNotices.length = 0;
    hostNotices.length = 0;
    setActiveWorkbenchScript({ key: `${owner}:boom`, label: "Boom Script" });
    const boomOutcome = await runActiveWorkbenchScript();
    assert.equal(boomOutcome.ok, false);
    assert.equal(quickRunNotices.length, 1);
    assert.equal(quickRunNotices[0].level, "error");
    assert.equal(hostNotices.length, 0, "scriptRegistry must not emit a duplicate error toast");

    // 3. Cancelled script returns cancelled: true and emits zero error toasts.
    quickRunNotices.length = 0;
    hostNotices.length = 0;
    setActiveWorkbenchScript({ key: `${owner}:wait-cancel`, label: "Cancel Script" });
    const pending = runActiveWorkbenchScript();
    await waitStarted;
    waitController.abort();
    const cancelOutcome = await pending;
    assert.equal(cancelOutcome.ok, false);
    assert.equal(cancelOutcome.cancelled, true);
    assert.equal(quickRunNotices.length, 0, "cancelled quick-run must not emit an error toast");
  } finally {
    clearActiveWorkbenchScript();
    disposeWait();
    disposeBoom();
    disposeCode();
    disposeCatalog();
    disconnectUiHost();
    disconnectNotifier();
    cleanupSession();
  }
});

test("workbench trigger overrides suppress built-in triggers without double execution, incremental sync preserves recording, and lineJump is not swallowed by alphanumeric or invalid sequences", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  const { cleanup: cleanupSession } = bindSessionWithNotes();
  const { writeScriptLibrary } =
    await import("../../../frontend/screens/editor/inspector/scripts/scriptLibrary.ts");
  const { syncWorkbenchLocalBindings, workbenchLocalShortcutId } =
    await import("../../../frontend/screens/editor/inspector/scripts/workbenchLocalBindings.ts");

  const owner = uniqueOwner("override-suppress");
  const controller = new AbortController();
  let runCount = 0;
  const disposeExt = scriptRegistry.register(
    owner,
    manifestFor(owner),
    {
      id: "single-fire",
      label: "Single Fire",
      triggers: [{ kind: "key", key: "P", modifiers: ["ALT"], phase: "down" }],
      run() {
        runCount += 1;
      },
    },
    controller.signal,
    undefined,
    () => redux,
  );

  try {
    const extKey = `${owner}:single-fire`;
    const dispatcher = new ScriptGestureDispatcher();

    // 1. Without override: built-in trigger runs once.
    writeScriptLibrary({ folders: [], scripts: [], drafts: {} });
    syncWorkbenchLocalBindings();
    dispatcher.handleKeyDown({ key: "p", code: "KeyP", altKey: true });
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(runCount, 1);

    // 2. With workbench override matching same key: original built-in is suppressed -> still runs ONCE.
    writeScriptLibrary({
      folders: [],
      scripts: [],
      drafts: {},
      triggers: {
        [extKey]: [{ kind: "key", key: "P", modifiers: ["ALT"], phase: "down", enabled: true }],
      },
    });
    syncWorkbenchLocalBindings();
    assert.equal(
      scriptTriggerRegistry.list().filter((entry) => entry.scriptKey === extKey).length,
      0,
      "built-in trigger key must be suppressed while workbench override is active",
    );
    dispatcher.handleKeyDown({ key: "p", code: "KeyP", altKey: true });
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(runCount, 2, "overridden extension script must execute once, not twice");

    // 3. Clearing the override restores the original built-in trigger.
    writeScriptLibrary({ folders: [], scripts: [], drafts: {}, triggers: {} });
    syncWorkbenchLocalBindings();
    assert.equal(
      scriptTriggerRegistry.list().filter((entry) => entry.scriptKey === extKey).length,
      1,
      "clearing override must restore the built-in trigger",
    );
    dispatcher.handleKeyDown({ key: "p", code: "KeyP", altKey: true });
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(runCount, 3);

    // 4. Incremental syncWorkbenchLocalBindings must not dispose unchanged local shortcuts.
    writeScriptLibrary({
      folders: [],
      scripts: [{ id: "stay-alive", name: "Stay Alive", folder: "", steps: [] }],
      drafts: {},
    });
    syncWorkbenchLocalBindings();
    const localShortcutId = workbenchLocalShortcutId("stay-alive");
    let sawMissingDuringSync = false;
    const unsubscribeCheck = shortcutRegistry.subscribe(() => {
      if (!shortcutRegistry.has(localShortcutId)) {
        sawMissingDuringSync = true;
      }
    });
    try {
      writeScriptLibrary({
        folders: [],
        scripts: [
          {
            id: "stay-alive",
            name: "Stay Alive",
            folder: "",
            steps: [{ op: "notice", message: "edited" }],
          },
          { id: "other-script", name: "Other Script", folder: "", steps: [] },
        ],
        drafts: {},
      });
      syncWorkbenchLocalBindings();
    } finally {
      unsubscribeCheck();
    }
    assert.equal(
      sawMissingDuringSync,
      false,
      "incremental binding sync must never briefly unregister an unchanged local shortcut",
    );

    // 5. Alphanumeric CTRL trigger and overflowed invalid sequence must not swallow built-in lineJump.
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
    writeScriptLibrary({ folders: [], scripts: [], drafts: {} });
    syncWorkbenchLocalBindings();
    disposeExt();
    clearActiveSequencePreview();
    cleanupSession();
    await dom.cleanup();
  }
});
