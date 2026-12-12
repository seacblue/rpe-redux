/**
 * Verifies declarative script triggers, hold-modifier sequence capture, live
 * HUD preview state, key down/up triggers, active workbench script quick-run
 * (including live drafts, built-in read-only scripts, and local-shortcuts
 * passthrough), legacy script compatibility, and reusable shortcut binding UI.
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
  getActiveWorkbenchScript,
  runActiveWorkbenchScript,
  setActiveWorkbenchScript,
} from "../../../core/extensions/activeWorkbenchScript.ts";
import { dataOnlyDefinition } from "../../../core/extensions/extensionRuntimeSupport.ts";
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { ScriptGestureDispatcher } from "../../../core/extensions/scriptGestureDispatcher.ts";
import {
  clearActiveSequencePreview,
  getActiveSequencePreview,
  normalizeScriptTriggers,
  scriptTriggerRegistry,
  setActiveSequencePreview,
  validateScriptTrigger,
} from "../../../core/extensions/scriptTriggers.ts";
import { programFromSteps } from "../../../core/extensions/stepProgram.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import { ResourceScope } from "../../../core/utils/resourceScope.ts";
import { registerDeferredCatalogs } from "../../../i18n/deferred.ts";
import { setLanguage } from "../../../i18n/index.ts";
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
  return `test.triggers.${label}.${Date.now()}-${Math.random().toString(16).slice(2)}`;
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
  const lineJumpSubmissions = [];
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
      tokenOf: (event) => {
        const code = event.code ?? "";
        if (/^Digit[0-9]$/.test(code)) {
          return `DIGIT${code.slice(-1)}`;
        }
        return /^Numpad[0-9]$/.test(code) ? `NUMPAD${code.slice(-1)}` : null;
      },
      submit: (submission) => lineJumpSubmissions.push(submission),
    },
  });

  return {
    undoCalls,
    lineJumpSubmissions,
    cleanup() {
      scope.dispose();
      disposeShortcuts();
      clearActiveSequencePreview();
      setEditorVisibility({ atHome: true, hasDocument: false, dirty: false, readOnly: false });
    },
  };
}

test("trigger normalization tolerates undefined/legacy inputs and validates trigger shapes", () => {
  assert.deepEqual(normalizeScriptTriggers(undefined), []);
  assert.deepEqual(normalizeScriptTriggers(null), []);
  assert.deepEqual(normalizeScriptTriggers("legacy"), []);
  assert.deepEqual(normalizeScriptTriggers([]), []);

  const normalized = normalizeScriptTriggers([
    { kind: "modifier-sequence", modifier: "ctrl" },
    { kind: "modifier-sequence", modifier: "CTRL", inputKind: "digits" }, // duplicate
    { kind: "modifier-sequence", modifier: "alt", inputKind: "alphanumeric", enabled: false },
    { kind: "key", key: "k", modifiers: ["shift", "ctrl"], phase: "down" },
    { kind: "key", key: "bad-key", phase: "down" },
    { kind: "unknown" },
    null,
  ]);
  assert.equal(normalized.length, 3);
  assert.deepEqual(normalized[0], {
    kind: "modifier-sequence",
    modifier: "CTRL",
    inputKind: "digits",
    enabled: true,
  });
  assert.deepEqual(normalized[1], {
    kind: "modifier-sequence",
    modifier: "ALT",
    inputKind: "alphanumeric",
    enabled: false,
  });
  assert.deepEqual(normalized[2], {
    kind: "key",
    key: "K",
    modifiers: ["CTRL", "SHIFT"],
    phase: "down",
    enabled: true,
  });

  assert.equal(validateScriptTrigger({ kind: "key", key: "G", phase: "hold" }).ok, false);
  assert.equal(validateScriptTrigger({ kind: "modifier-sequence", modifier: "SPACE" }).ok, false);
});

test("legacy scripts without triggers register and run unchanged", async () => {
  const { cleanup } = bindSessionWithNotes();
  const owner = uniqueOwner("legacy");
  const controller = new AbortController();
  let ran = false;
  let observedTrigger = "unset";

  const dispose = scriptRegistry.register(
    owner,
    manifestFor(owner),
    {
      id: "legacy-code",
      label: "Legacy Script",
      run(ctx) {
        ran = true;
        observedTrigger = ctx.trigger;
      },
    },
    controller.signal,
    undefined,
    () => redux,
  );

  // Also verify data-only legacy manifests without `triggers`.
  const legacyManifest = {
    kind: "extension",
    id: `${owner}.data`,
    name: "Legacy Data",
    version: "1.0.0",
    engines: { "rpe-redux": 1 },
    capabilities: ["scripts"],
    scripts: [
      {
        id: "step-only",
        label: "Step Only",
        steps: [{ op: "notice", message: "hello" }],
      },
    ],
  };
  const registeredDataScripts = [];
  dataOnlyDefinition(legacyManifest).activate({
    i18n: { text: (value) => (typeof value === "string" ? value : value.key) },
    scripts: {
      register(definition) {
        registeredDataScripts.push(definition);
        return () => undefined;
      },
    },
    addCleanup: () => undefined,
  });

  try {
    const key = `${owner}:legacy-code`;
    const snapshot = scriptRegistry.list().find((entry) => entry.id === key);
    assert.ok(snapshot);
    assert.equal(snapshot.triggers, undefined);
    assert.deepEqual(scriptTriggerRegistry.listByScript(key), []);

    const result = await scriptRegistry.run(key);
    assert.deepEqual(result, { ok: true });
    assert.equal(ran, true);
    assert.equal(observedTrigger, undefined);

    assert.equal(registeredDataScripts.length, 1);
    assert.equal(registeredDataScripts[0].triggers, undefined);
  } finally {
    dispose();
    cleanup();
  }
});

test("hold-modifier sequence captures Ctrl+1+2+release, updates live HUD, edits on Backspace, and cancels on Escape", () => {
  const received = [];
  const previews = [];
  const disposeTrigger = scriptTriggerRegistry.register("test:line-jump-custom", {
    label: "Switch Line Script",
    triggers: [{ kind: "modifier-sequence", modifier: "CTRL", inputKind: "digits" }],
    invoke: (context) => received.push(context),
  });
  const dispatcher = new ScriptGestureDispatcher({
    publishPreview: (preview) => {
      setActiveSequencePreview(preview);
      previews.push(preview);
    },
  });

  try {
    // Hold Ctrl -> press 1 -> press 2 -> release Ctrl.
    assert.equal(
      dispatcher.handleKeyDown({ key: "Control", code: "ControlLeft", ctrlKey: true }).handled,
      false,
    );
    assert.equal(getActiveSequencePreview(), null, "bare Ctrl must not flash the HUD");

    assert.equal(
      dispatcher.handleKeyDown({ key: "1", code: "Digit1", ctrlKey: true }).handled,
      true,
    );
    assert.equal(getActiveSequencePreview()?.text, "1");
    assert.equal(getActiveSequencePreview()?.modifier, "CTRL");

    assert.equal(
      dispatcher.handleKeyDown({ key: "2", code: "Digit2", ctrlKey: true }).handled,
      true,
    );
    assert.equal(getActiveSequencePreview()?.text, "12");
    assert.deepEqual(getActiveSequencePreview()?.labels, ["Switch Line Script"]);

    dispatcher.handleKeyUp({ key: "Control", code: "ControlLeft" });
    assert.equal(getActiveSequencePreview(), null, "HUD must clear on release");
    assert.equal(received.length, 1);
    assert.deepEqual(received[0], {
      kind: "modifier-sequence",
      modifier: "CTRL",
      text: "12",
      number: 12,
      tokens: ["DIGIT1", "DIGIT2"],
    });

    // Backspace edits the live sequence; Escape (even with Ctrl still held) cancels it.
    dispatcher.handleKeyDown({ key: "Control", code: "ControlLeft", ctrlKey: true });
    dispatcher.handleKeyDown({ key: "3", code: "Numpad3", ctrlKey: true });
    dispatcher.handleKeyDown({ key: "4", code: "Digit4", ctrlKey: true });
    assert.equal(getActiveSequencePreview()?.text, "34");
    assert.equal(
      dispatcher.handleKeyDown({ key: "Backspace", code: "Backspace", ctrlKey: true }).handled,
      true,
    );
    assert.equal(getActiveSequencePreview()?.text, "3");
    assert.equal(dispatcher.handleEscape({ key: "Escape", code: "Escape", ctrlKey: true }), true);
    assert.equal(getActiveSequencePreview(), null, "Escape must clear the HUD");
    dispatcher.handleKeyUp({ key: "Control", code: "ControlLeft" });
    assert.equal(received.length, 1, "cancelled sequence must not fire on modifier release");

    // Overflow (>6 tokens) flags HUD overflow and must not invoke the script on release.
    dispatcher.handleKeyDown({ key: "Control", code: "ControlLeft", ctrlKey: true });
    for (let i = 0; i < 7; i += 1) {
      dispatcher.handleKeyDown({ key: "1", code: "Digit1", ctrlKey: true });
    }
    assert.equal(getActiveSequencePreview()?.overflow, true);
    dispatcher.handleKeyUp({ key: "Control", code: "ControlLeft" });
    assert.equal(getActiveSequencePreview(), null);
    assert.equal(received.length, 1, "overflowed sequence must not invoke script");
  } finally {
    dispatcher.cancel();
    disposeTrigger();
    clearActiveSequencePreview();
  }
});

test("editorKeyboard dispatches modifier sequences and key down/up triggers without swallowing Ctrl+Z", async () => {
  const dom = await createInteractiveDom();
  const { session, cleanup: cleanupSession } = bindSessionWithNotes();
  const keyboard = await mountEditorKeyboard(session);

  const ctrlSeqCalls = [];
  const altAlphaCalls = [];
  const keyEvents = [];
  const disposeCtrl = scriptTriggerRegistry.register("test:ctrl-digits", {
    label: "Ctrl Digits",
    triggers: [{ kind: "modifier-sequence", modifier: "CTRL", inputKind: "digits" }],
    invoke: (ctx) => ctrlSeqCalls.push(ctx),
  });
  const disposeAlt = scriptTriggerRegistry.register("test:alt-alpha", {
    label: "Alt Alpha",
    triggers: [{ kind: "modifier-sequence", modifier: "ALT", inputKind: "alphanumeric" }],
    invoke: (ctx) => altAlphaCalls.push(ctx),
  });
  const disposeKeys = scriptTriggerRegistry.register("test:key-edges", {
    label: "Key Edges",
    triggers: [
      { kind: "key", key: "K", modifiers: ["ALT"], phase: "down" },
      { kind: "key", key: "K", modifiers: ["ALT"], phase: "up" },
    ],
    invoke: (ctx) => keyEvents.push(ctx),
  });

  try {
    // 1. Ctrl+Z must execute normal Undo and never trigger the Ctrl sequence.
    window.dispatchEvent(
      keyEvent("keydown", { key: "Control", code: "ControlLeft", ctrlKey: true }),
    );
    window.dispatchEvent(keyEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true }));
    window.dispatchEvent(keyEvent("keyup", { key: "z", code: "KeyZ", ctrlKey: true }));
    window.dispatchEvent(keyEvent("keyup", { key: "Control", code: "ControlLeft" }));
    assert.deepEqual(keyboard.undoCalls, ["undo"]);
    assert.equal(ctrlSeqCalls.length, 0);
    assert.equal(getActiveSequencePreview(), null);

    // 2. Ctrl + 1 + 2 + release invokes script with text "12", number 12, and yields built-in line jump.
    window.dispatchEvent(
      keyEvent("keydown", { key: "Control", code: "ControlLeft", ctrlKey: true }),
    );
    window.dispatchEvent(keyEvent("keydown", { key: "1", code: "Digit1", ctrlKey: true }));
    window.dispatchEvent(keyEvent("keydown", { key: "2", code: "Digit2", ctrlKey: true }));
    assert.equal(getActiveSequencePreview()?.text, "12");
    window.dispatchEvent(keyEvent("keyup", { key: "Control", code: "ControlLeft" }));
    assert.equal(ctrlSeqCalls.length, 1);
    assert.equal(ctrlSeqCalls[0].text, "12");
    assert.equal(ctrlSeqCalls[0].number, 12);
    assert.equal(keyboard.lineJumpSubmissions.length, 0);

    // 3. Removing the Ctrl script trigger restores built-in Ctrl line jump cleanly,
    //    while Alt alphanumeric script triggers continue coexisting independently.
    disposeCtrl();
    window.dispatchEvent(
      keyEvent("keydown", { key: "Control", code: "ControlLeft", ctrlKey: true }),
    );
    window.dispatchEvent(keyEvent("keydown", { key: "4", code: "Digit4", ctrlKey: true }));
    window.dispatchEvent(keyEvent("keyup", { key: "Control", code: "ControlLeft" }));
    assert.deepEqual(keyboard.lineJumpSubmissions, [{ kind: "tokens", tokens: ["DIGIT4"] }]);

    window.dispatchEvent(keyEvent("keydown", { key: "Alt", code: "AltLeft", altKey: true }));
    window.dispatchEvent(keyEvent("keydown", { key: "a", code: "KeyA", altKey: true }));
    window.dispatchEvent(keyEvent("keydown", { key: "5", code: "Digit5", altKey: true }));
    assert.equal(getActiveSequencePreview()?.text, "A5");
    window.dispatchEvent(keyEvent("keyup", { key: "Alt", code: "AltLeft" }));
    assert.equal(altAlphaCalls.length, 1);
    assert.deepEqual(altAlphaCalls[0], {
      kind: "modifier-sequence",
      modifier: "ALT",
      text: "A5",
      number: null,
      tokens: ["A", "DIGIT5"],
    });

    // 4. Key-down and key-up triggers fire on their respective phases (ignoring key repeat)
    //    and key-up still fires once even if Alt is released before K.
    window.dispatchEvent(keyEvent("keydown", { key: "k", code: "KeyK", altKey: true }));
    window.dispatchEvent(
      keyEvent("keydown", { key: "k", code: "KeyK", altKey: true, repeat: true }),
    );
    window.dispatchEvent(keyEvent("keyup", { key: "Alt", code: "AltLeft" }));
    window.dispatchEvent(keyEvent("keyup", { key: "k", code: "KeyK" }));
    assert.deepEqual(keyEvents, [
      { kind: "key", key: "K", modifiers: ["ALT"], phase: "down" },
      { kind: "key", key: "K", modifiers: ["ALT"], phase: "up" },
    ]);

    // 5. Key triggers do not fire inside text entry inputs.
    const input = document.createElement("input");
    input.type = "text";
    document.body.appendChild(input);
    window.dispatchEvent(keyEvent("keydown", { key: "k", code: "KeyK", altKey: true }, input));
    window.dispatchEvent(keyEvent("keyup", { key: "k", code: "KeyK", altKey: true }, input));
    assert.equal(keyEvents.length, 2);
  } finally {
    disposeCtrl();
    disposeAlt();
    disposeKeys();
    keyboard.cleanup();
    cleanupSession();
    await dom.cleanup();
  }
});

test("scriptRegistry wires declarative triggers and injects trigger context into code and parameter scripts", async () => {
  const { cleanup } = bindSessionWithNotes();
  const owner = uniqueOwner("registry-trigger");
  const controller = new AbortController();
  const receivedContexts = [];
  const receivedParams = [];

  const disposeCode = scriptRegistry.register(
    owner,
    manifestFor(owner),
    {
      id: "jump-trigger",
      label: "Trigger Code Script",
      parameters: {
        parameters: {
          triggerNumber: { kind: "number", default: 0 },
          triggerText: { kind: "text", default: "" },
        },
      },
      triggers: [{ kind: "modifier-sequence", modifier: "SHIFT", inputKind: "digits" }],
      run(ctx) {
        receivedContexts.push(ctx.trigger);
        receivedParams.push(ctx.params);
      },
    },
    controller.signal,
    undefined,
    () => redux,
  );

  try {
    const key = `${owner}:jump-trigger`;
    assert.equal(scriptTriggerRegistry.hasActiveModifierSequence("SHIFT"), true);
    const dispatcher = new ScriptGestureDispatcher();
    dispatcher.handleKeyDown({ key: "Shift", code: "ShiftLeft", shiftKey: true });
    dispatcher.handleKeyDown({ key: "9", code: "Digit9", shiftKey: true });
    dispatcher.handleKeyUp({ key: "Shift", code: "ShiftLeft" });
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(receivedContexts.length, 1);
    assert.deepEqual(receivedContexts[0], {
      kind: "modifier-sequence",
      modifier: "SHIFT",
      text: "9",
      number: 9,
      tokens: ["DIGIT9"],
    });
    assert.deepEqual(receivedParams[0], { triggerNumber: 9, triggerText: "9" });
    assert.equal(scriptTriggerRegistry.listByScript(key).length, 1);
  } finally {
    disposeCode();
    assert.equal(scriptTriggerRegistry.listByScript(`${owner}:jump-trigger`).length, 0);
    clearActiveSequencePreview();
    cleanup();
  }
});

test("activeWorkbenchScript quick-run executes live draft, supports built-in read-only, and emits affected-count Toast", async () => {
  setLanguage("en");
  const { session, cleanup: cleanupSession } = bindSessionWithNotes();

  const notices = [];
  const disconnectNotifier = connectActiveWorkbenchScriptNotifier((notice) => notices.push(notice));
  const owner = uniqueOwner("quickrun");
  const controller = new AbortController();

  // Registered program flips selected notes to Fake (`isFake = 1`).
  const savedProgram = programFromSteps([
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note" },
            name: "isFake",
          },
          value: 1,
        },
      ],
    },
  ]);
  // Live unsaved draft instead mirrors X (`positionX = -positionX`).
  const liveDraftProgram = programFromSteps([
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: "notes" },
      binding: "note",
      steps: [
        {
          op: "assign",
          target: {
            kind: "member",
            receiver: { kind: "identifier", name: "note" },
            name: "positionX",
          },
          value: {
            kind: "unary",
            operator: "negate",
            value: {
              kind: "member",
              receiver: { kind: "identifier", name: "note" },
              name: "positionX",
            },
          },
        },
      ],
    },
  ]);

  const disposeScript = scriptRegistry.register(
    owner,
    manifestFor(owner),
    {
      id: "editable-script",
      label: "Mirror Draft",
      program: savedProgram,
    },
    controller.signal,
    undefined,
    () => redux,
  );

  try {
    // 1. No active script -> info toast.
    clearActiveWorkbenchScript();
    const emptyOutcome = await runActiveWorkbenchScript();
    assert.equal(emptyOutcome.ok, false);
    assert.equal(notices.at(-1)?.level, "info");

    // 2. Editable script with live draft `programOverride` runs the draft, not the saved program.
    const key = `${owner}:editable-script`;
    setActiveWorkbenchScript({
      key,
      label: "Mirror Draft",
      getProgramOverride: () => liveDraftProgram,
    });
    assert.equal(getActiveWorkbenchScript()?.key, key);

    const draftOutcome = await runActiveWorkbenchScript();
    assert.equal(draftOutcome.ok, true, `draftOutcome failed: ${draftOutcome.reason ?? ""}`);
    assert.ok((draftOutcome.affectedCount ?? 0) >= 2);
    assert.equal(session.chart.judgeLineList[0].notes[0].positionX, -100);
    assert.equal(session.chart.judgeLineList[0].notes[1].positionX, 120);
    assert.equal(session.chart.judgeLineList[0].notes[0].isFake, 0, "saved program must not run");
    assert.equal(notices.at(-1)?.level, "success");
    assert.match(notices.at(-1)?.message ?? "", /Mirror Draft/);
    assert.match(notices.at(-1)?.message ?? "", new RegExp(String(draftOutcome.affectedCount)));

    // 3. Built-in read-only script ignores draft overrides and runs its registered program.
    setActiveWorkbenchScript({
      key,
      label: "Built-in Fake",
      readOnly: true,
      getProgramOverride: () => liveDraftProgram,
    });
    const builtinOutcome = await runActiveWorkbenchScript();
    assert.equal(builtinOutcome.ok, true, `builtinOutcome failed: ${builtinOutcome.reason ?? ""}`);
    assert.ok((builtinOutcome.affectedCount ?? 0) >= 2);
    assert.equal(session.chart.judgeLineList[0].notes[0].isFake, 1);
    assert.equal(session.chart.judgeLineList[0].notes[0].positionX, -100);

    // 4. clearActiveWorkbenchScript(otherKey) preserves active target; matching key clears it.
    clearActiveWorkbenchScript("unrelated:key");
    assert.equal(getActiveWorkbenchScript()?.key, key);
    clearActiveWorkbenchScript(key);
    assert.equal(getActiveWorkbenchScript(), null);

    // 5. Concurrent quick-run call is rejected cleanly while a run is already in flight.
    let finishFirst;
    setActiveWorkbenchScript({
      key: "workbench-local:slow",
      label: "Slow Script",
      run: () =>
        new Promise((resolve) => {
          finishFirst = () => resolve({ ok: true, affectedCount: 1 });
        }),
    });
    const first = runActiveWorkbenchScript();
    const second = await runActiveWorkbenchScript();
    assert.equal(second.ok, false);
    assert.match(second.reason ?? "", /already running/i);
    finishFirst();
    const firstResult = await first;
    assert.equal(firstResult.ok, true);
    assert.equal(firstResult.affectedCount, 1);
  } finally {
    clearActiveWorkbenchScript();
    disconnectNotifier();
    disposeScript();
    cleanupSession();
  }
});

test("Ctrl+Shift+Enter quick-run works on both main chart and inside script workbench local-shortcuts", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  const { session, cleanup: cleanupSession } = bindSessionWithNotes();
  const keyboard = await mountEditorKeyboard(session);
  const notices = [];
  const disconnectNotifier = connectActiveWorkbenchScriptNotifier((notice) => notices.push(notice));

  try {
    let customRuns = 0;
    setActiveWorkbenchScript({
      key: "workbench-local:custom-1",
      label: "Local Flow",
      run: () => {
        customRuns += 1;
        return { ok: true, affectedCount: 0, status: "unchanged" };
      },
    });
    assert.ok(shortcutRegistry.has(QUICK_RUN_ACTIVE_SCRIPT_SHORTCUT_ID));

    // Main chart surface.
    window.dispatchEvent(
      keyEvent("keydown", { key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(customRuns, 1);
    assert.match(notices.at(-1)?.message ?? "", /0 affected/);

    // Key repeat must not trigger duplicate runs.
    window.dispatchEvent(
      keyEvent("keydown", {
        key: "Enter",
        code: "Enter",
        ctrlKey: true,
        shiftKey: true,
        repeat: true,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(customRuns, 1);

    // Inside script workbench local-shortcut container: Ctrl+Shift+Enter runs, Ctrl+Z stays isolated!
    const workbenchCanvas = document.createElement("div");
    workbenchCanvas.setAttribute("data-redux-local-shortcuts", "true");
    document.body.appendChild(workbenchCanvas);

    window.dispatchEvent(
      keyEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true }, workbenchCanvas),
    );
    assert.equal(keyboard.undoCalls.length, 0, "global Ctrl+Z must remain isolated in workbench");

    window.dispatchEvent(
      keyEvent(
        "keydown",
        { key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true },
        workbenchCanvas,
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(customRuns, 2);
  } finally {
    clearActiveWorkbenchScript();
    disconnectNotifier();
    keyboard.cleanup();
    cleanupSession();
    await dom.cleanup();
  }
});
