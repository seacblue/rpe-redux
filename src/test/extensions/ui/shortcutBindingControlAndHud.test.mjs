/**
 * Verifies interactive rendering and bidirectional synchronization of
 * `ShortcutBindingControl` (compact standalone + `ShortcutsSettings` rows)
 * and the floating `ScriptSequenceHud` pill.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import {
  clearActiveWorkbenchScript,
  setActiveWorkbenchScript,
} from "../../../core/extensions/activeWorkbenchScript.ts";
import {
  LINE_JUMP_SHORTCUT_ID,
  registerEditorShortcuts,
} from "../../../core/edit/shortcuts/shortcutCatalog.ts";
import { setEditorVisibility } from "../../../core/edit/state/visibility.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import {
  clearActiveSequencePreview,
  setActiveSequencePreview,
} from "../../../core/extensions/scriptTriggers.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import { ResourceScope } from "../../../core/utils/resourceScope.ts";
import { registerDeferredCatalogs } from "../../../i18n/deferred.ts";
import { setLanguage } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "./tsxDomTestHarness.mjs";

installTsxLoader();
registerDeferredCatalogs();

test("ShortcutBindingControl stays bidirectionally synced with ShortcutsSettings and supports capture/reset", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  const prevMatchMedia = globalThis.matchMedia;
  globalThis.matchMedia = dom.window.matchMedia;
  const dialogProto = globalThis.HTMLDialogElement.prototype;
  const originalShow = dialogProto.show;
  if (typeof dialogProto.show !== "function") {
    dialogProto.show = function show() {
      this.open = true;
      this.setAttribute("open", "");
    };
  }
  const { ShortcutBindingControl } =
    await import("../../../frontend/screens/settings/shortcuts/ShortcutBindingControl.tsx");
  const { ShortcutsSettings } =
    await import("../../../frontend/screens/settings/shortcuts/ShortcutsSettings.tsx");

  const category = shortcutRegistry.registerCategory({
    id: "test.shortcutControl",
    title: "Test Scripts",
    order: 999,
  });
  const shortcutId = "test.shortcutControl.sampleScript";
  const disposeShortcut = shortcutRegistry.registerShortcut({
    id: shortcutId,
    category: category.id,
    title: "Sample Script",
    defaults: [],
    scope: "editor",
  });

  try {
    await dom.render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(ShortcutBindingControl, { shortcutId, compact: true }),
        React.createElement(ShortcutsSettings, { query: "Sample Script" }),
      ),
    );

    const compactControl = [
      ...dom.container.querySelectorAll(".redux-shortcut-binding-control"),
    ].find((node) => node.getAttribute("data-shortcut-control") === shortcutId);
    const settingsRow = [...dom.container.querySelectorAll(".redux-shortcut-row")].find(
      (node) => node.getAttribute("data-command") === shortcutId,
    );
    assert.ok(compactControl, "compact ShortcutBindingControl should render");
    assert.ok(settingsRow, "ShortcutsSettings row should render");

    // Unbound compact control shows the empty bind button.
    assert.ok(compactControl.querySelector('[data-shortcut-empty-trigger="true"]'));

    // Updating the registry (simulating Settings change) immediately updates BOTH controls.
    await dom.act(async () => {
      shortcutRegistry.addBinding(shortcutId, { key: "F8", modifiers: ["CTRL", "ALT"] });
    });
    assert.ok(compactControl.querySelector('[data-binding="CTRL+ALT+F8"]'));
    assert.ok(settingsRow.querySelector('[data-binding="CTRL+ALT+F8"]'));
    assert.equal(compactControl.querySelector('[data-shortcut-empty-trigger="true"]'), null);

    // Clicking the chip in the compact control opens capture modal, pressing F9 + Save
    // persists to shortcutRegistry and syncs back to ShortcutsSettings.
    const captureBtn = compactControl.querySelector(".redux-shortcut-capture");
    assert.ok(captureBtn);
    await dom.act(async () => {
      captureBtn.click();
    });
    await dom.act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "F9", code: "F9" }));
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "F9", code: "F9" }));
    });
    const saveButton = [
      ...dom.document.querySelectorAll("dialog[open] [data-shortcut-actions] button"),
    ].at(-1);
    assert.ok(saveButton, "capture modal Save button should render");
    await dom.act(async () => {
      saveButton.click();
    });
    assert.deepEqual(shortcutRegistry.bindingsOf(shortcutId), [{ key: "F9", modifiers: [] }]);
    assert.ok(compactControl.querySelector('[data-binding="F9"]'));
    assert.ok(settingsRow.querySelector('[data-binding="F9"]'));

    // Clicking Reset restores empty defaults and re-shows the compact bind button.
    const resetBtn = compactControl.querySelector(".redux-shortcut-reset");
    assert.ok(resetBtn, "reset button should render while overridden");
    await dom.act(async () => {
      resetBtn.click();
    });
    assert.deepEqual(shortcutRegistry.bindingsOf(shortcutId), []);
    assert.ok(compactControl.querySelector('[data-shortcut-empty-trigger="true"]'));
    assert.equal(settingsRow.querySelector(".redux-shortcut-chip"), null);
  } finally {
    await dom.cleanup();
    if (originalShow === undefined) {
      delete dialogProto.show;
    } else {
      dialogProto.show = originalShow;
    }
    if (prevMatchMedia === undefined) {
      delete globalThis.matchMedia;
    } else {
      globalThis.matchMedia = prevMatchMedia;
    }
    shortcutRegistry.resetShortcut(shortcutId);
    disposeShortcut();
    category.dispose();
  }
});

test("ScriptSequenceHud renders live modifier + sequence tokens, overflow state, and clears when idle", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  const { ScriptSequenceHud } = await import("../../../frontend/platform/ScriptSequenceHud.tsx");

  try {
    await dom.render(React.createElement(ScriptSequenceHud, null));
    assert.equal(dom.container.querySelector(".redux-script-sequence-hud"), null);

    await dom.act(async () => {
      setActiveSequencePreview({
        modifier: "CTRL",
        tokens: ["DIGIT1", "DIGIT2"],
        text: "12",
        source: "script",
        labels: ["Quick Line"],
        overflow: false,
      });
    });
    const hud = dom.container.querySelector(".redux-script-sequence-hud");
    assert.ok(hud);
    assert.equal(hud.getAttribute("data-modifier"), "CTRL");
    assert.equal(hud.getAttribute("data-overflow"), "false");
    assert.equal(hud.querySelector('[data-sequence-text="12"]')?.textContent, "12");
    assert.equal(hud.querySelector(".redux-script-sequence-hud-target")?.textContent, "Quick Line");

    await dom.act(async () => {
      setActiveSequencePreview({
        modifier: "ALT",
        tokens: ["DIGIT1", "DIGIT2", "DIGIT3", "DIGIT4", "DIGIT5", "DIGIT6"],
        text: "123456",
        source: "script",
        labels: ["Script A", "Script B"],
        overflow: true,
      });
    });
    const overflowHud = dom.container.querySelector(".redux-script-sequence-hud");
    assert.ok(overflowHud);
    assert.equal(overflowHud.getAttribute("data-modifier"), "ALT");
    assert.equal(overflowHud.getAttribute("data-overflow"), "true");

    await dom.act(async () => {
      clearActiveSequencePreview();
    });
    assert.equal(dom.container.querySelector(".redux-script-sequence-hud"), null);
  } finally {
    await dom.cleanup();
    clearActiveSequencePreview();
  }
});

test("Standalone ShortcutBindingControl releases recording lock on unregister, prop change, and captures Ctrl+Shift+Enter without firing quick-run", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  const prevMatchMedia = globalThis.matchMedia;
  globalThis.matchMedia = dom.window.matchMedia;
  const dialogProto = globalThis.HTMLDialogElement.prototype;
  const originalShow = dialogProto.show;
  if (typeof dialogProto.show !== "function") {
    dialogProto.show = function show() {
      this.open = true;
      this.setAttribute("open", "");
    };
  }
  const { ShortcutBindingControl } =
    await import("../../../frontend/screens/settings/shortcuts/ShortcutBindingControl.tsx");
  const { isShortcutRecording } =
    await import("../../../frontend/screens/settings/shortcuts/recordingState.ts");
  const { registerEditorKeyboardBindings } =
    await import("../../../frontend/platform/shortcuts/editorKeyboard.ts");

  const category = shortcutRegistry.registerCategory({
    id: "test.shortcutControl.lifecycle",
    title: "Lifecycle Scripts",
    order: 998,
  });
  const idA = "test.shortcutControl.lifecycle.a";
  const idB = "test.shortcutControl.lifecycle.b";
  const disposeA = shortcutRegistry.registerShortcut({
    id: idA,
    category: category.id,
    title: "Script A",
    defaults: [],
    scope: "editor",
  });
  const disposeB = shortcutRegistry.registerShortcut({
    id: idB,
    category: category.id,
    title: "Script B",
    defaults: [],
    scope: "editor",
  });

  const scope = new ResourceScope();
  const disposeEditorShortcuts = registerEditorShortcuts();
  const session = new EditorSession(createChart());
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
    travel: noop,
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

  let quickRunCalls = 0;
  setActiveWorkbenchScript({
    key: "workbench:capture-test",
    label: "Capture Test",
    run: () => {
      quickRunCalls += 1;
      return { ok: true, affectedCount: 0 };
    },
  });

  try {
    // 1. Recording inside [data-redux-local-shortcuts] captures Ctrl+Shift+Enter without invoking quick-run.
    await dom.render(
      React.createElement(
        "div",
        { "data-redux-local-shortcuts": "true" },
        React.createElement(ShortcutBindingControl, { shortcutId: idA, compact: true }),
      ),
    );
    const bindBtn = dom.container.querySelector('[data-shortcut-empty-trigger="true"]');
    assert.ok(bindBtn);
    await dom.act(async () => {
      bindBtn.click();
    });
    assert.equal(isShortcutRecording(), true);
    await dom.act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          ctrlKey: true,
          shiftKey: true,
        }),
      );
      window.dispatchEvent(
        new KeyboardEvent("keyup", { key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true }),
      );
    });
    assert.equal(quickRunCalls, 0, "quick-run must not fire while capture modal is recording");
    const saveButton = [
      ...dom.document.querySelectorAll("dialog[open] [data-shortcut-actions] button"),
    ].at(-1);
    assert.ok(saveButton);
    await dom.act(async () => {
      saveButton.click();
    });
    assert.equal(isShortcutRecording(), false);
    assert.deepEqual(shortcutRegistry.bindingsOf(idA), [
      { key: "ENTER", modifiers: ["CTRL", "SHIFT"] },
    ]);

    // 2. Switching shortcutId prop while recording closes capture cleanly and clears recording lock.
    const chipBtn = dom.container.querySelector(".redux-shortcut-capture");
    assert.ok(chipBtn);
    await dom.act(async () => {
      chipBtn.click();
    });
    assert.equal(isShortcutRecording(), true);
    await dom.render(
      React.createElement(
        "div",
        { "data-redux-local-shortcuts": "true" },
        React.createElement(ShortcutBindingControl, { shortcutId: idB, compact: true }),
      ),
    );
    assert.equal(isShortcutRecording(), false, "changing shortcutId must cancel recording lock");

    // 3. Unregistering the active shortcut while recording clears recording lock so input is never frozen.
    const bindBtnB = dom.container.querySelector('[data-shortcut-empty-trigger="true"]');
    assert.ok(bindBtnB);
    await dom.act(async () => {
      bindBtnB.click();
    });
    assert.equal(isShortcutRecording(), true);
    await dom.act(async () => {
      disposeB();
    });
    assert.equal(
      isShortcutRecording(),
      false,
      "disposing target shortcut must release recording lock",
    );
    assert.equal(dom.container.querySelector(".redux-shortcut-binding-control"), null);

    // Subsequent keydown events must not be swallowed by orphaned capture listeners.
    let propagated = false;
    const probe = () => {
      propagated = true;
    };
    window.addEventListener("keydown", probe, false);
    try {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA" }));
      assert.equal(propagated, true, "detached capture listeners must not swallow window keydowns");
    } finally {
      window.removeEventListener("keydown", probe, false);
    }
  } finally {
    await dom.cleanup();
    clearActiveWorkbenchScript();
    scope.dispose();
    disposeEditorShortcuts();
    setEditorVisibility({ atHome: true, hasDocument: false, dirty: false, readOnly: false });
    if (originalShow === undefined) {
      delete dialogProto.show;
    } else {
      dialogProto.show = originalShow;
    }
    if (prevMatchMedia === undefined) {
      delete globalThis.matchMedia;
    } else {
      globalThis.matchMedia = prevMatchMedia;
    }
    shortcutRegistry.resetShortcut(idA);
    disposeA();
    disposeB();
    category.dispose();
  }
});

test("recordingState uses token reference counting so concurrent controls never clear active locks prematurely", async () => {
  const {
    acquireShortcutPopover,
    acquireShortcutRecording,
    activeShortcutPopoverCount,
    activeShortcutRecordingCount,
    isShortcutPopoverOpen,
    isShortcutRecording,
    setShortcutPopoverOpen,
    setShortcutRecording,
  } = await import("../../../frontend/screens/settings/shortcuts/recordingState.ts");

  const releaseRecA = acquireShortcutRecording("rec-a");
  const releaseRecB = acquireShortcutRecording("rec-b");
  assert.equal(isShortcutRecording(), true);
  assert.equal(activeShortcutRecordingCount(), 2);
  releaseRecA();
  assert.equal(
    isShortcutRecording(),
    true,
    "releasing token A must preserve token B's recording lock",
  );
  assert.equal(activeShortcutRecordingCount(), 1);
  // Default-token false call (e.g. unrelated window closing) must not drop token B either.
  setShortcutRecording(false);
  assert.equal(isShortcutRecording(), true);
  releaseRecB();
  assert.equal(isShortcutRecording(), false);
  assert.equal(activeShortcutRecordingCount(), 0);

  const releasePopA = acquireShortcutPopover("pop-a");
  const releasePopB = acquireShortcutPopover("pop-b");
  assert.equal(isShortcutPopoverOpen(), true);
  assert.equal(activeShortcutPopoverCount(), 2);
  releasePopA();
  assert.equal(
    isShortcutPopoverOpen(),
    true,
    "unmounting popover A must not drop popover B's lock",
  );
  setShortcutPopoverOpen(false);
  assert.equal(isShortcutPopoverOpen(), true);
  releasePopB();
  assert.equal(isShortcutPopoverOpen(), false);
  assert.equal(activeShortcutPopoverCount(), 0);

  // Also verify HUD styles anchor the live sequence pill at the top below the title bar.
  const hudStyles = readFileSync(
    new URL("../../../frontend/platform/scriptSequenceHud.less", import.meta.url),
    "utf8",
  );
  assert.match(hudStyles, /top:\s*calc\(var\(--titlebar-height\)\s*\+\s*var\(--space-3\)\);/u);
  assert.doesNotMatch(hudStyles, /\bbottom:/u);
});
