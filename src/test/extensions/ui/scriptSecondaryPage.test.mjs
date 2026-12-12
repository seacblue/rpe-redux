/**
 * Interactive React 19 DOM regression tests for the PR-6B script workbench
 * secondary-page lifecycle: leave guards, Escape handling, external navigation
 * & library sync, built-in Fork presentation, and draft/quick-run safety.
 */
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { connectChartApi } from "../../../core/edit/chart/api.ts";
import { connectSelectionApi } from "../../../core/edit/selection/api.ts";
import { connectTransactionApi } from "../../../core/edit/transaction/service.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { scriptRunEntries } from "../../../core/extensions/scriptRunHistory.ts";
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { registerDeferredCatalogs } from "../../../i18n/deferred.ts";
import { setLanguage } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "./tsxDomTestHarness.mjs";

installTsxLoader();
registerDeferredCatalogs();

const { EditorRuntimeProvider } =
  await import("../../../frontend/screens/editor/workspace/runtime/composition/EditorRuntime.tsx");
const {
  MAX_SCRIPT_STEP_HISTORY_DEPTH,
  MAX_SCRIPT_STEP_HISTORY_ENTRIES,
  ScriptStudioPanel,
  clearScriptStepHistory,
  readScriptStepHistory,
  scriptStepHistorySize,
  writeScriptStepHistory,
} = await import("../../../frontend/screens/editor/inspector/scripts/ScriptsPanel.tsx");
const { ScriptTriggerConfigControl } =
  await import("../../../frontend/screens/editor/inspector/scripts/ScriptTriggerConfigControl.tsx");
const { readShortcutContext } =
  await import("../../../frontend/platform/shortcuts/shortcutContext.ts");
const { registerInspectorSidebar } =
  await import("../../../frontend/screens/editor/inspector/inspectorShell.ts");
const { getSidebarEntries } = await import("../../../core/shell/registries/sidebar.ts");
const { setEditorVisibility } = await import("../../../core/edit/state/visibility.ts");
const { writeScriptLibrary } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptLibrary.ts");
const { openScriptInWorkbench } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptWorkbenchNavigation.ts");
const { runRegisteredScript } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptWorkbenchRunner.ts");
const {
  closeWorkspaceMode,
  getWorkspaceModeState,
  registerWorkspaceMode,
  requestWorkspaceModeLeave,
} = await import("../../../frontend/screens/editor/workspace/container/workspaceModes.ts");
const { registerInspectorPanel } =
  await import("../../../frontend/screens/editor/inspector/controller.ts");
const { consumeEscape } = await import("../../../frontend/platform/shortcuts/escapeHandlers.ts");

function registerWorkbenchMode() {
  return registerWorkspaceMode({
    id: "script-workbench",
    order: 70,
    label: "workspace.scripts.studio.title",
    icon: "layout",
  });
}

function testManifest(owner, capabilities = []) {
  return {
    kind: "extension",
    id: owner,
    name: owner,
    version: "1.0.0",
    engines: { "rpe-redux": 1 },
    capabilities,
  };
}

function createFakeRuntime(initialInspector = "") {
  let active = initialInspector;
  const listeners = new Set();
  const activeInspector = {
    get: () => active,
    set: (next) => {
      if (active === next) {
        return;
      }
      active = next;
      for (const listener of [...listeners]) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { ui: { activeInspector }, providers: { session: null } };
}

async function click(dom, element) {
  assert.ok(element, "expected target element to exist before clicking");
  await dom.act(async () => {
    element.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
  });
  await flush(dom, 2);
}

async function flush(dom, count = 2) {
  for (let i = 0; i < count; i += 1) {
    await dom.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

function installViewportRects(dom) {
  const viewport = dom.container.querySelector(".redux-script-flow-scroll");
  if (viewport) {
    viewport.clientWidth = 960;
    viewport.clientHeight = 560;
    viewport.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 960,
      bottom: 560,
      width: 960,
      height: 560,
      x: 0,
      y: 0,
    });
  }
  const surface = dom.container.querySelector(".redux-script-flow-canvas-surface");
  if (surface) {
    surface.scrollWidth = 420;
    surface.scrollHeight = 160;
  }
  let top = 28;
  for (const stepEl of dom.container.querySelectorAll("[data-script-step-id]")) {
    const y = top;
    stepEl.getBoundingClientRect = () => ({
      left: 40,
      top: y,
      right: 300,
      bottom: y + 40,
      width: 260,
      height: 40,
      x: 40,
      y,
    });
    top += 56;
  }
}

test("PR-6B review: external writeScriptLibrary + openScriptInWorkbench routes activeInspector, syncs library, and expands", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  const disposePanel = registerInspectorPanel({
    id: "script-workbench",
    component: ScriptStudioPanel,
    layout: "custom",
    workspaceMode: "script-workbench",
  });
  const disposeMode = registerWorkbenchMode();
  const runtime = createFakeRuntime("notes");
  try {
    closeWorkspaceMode();
    writeScriptLibrary({ folders: [], scripts: [], drafts: {} });
    await dom.render(
      React.createElement(
        EditorRuntimeProvider,
        { runtime },
        React.createElement(ScriptStudioPanel),
      ),
    );
    assert.equal(runtime.ui.activeInspector.get(), "notes");
    assert.ok(dom.container.querySelector("[data-script-workbench-view='list']"));

    // Simulate Macro Recorder saving a fresh script after ScriptStudioPanel already mounted.
    await dom.act(async () => {
      writeScriptLibrary({
        folders: [],
        scripts: [
          {
            id: "macro-recorded",
            name: "Recorded Macro",
            folder: "",
            steps: [{ op: "notice", message: "from-macro" }],
          },
        ],
        drafts: {},
      });
      openScriptInWorkbench({ owner: "workbench-local", scriptId: "macro-recorded" });
    });

    assert.equal(
      runtime.ui.activeInspector.get(),
      "script-workbench",
      "external script navigation must route activeInspector to script-workbench before expanding",
    );
    assert.equal(getWorkspaceModeState().id, "script-workbench");
    assert.ok(dom.container.querySelector("[data-script-workbench-view='editor']"));
    assert.match(
      dom.container.querySelector(".redux-script-library-name")?.textContent ?? "",
      /Recorded Macro/u,
    );
  } finally {
    closeWorkspaceMode();
    await dom.cleanup();
    disposeMode();
    disposePanel();
  }
});

test("PR-6B review: workspace leave guard and Escape respect unsaved step edits before collapsing or closing", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  const disposeMode = registerWorkbenchMode();
  const runtime = createFakeRuntime("script-workbench");
  const session = new EditorSession(createChart());
  const disconnectApis = [
    connectChartApi({ chart: () => session.chart }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  try {
    closeWorkspaceMode();
    writeScriptLibrary({
      folders: [],
      scripts: [
        {
          id: "guard-script",
          name: "Guard Script",
          folder: "",
          steps: [{ op: "notice", message: "initial" }],
        },
      ],
      drafts: {},
    });
    await dom.render(
      React.createElement(
        EditorRuntimeProvider,
        { runtime },
        React.createElement(ScriptStudioPanel),
      ),
    );
    await click(dom, dom.container.querySelector(".redux-script-package-row"));
    assert.equal(getWorkspaceModeState().id, "script-workbench");
    installViewportRects(dom);

    // Open step editor and make an unapplied edit.
    await click(dom, dom.container.querySelector(".redux-script-step-surface"));
    const input = dom.container.querySelector("[data-editor-card='true'] input");
    assert.ok(input, "expected step input inside floating editor card");
    await dom.setInputValue(input, "edited-draft");

    // Inspector collapse/close leave guard must intercept while dirty.
    let proceeded = 0;
    let allowed = true;
    await dom.act(async () => {
      allowed = requestWorkspaceModeLeave("script-workbench", () => {
        proceeded += 1;
        closeWorkspaceMode();
      });
    });
    assert.equal(allowed, false, "leave guard must block leaving while step edits are dirty");
    assert.equal(proceeded, 0);
    assert.ok(dom.container.querySelector("dialog[open] [data-script-back-discard='true']"));

    // Continuing editing clears the pending leave without invoking proceed.
    const keepBtn = [...dom.container.querySelectorAll("dialog[open] button")].find((btn) =>
      /continue editing/iu.test(btn.textContent),
    );
    await click(dom, keepBtn);
    assert.equal(proceeded, 0);
    assert.ok(dom.container.querySelector("[data-script-workbench-view='editor']"));

    // Plain Escape while dirty must also open the unsaved-draft confirmation dialog.
    let escapeConsumed = false;
    await dom.act(async () => {
      escapeConsumed = consumeEscape();
    });
    assert.equal(escapeConsumed, true);
    assert.ok(dom.container.querySelector("dialog[open] [data-script-back-discard='true']"));
    await click(dom, dom.container.querySelector("dialog[open] [data-script-back-discard='true']"));
    assert.equal(getWorkspaceModeState().id, "");
    assert.ok(dom.container.querySelector("[data-script-workbench-view='list']"));

    // Reopen cleanly: now Escape returns directly to the narrow list without prompting.
    await click(dom, dom.container.querySelector(".redux-script-package-row"));
    assert.ok(dom.container.querySelector("[data-script-workbench-view='editor']"));
    await dom.act(async () => {
      escapeConsumed = consumeEscape();
    });
    assert.equal(escapeConsumed, true);
    assert.equal(getWorkspaceModeState().id, "");
    assert.ok(dom.container.querySelector("[data-script-workbench-view='list']"));

    // Reopen, dirty again, trigger leave guard, and confirm Discard -> runs caller's proceed callback.
    await click(dom, dom.container.querySelector(".redux-script-package-row"));
    installViewportRects(dom);
    await click(dom, dom.container.querySelector(".redux-script-step-surface"));
    const input2 = dom.container.querySelector("[data-editor-card='true'] input");
    await dom.setInputValue(input2, "edited-again");
    await dom.act(async () => {
      allowed = requestWorkspaceModeLeave("script-workbench", () => {
        proceeded += 1;
        closeWorkspaceMode();
      });
    });
    assert.equal(allowed, false);
    await click(dom, dom.container.querySelector("dialog[open] [data-script-back-discard='true']"));
    assert.equal(proceeded, 1, "confirming Discard must invoke the intercepted leave callback");
    assert.equal(getWorkspaceModeState().id, "");
  } finally {
    closeWorkspaceMode();
    for (const disconnect of disconnectApis.reverse()) {
      disconnect();
    }
    await dom.cleanup();
    disposeMode();
  }
});

test("PR-6B review: built-ins expose one Fork button without empty palette, quick-run skips open trigger popover, and invalid drafts fail safely", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  const disposeMode = registerWorkbenchMode();
  const signal = new AbortController().signal;
  const builtinOwner = "builtin.official";
  const disposeBuiltin = scriptRegistry.register(
    builtinOwner,
    testManifest(builtinOwner, ["ui.notice"]),
    {
      id: `readonly-check-${Date.now()}`,
      label: "Builtin Single Fork",
      steps: [{ op: "notice", message: "builtin" }],
    },
    signal,
    undefined,
    () => ({}),
  );
  let customRan = 0;
  const customOwner = `test.popover.guard.${Date.now()}`;
  const disposeCustom = scriptRegistry.register(
    customOwner,
    testManifest(customOwner, ["ui.notice"]),
    {
      id: "popover-guard-script",
      label: "Popover Guard Script",
      run: () => {
        customRan += 1;
      },
    },
    signal,
    undefined,
    () => ({}),
  );
  const draftOwner = `test.invalid.draft.${Date.now()}`;
  const disposeDraftScript = scriptRegistry.register(
    draftOwner,
    testManifest(draftOwner, ["ui.notice"]),
    {
      id: "draft-script",
      label: "Draft Script",
      steps: [{ op: "notice", message: "ok" }],
    },
    signal,
    undefined,
    () => ({}),
  );
  try {
    closeWorkspaceMode();
    writeScriptLibrary({ folders: [], scripts: [], drafts: {} });
    await dom.render(
      React.createElement(
        EditorRuntimeProvider,
        { runtime: null },
        React.createElement(ScriptStudioPanel),
      ),
    );

    // 1. Built-in read-only script renders ONE Fork button and omits empty left palette column.
    const builtinRow = [...dom.container.querySelectorAll(".redux-script-package-row")].find(
      (row) => row.textContent.includes("Builtin Single Fork"),
    );
    await click(dom, builtinRow);
    assert.equal(
      dom.container.querySelectorAll("[data-script-fork='true']").length,
      1,
      "built-in script should expose exactly one Fork button",
    );
    assert.equal(
      dom.container.querySelector(".redux-script-secondary-palette"),
      null,
      "built-in read-only script must not reserve an empty left action palette column",
    );
    assert.ok(dom.container.querySelector(".redux-script-workbench-readonly-bar"));
    await click(dom, dom.container.querySelector("[data-script-back='true']"));

    // 2. Ctrl+Shift+Enter must NOT run script while Trigger Popover is open.
    const customRow = [...dom.container.querySelectorAll(".redux-script-package-row")].find((row) =>
      row.textContent.includes("Popover Guard Script"),
    );
    await click(dom, customRow);
    await click(dom, dom.container.querySelector("[data-script-trigger-toggle='true']"));
    const popover = dom.document.querySelector("[data-script-trigger-popover='true']");
    assert.ok(popover, "trigger popover should render through its overlay portal");
    assert.equal(
      dom.container.querySelector(".redux-script-secondary-page")?.contains(popover),
      false,
      "trigger popover must portal outside the overflow-hidden secondary page",
    );
    await dom.act(async () => {
      dom.window.dispatchEvent(
        new dom.TestEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await flush(dom);
    assert.equal(
      customRan,
      0,
      "Ctrl+Shift+Enter must not execute script while trigger configuration popover is open",
    );

    // 3. runRegisteredScript catches refused draft steps cleanly and logs a failed run entry.
    const snapshot = scriptRegistry.list().find((entry) => entry.owner === draftOwner);
    assert.ok(snapshot);
    const beforeHistoryCount = scriptRunEntries().length;
    let failed;
    await dom.act(async () => {
      failed = await runRegisteredScript({
        script: snapshot,
        title: "Draft Script",
        programOverrideSteps: [{ op: "unsupported-op" }],
      });
    });
    assert.equal(failed.ok, false);
    assert.ok(
      scriptRunEntries().length > beforeHistoryCount,
      "refused program override must record a failed script run entry instead of rejecting",
    );
  } finally {
    closeWorkspaceMode();
    await dom.cleanup();
    disposeDraftScript();
    disposeCustom();
    disposeBuiltin();
    disposeMode();
  }
});

test("leave guard protects dirty drafts across sidebar pane switches and external script navigation", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  const disposeWorkbench = registerInspectorPanel({
    id: "script-workbench",
    component: ScriptStudioPanel,
    layout: "custom",
    workspaceMode: "script-workbench",
  });
  const disposeNotes = registerInspectorPanel({
    id: "notes-guard-target",
    component: () => React.createElement("div", null, "Notes"),
  });
  const disposeSidebar = registerInspectorSidebar({
    id: "notes-guard-target-rail",
    order: 99,
    panelId: "notes-guard-target",
    icon: "notes",
    label: "editorPanels.notes.title",
  });
  const disposeMode = registerWorkbenchMode();
  const runtime = createFakeRuntime("script-workbench");
  const session = new EditorSession(createChart());
  const disconnectApis = [
    connectChartApi({ chart: () => session.chart }),
    connectSelectionApi({ session: () => session }),
    connectTransactionApi({ session: () => session }),
  ];
  try {
    closeWorkspaceMode();
    writeScriptLibrary({
      folders: [],
      scripts: [
        {
          id: "script-a",
          name: "Script A",
          folder: "",
          steps: [{ op: "notice", message: "alpha" }],
        },
        {
          id: "script-b",
          name: "Script B",
          folder: "",
          steps: [{ op: "notice", message: "beta" }],
        },
      ],
      drafts: {},
    });
    await dom.render(
      React.createElement(
        EditorRuntimeProvider,
        { runtime },
        React.createElement(ScriptStudioPanel),
      ),
    );
    const rowA = [...dom.container.querySelectorAll(".redux-script-package-row")].find((row) =>
      row.textContent.includes("Script A"),
    );
    await click(dom, rowA);
    installViewportRects(dom);

    // Dirty the step editor card inside Script A.
    await click(dom, dom.container.querySelector(".redux-script-step-surface"));
    const input = dom.container.querySelector("[data-editor-card='true'] input");
    assert.ok(input);
    await dom.setInputValue(input, "unsaved-alpha");

    // 1. Navigating to the same script preserves the dirty draft without prompting.
    await dom.act(async () => {
      openScriptInWorkbench({ owner: "workbench-local", scriptId: "script-a" });
    });
    assert.equal(
      dom.container.querySelector("dialog[open] [data-script-back-discard='true']"),
      null,
    );
    assert.equal(
      dom.container.querySelector("[data-editor-card='true'] input")?.value,
      "unsaved-alpha",
    );

    // 2. External navigation to Script B must prompt, keep Script A + draft on cancel, and switch on discard.
    await dom.act(async () => {
      openScriptInWorkbench({ owner: "workbench-local", scriptId: "script-b" });
    });
    assert.ok(dom.container.querySelector("dialog[open] [data-script-back-discard='true']"));
    const keepBtn = [...dom.container.querySelectorAll("dialog[open] button")].find((btn) =>
      /continue editing/iu.test(btn.textContent),
    );
    await click(dom, keepBtn);
    assert.match(
      dom.container.querySelector(".redux-script-library-name")?.textContent ?? "",
      /Script A/u,
    );
    assert.equal(
      dom.container.querySelector("[data-editor-card='true'] input")?.value,
      "unsaved-alpha",
    );

    // 3. Sidebar switch to another Inspector pane must be intercepted by the leave guard.
    const railEntry = getSidebarEntries().find(
      (entry) => !("kind" in entry) && entry.id === "notes-guard-target-rail",
    );
    assert.ok(railEntry && !("kind" in railEntry));
    await dom.act(async () => {
      railEntry.onActivate();
    });
    assert.equal(getWorkspaceModeState().id, "script-workbench");
    assert.equal(runtime.ui.activeInspector.get(), "script-workbench");
    assert.ok(dom.container.querySelector("dialog[open] [data-script-back-discard='true']"));
    const keepRailBtn = [...dom.container.querySelectorAll("dialog[open] button")].find((btn) =>
      /continue editing/iu.test(btn.textContent),
    );
    await click(dom, keepRailBtn);
    assert.equal(getWorkspaceModeState().id, "script-workbench");
    assert.equal(
      dom.container.querySelector("[data-editor-card='true'] input")?.value,
      "unsaved-alpha",
    );

    // Confirming Discard on external navigation completes the switch to Script B.
    await dom.act(async () => {
      openScriptInWorkbench({ owner: "workbench-local", scriptId: "script-b" });
    });
    await click(dom, dom.container.querySelector("dialog[open] [data-script-back-discard='true']"));
    assert.equal(getWorkspaceModeState().id, "script-workbench");
    assert.match(
      dom.container.querySelector(".redux-script-library-name")?.textContent ?? "",
      /Script B/u,
    );
  } finally {
    closeWorkspaceMode();
    for (const disconnect of disconnectApis.reverse()) {
      disconnect();
    }
    await dom.cleanup();
    disposeMode();
    disposeSidebar();
    disposeNotes();
    disposeWorkbench();
  }
});

test("parameterized local scripts pass parameterSchema to ScriptBlockEditor and step history is bounded", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  const disposeMode = registerWorkbenchMode();
  try {
    closeWorkspaceMode();
    writeScriptLibrary({
      folders: [],
      scripts: [
        {
          id: "param-local",
          name: "Param Local Script",
          folder: "",
          parameters: {
            parameters: {
              offsetX: { kind: "number", label: "Offset X", default: 120 },
            },
          },
          steps: [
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
                  value: { parameter: "offsetX" },
                },
              ],
            },
          ],
        },
      ],
      drafts: {},
    });
    await dom.render(
      React.createElement(
        EditorRuntimeProvider,
        { runtime: null },
        React.createElement(ScriptStudioPanel),
      ),
    );
    const row = [...dom.container.querySelectorAll(".redux-script-package-row")].find((entry) =>
      entry.textContent.includes("Param Local Script"),
    );
    await click(dom, row);
    const pill = dom.container.querySelector(
      ".redux-script-diagnostics-toggle .redux-script-status-pill",
    );
    assert.ok(pill);
    assert.equal(
      pill.getAttribute("data-has-issues"),
      "false",
      "declared local script parameters must not trigger unknown-parameter diagnostics",
    );

    // Verify bounded LRU eviction and undo/redo depth limits on scriptStepHistoryStore.
    clearScriptStepHistory();
    const overflowing = Array.from({ length: MAX_SCRIPT_STEP_HISTORY_DEPTH + 25 }, (_, i) => [
      { op: "notice", message: `s-${i}` },
    ]);
    writeScriptStepHistory("depth-check", { undo: overflowing, redo: overflowing });
    assert.equal(readScriptStepHistory("depth-check")?.undo.length, MAX_SCRIPT_STEP_HISTORY_DEPTH);
    assert.equal(readScriptStepHistory("depth-check")?.redo.length, MAX_SCRIPT_STEP_HISTORY_DEPTH);

    clearScriptStepHistory();
    for (let i = 0; i < MAX_SCRIPT_STEP_HISTORY_ENTRIES + 10; i += 1) {
      writeScriptStepHistory(`script-${i}`, {
        undo: [[{ op: "notice", message: String(i) }]],
        redo: [],
      });
    }
    assert.equal(scriptStepHistorySize(), MAX_SCRIPT_STEP_HISTORY_ENTRIES);
    assert.equal(readScriptStepHistory("script-0"), undefined);
    assert.ok(readScriptStepHistory(`script-${MAX_SCRIPT_STEP_HISTORY_ENTRIES + 9}`));
  } finally {
    clearScriptStepHistory();
    closeWorkspaceMode();
    await dom.cleanup();
    disposeMode();
  }
});

test("secondary page root isolates shortcuts across header/palette/insights and trigger popover preserves tail triggers + Escape stack", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  setEditorVisibility({ atHome: false, hasDocument: true, dirty: false, readOnly: false });
  const disposeMode = registerWorkbenchMode();
  try {
    closeWorkspaceMode();
    writeScriptLibrary({
      folders: [],
      scripts: [
        {
          id: "isolation-script",
          name: "Isolation Script",
          folder: "",
          steps: [{ op: "notice", message: "ok" }],
        },
      ],
      drafts: {},
    });
    await dom.render(
      React.createElement(
        EditorRuntimeProvider,
        { runtime: null },
        React.createElement(ScriptStudioPanel),
      ),
    );
    const row = [...dom.container.querySelectorAll(".redux-script-package-row")].find((entry) =>
      entry.textContent.includes("Isolation Script"),
    );
    await click(dom, row);

    const secondaryRoot = dom.container.querySelector(".redux-script-secondary-page");
    assert.equal(secondaryRoot?.getAttribute("data-redux-local-shortcuts"), "true");

    const backButton = dom.container.querySelector("[data-script-back='true']");
    const diagnosticsToggle = dom.container.querySelector(".redux-script-diagnostics-toggle");
    const paletteArea = dom.container.querySelector(".redux-script-secondary-palette");
    for (const target of [backButton, diagnosticsToggle, paletteArea]) {
      assert.ok(target);
      const context = readShortcutContext(target);
      assert.equal(context.localShortcuts, true);
      assert.equal(context.surface, "dialog");
    }

    // Escape closes the open trigger popover first via registerEscapeHandler without leaving the secondary page.
    await click(dom, dom.container.querySelector("[data-script-trigger-toggle='true']"));
    assert.ok(dom.document.querySelector("[data-script-trigger-popover='true']"));
    let consumed = false;
    await dom.act(async () => {
      consumed = consumeEscape();
    });
    assert.equal(consumed, true);
    assert.equal(dom.document.querySelector("[data-script-trigger-popover='true']"), null);
    assert.ok(
      dom.container.querySelector("[data-script-workbench-view='editor']"),
      "closing trigger popover via Escape must keep the secondary page open",
    );

    // ScriptTriggerConfigControl preserves triggers[1..n] when saving edits to the primary trigger.
    const updates = [];
    const secondaryTrigger = {
      kind: "key",
      key: "K",
      modifiers: ["ALT"],
      phase: "up",
      enabled: true,
    };
    dom.window.innerHeight = 260;
    await dom.render(
      React.createElement(ScriptTriggerConfigControl, {
        scriptKey: "ext:multi",
        triggers: [
          { kind: "modifier-sequence", modifier: "CTRL", inputKind: "digits", enabled: true },
          secondaryTrigger,
        ],
        onChange: (next) => updates.push(next),
      }),
    );
    await click(dom, dom.container.querySelector("[data-script-trigger-toggle='true']"));
    const clampedPopover = dom.document.querySelector("[data-script-trigger-popover='true']");
    assert.ok(clampedPopover);
    const maxHeightPx = Number.parseFloat(String(clampedPopover.style.maxHeight));
    assert.ok(
      Number.isFinite(maxHeightPx) && maxHeightPx <= 244,
      `short window popover maxHeight should clamp within viewport, got ${clampedPopover.style.maxHeight}`,
    );
    await click(dom, dom.document.querySelector("[data-script-trigger-save='true']"));
    assert.equal(updates.length, 1);
    assert.equal(updates[0].length, 2, "saving primary trigger must retain triggers[1..n]");
    assert.deepEqual(updates[0][1], secondaryTrigger);
  } finally {
    closeWorkspaceMode();
    setEditorVisibility({ atHome: true, hasDocument: false, dirty: false, readOnly: false });
    await dom.cleanup();
    disposeMode();
  }
});
