/**
 * Real React 19 interactive DOM component tests for the script flow canvas,
 * collapsible branches, floating step editor, viewport chrome, FloatingPanel,
 * ParameterForm, deferred judge-line allocation, and ScriptStudioPanel.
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
import { connectScriptParameterHost } from "../../../core/extensions/scriptUi.ts";
import { SCRIPT_NODE_REGISTRY } from "../../../core/extensions/scriptNodeRegistry.ts";
import { scriptRegistry } from "../../../core/extensions/scripts.ts";
import { setEditorVisibility } from "../../../core/edit/state/visibility.ts";
import {
  matchRegisteredShortcut,
  registerEditorShortcuts,
} from "../../../core/edit/shortcuts/shortcutCatalog.ts";
import { setLanguage } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "./tsxDomTestHarness.mjs";

installTsxLoader();

const { readShortcutContext } =
  await import("../../../frontend/platform/shortcuts/shortcutContext.ts");
const { ScriptBlockEditor } =
  await import("../../../frontend/screens/editor/inspector/scripts/ScriptBlockEditor.tsx");
const { readDropSlotGeometry } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptDragModel.ts");
const { FloatingPanel } =
  await import("../../../design/components/floatingPanel/FloatingPanel.tsx");
const { ParameterForm } =
  await import("../../../frontend/screens/editor/inspector/scripts/ParameterForm.tsx");
const { commitPendingScriptJudgeLines, planScriptJudgeLineAllocation } =
  await import("../../../frontend/screens/editor/inspector/scripts/judgeLineAllocation.ts");
const { EditorRuntimeProvider } =
  await import("../../../frontend/screens/editor/workspace/runtime/composition/EditorRuntime.tsx");
const { ScriptStudioPanel } =
  await import("../../../frontend/screens/editor/inspector/scripts/ScriptsPanel.tsx");
const { readScriptLibrary, writeScriptLibrary } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptLibrary.ts");
const { openScriptInWorkbench } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptWorkbenchNavigation.ts");
const { closeWorkspaceMode, getWorkspaceModeState, registerWorkspaceMode } =
  await import("../../../frontend/screens/editor/workspace/container/workspaceModes.ts");

/** Build a minimal manifest accepted by `scriptRegistry.register`. */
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

/** Flush scheduled `requestAnimationFrame` callbacks inside React `act`. */
async function flushFrames(dom, count = 3) {
  for (let i = 0; i < count; i += 1) {
    await dom.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

/** Give the flow viewport and surface realistic geometry for layout and clamping effects. */
function installViewportRects(dom, { width = 960, height = 600 } = {}) {
  const viewport = dom.container.querySelector(".redux-script-flow-scroll");
  const surface = dom.container.querySelector(".redux-script-flow-canvas-surface");
  if (viewport) {
    viewport.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width,
      height,
      right: width,
      bottom: height,
    });
  }
  if (surface) {
    surface.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 360,
      height: 300,
      right: 360,
      bottom: 300,
    });
  }
}

/** Dispatch a real bubbling click event inside React `act` and settle animation frames. */
async function click(dom, element) {
  assert.ok(element, "expected target element to exist before clicking");
  await dom.act(async () => {
    element.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
  });
  await flushFrames(dom, 2);
}

test("SE-UI-03 & SE-UI-02/08: collapsing else branch keeps its toggle reachable, applies inert, and hides inner drop slots", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    const steps = [
      {
        op: "if",
        condition: { source: "chart", kind: "notes", test: "hasAny" },
        then: [{ op: "notice", message: "then-branch" }],
        else: [{ op: "notice", message: "else-branch" }],
      },
      {
        op: "forEach",
        source: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
        binding: "n",
        steps: [],
      },
    ];
    await dom.render(React.createElement(ScriptBlockEditor, { steps, language: "en" }));

    const elseBranch = dom.container.querySelector("[data-script-branch='else']");
    assert.ok(elseBranch, "expected rendered else branch section");
    const elseHeader = elseBranch.querySelector(".redux-script-scope-header-row");
    assert.ok(elseHeader, "expected header row on else branch");
    // SE-UI-03: else header must NOT sit inside the collapsible body that collapses with it.
    assert.equal(elseHeader.closest(".redux-script-collapsible-body"), null);

    const elseToggle = elseHeader.querySelector("button");
    assert.ok(elseToggle, "expected disclosure button on else header");
    assert.equal(elseToggle.getAttribute("aria-expanded"), "true");

    // Collapse the else branch and verify inert + collapsed class on its body while toggle stays outside.
    await click(dom, elseToggle);
    assert.equal(elseToggle.getAttribute("aria-expanded"), "false");
    assert.equal(elseToggle.closest("[inert]"), null);
    const collapsedBodies = dom.container.querySelectorAll(
      ".redux-script-collapsible-body.is-collapsed[inert]",
    );
    assert.equal(collapsedBodies.length, 1);

    // Give rendered lists and slots non-zero geometry and verify readDropSlotGeometry skips collapsed slots
    // while keeping the empty forEach body slot with a stable anchor.
    const surface = dom.container.querySelector(".redux-script-flow-canvas-surface");
    assert.ok(surface);
    let y = 0;
    for (const list of surface.querySelectorAll(
      ".redux-script-block-list[data-script-drop-list]",
    )) {
      list.getBoundingClientRect = () => ({
        left: 20,
        top: y,
        width: 280,
        height: 120,
        right: 300,
        bottom: y + 120,
      });
      y += 20;
    }
    for (const slot of surface.querySelectorAll("[data-script-drop-slot]")) {
      slot.getBoundingClientRect = () => ({
        left: 20,
        top: y,
        width: 260,
        height: 24,
        right: 280,
        bottom: y + 24,
      });
      y += 28;
    }
    const geometry = readDropSlotGeometry(surface);
    assert.ok(geometry.length > 0);
    assert.equal(
      geometry.some((slot) => slot.branch === "else"),
      false,
      "collapsed else branch drop slots must be excluded from hit testing",
    );
    const emptyLoopSlot = geometry.find((slot) => slot.branch === "steps" && slot.empty);
    assert.ok(emptyLoopSlot, "empty forEach body must expose a drop slot");
    assert.ok(
      emptyLoopSlot.anchor?.listOwnerId,
      "empty loop slot must carry a stable owner anchor",
    );

    // Re-expand the else branch and verify inert is cleared.
    await click(dom, elseToggle);
    assert.equal(elseToggle.getAttribute("aria-expanded"), "true");
    assert.equal(
      dom.container.querySelectorAll(".redux-script-collapsible-body.is-collapsed[inert]").length,
      0,
    );
  } finally {
    await dom.cleanup();
  }
});

test("SE-UI-04: closing a floating step editor under prefers-reduced-motion closes immediately without freezing", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  try {
    const steps = [{ op: "notice", message: "hello" }];
    await dom.render(React.createElement(ScriptBlockEditor, { steps, language: "en" }));
    installViewportRects(dom);

    const surfaceNode = dom.container.querySelector(".redux-script-step-surface");
    await click(dom, surfaceNode);
    const editorCard = dom.container.querySelector("[data-editor-card='true']");
    assert.ok(editorCard, "clicking a step opens the screen-space step editor card");
    assert.equal(editorCard.getAttribute("role"), "dialog");

    const cancelButton = [...editorCard.querySelectorAll("button")].find((button) =>
      /cancel|close/iu.test(button.textContent || button.getAttribute("aria-label") || ""),
    );
    await click(dom, cancelButton);
    assert.equal(
      dom.container.querySelector("[data-editor-card='true']"),
      null,
      "editor card must unmount immediately under reduced motion instead of lingering in .is-closing",
    );
  } finally {
    await dom.cleanup();
  }
});

test("SE-UI-05: editing the sole update step inside a forEach never mutates the parent loop source or binding", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  try {
    let latestSteps = [
      {
        op: "forEach",
        source: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
        binding: "customNote",
        steps: [
          {
            op: "update",
            object: "notes",
            id: { kind: "identifier", name: "customNote" },
            fields: [{ field: "positionX", value: 120 }],
          },
        ],
      },
    ];
    await dom.render(
      React.createElement(ScriptBlockEditor, {
        steps: latestSteps,
        language: "en",
        onChange: (next) => {
          latestSteps = next;
        },
      }),
    );
    installViewportRects(dom);

    const stepSurfaces = [...dom.container.querySelectorAll(".redux-script-step-surface")];
    assert.ok(stepSurfaces.length >= 2);
    await click(dom, stepSurfaces[1]);
    const editorCard = dom.container.querySelector("[data-editor-card='true']");
    assert.ok(editorCard, "clicking nested update step should open its editor card");

    const numericInput = editorCard.querySelector("input[inputmode='decimal'], input[type='text']");
    assert.ok(numericInput, "expected numeric positionX field inside update editor");
    await dom.setInputValue(numericInput, "240");

    const applyButton = [...editorCard.querySelectorAll("button")].find((button) =>
      /apply/iu.test(button.textContent),
    );
    assert.ok(
      applyButton && !applyButton.disabled,
      "Apply should be enabled for valid update step",
    );
    await click(dom, applyButton);

    assert.equal(latestSteps[0].op, "forEach");
    assert.deepEqual(latestSteps[0].source, {
      kind: "member",
      receiver: { kind: "chart" },
      name: "notes",
    });
    assert.equal(latestSteps[0].binding, "customNote");
    assert.equal(latestSteps[0].steps[0].fields[0].value, 240);
  } finally {
    await dom.cleanup();
  }
});

test("SE-EX-04: parameterized script with forEach binding and params.* enables Apply in ScriptBlockEditor", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  try {
    const steps = [
      {
        op: "forEach",
        source: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
        binding: "note",
        steps: [
          {
            op: "assign",
            target: {
              kind: "member",
              receiver: { kind: "identifier", name: "note" },
              name: "positionX",
            },
            value: { parameter: "offset" },
          },
        ],
      },
    ];
    const parameters = {
      parameters: {
        offset: {
          kind: "number",
          label: "Offset",
          default: 100,
        },
      },
    };
    await dom.render(React.createElement(ScriptBlockEditor, { steps, parameters, language: "en" }));
    installViewportRects(dom);

    const stepSurfaces = [...dom.container.querySelectorAll(".redux-script-step-surface")];
    assert.equal(stepSurfaces.length, 2);
    await click(dom, stepSurfaces[1]);

    const editorCard = dom.container.querySelector("[data-editor-card='true']");
    assert.ok(editorCard, "expected assign step editor card to open");
    const applyButton = [...editorCard.querySelectorAll("button")].find((button) =>
      /apply/iu.test(button.textContent),
    );
    assert.ok(applyButton, "expected Apply button");
    assert.equal(
      applyButton.disabled,
      false,
      "Apply must stay enabled when referencing enclosing forEach binding and declared params.*",
    );
  } finally {
    await dom.cleanup();
  }
});

test("SE-UI-06 & SE-UI-09: viewport controls render zoom readout and English create summary has clean spacing", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    const steps = [
      {
        op: "create",
        object: "notes",
        binding: "createdNote",
        fields: [{ field: "positionX", value: 0 }],
      },
    ];
    await dom.render(React.createElement(ScriptBlockEditor, { steps, language: "en" }));
    installViewportRects(dom);

    const controls = dom.container.querySelector(".redux-script-canvas-controls");
    assert.ok(controls, "expected viewport zoom controls bar");
    const readout = controls.querySelector(".redux-script-canvas-zoom-readout");
    assert.ok(readout);
    // Click reset/100% readout button with realistic viewport bounds and assert 100% scale.
    await click(dom, readout);
    assert.match(readout.textContent, /100%/u);
    assert.ok(
      controls.querySelectorAll("button").length >= 4,
      "expected zoom out, reset readout, zoom in, and fit buttons",
    );

    const summaryText =
      dom.container.querySelector(".redux-script-step-surface")?.textContent ?? "";
    assert.match(summaryText, /Create note as createdNote/u);
    assert.doesNotMatch(summaryText, /Createnoteas/u);

    // Palette create-note node renders clean EN and ZH summaries without random suffixes (no `newNoteisolo`).
    const paletteCreateNote = SCRIPT_NODE_REGISTRY.find((entry) => entry.id === "create-note");
    assert.ok(paletteCreateNote);
    const createdTree = [paletteCreateNote.create()];
    await dom.render(
      React.createElement(ScriptBlockEditor, { steps: createdTree, language: "en" }),
    );
    const enCreateText = [...dom.container.querySelectorAll(".redux-script-step-surface")]
      .map((node) => node.textContent)
      .join(" | ");
    assert.match(enCreateText, /Create note as newNote(?![a-z0-9])/u);

    setLanguage("zh");
    await dom.render(
      React.createElement(ScriptBlockEditor, { steps: createdTree, language: "zh" }),
    );
    const zhCreateText = [...dom.container.querySelectorAll(".redux-script-step-surface")]
      .map((node) => node.textContent)
      .join(" | ");
    assert.match(zhCreateText, /创建 音符 记为 newNote(?![a-z0-9])/u);
    setLanguage("en");
  } finally {
    setLanguage("en");
    await dom.cleanup();
  }
});

test("SE-UI-06: FloatingPanel clamps its position when the viewport shrinks on window.resize", async () => {
  const dom = await createInteractiveDom();
  try {
    const positions = [];
    await dom.render(
      React.createElement(
        FloatingPanel,
        {
          title: "Inspector",
          position: { left: 950, top: 520 },
          size: { width: 320, height: 220 },
          onPositionChange: (next) => positions.push(next),
        },
        React.createElement("div", null, "Body"),
      ),
    );

    dom.window.innerWidth = 640;
    dom.window.innerHeight = 400;
    await dom.act(async () => {
      dom.window.dispatchEvent(new dom.TestEvent("resize"));
      dom.window.dispatchEvent(new dom.TestEvent("blur"));
    });

    assert.ok(positions.length > 0, "shrinking viewport should clamp FloatingPanel into bounds");
    const last = positions.at(-1);
    assert.ok(last.left + 320 <= 640);
    assert.ok(last.top + 220 <= 400);
  } finally {
    await dom.cleanup();
  }
});

test("SE-OP-05: ParameterForm blocks out-of-range numeric submits, pairs slider with numeric input, and resets defaults", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    const submitted = [];
    const schema = {
      parameters: {
        amount: {
          kind: "number",
          label: "Amount",
          default: 50,
          min: 0,
          max: 100,
          step: 5,
        },
      },
    };
    await dom.render(
      React.createElement(ParameterForm, {
        owner: "test.ext",
        scriptId: "range-check",
        schema,
        onSubmit: (values) => submitted.push(values),
        onCancel: () => {},
      }),
    );

    const rangeInput = dom.container.querySelector("input[type='range']");
    const numberInput = dom.container.querySelector(".redux-parameter-range-input");
    assert.ok(rangeInput, "bounded numeric parameter renders a slider");
    assert.ok(numberInput, "bounded numeric parameter pairs slider with a numeric text input");

    // Enter an out-of-range value: submit button must be disabled and error shown instead of silently submitting stale value.
    await dom.setInputValue(numberInput, "999");
    const submitButton = dom.container.querySelector("button[type='submit']");
    assert.ok(submitButton);
    assert.equal(submitButton.disabled, true, "out-of-range input must disable submit");
    assert.ok(
      dom.container.querySelector("[role='alert'], .redux-script-param-error"),
      "out-of-range input must display an inline validation message",
    );

    // Reset to defaults restores valid value and enables submit.
    const resetButton = [...dom.container.querySelectorAll("button")].find((button) =>
      /reset/iu.test(button.textContent),
    );
    assert.ok(resetButton, "expected Reset to defaults button");
    await click(dom, resetButton);
    assert.equal(numberInput.value, "50");
    assert.equal(submitButton.disabled, false);

    const form = dom.container.querySelector("form");
    await dom.act(async () => {
      form.dispatchEvent(new dom.TestEvent("submit", { bubbles: true, cancelable: true }));
    });
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].amount, 50);
  } finally {
    await dom.cleanup();
  }
});

test("SE-OP-06 & SE-OP-04: deferred judge-line allocation supports multiple lines without undo pollution and cancelled runs stay silent", async () => {
  const chart = createChart();
  const session = new EditorSession(chart);
  const disconnectSelection = connectSelectionApi({ session: () => session });
  try {
    // Stage two deferred scratch judge lines without touching chart history.
    const first = planScriptJudgeLineAllocation({ name: "Scratch 1" });
    assert.ok(first && first.created);
    const second = planScriptJudgeLineAllocation({
      name: "Scratch 2",
      exclude: [first.index],
      pending: [first],
    });
    assert.ok(second && second.created && second.index !== first.index);
    assert.equal(
      session.chart.judgeLineList.length,
      1,
      "staging deferred lines must not mutate chart before submit",
    );
    assert.equal(
      session.history.undoStack.length,
      0,
      "staging deferred lines must not pollute undo stack",
    );

    // Committing materializes both staged lines in one transaction.
    const remapped = commitPendingScriptJudgeLines(
      [first, second],
      new Set([first.index, second.index]),
    );
    assert.equal(remapped.size, 2);
    assert.equal(session.chart.judgeLineList.length, 3);
    assert.equal(session.history.undoStack.length, 1);

    // SE-OP-04: cancelling parameter dialog returns { ok: false, cancelled: true } with no failed history entry.
    const historyBefore = scriptRunEntries().length;
    const owner = `test.cancel.${Date.now()}`;
    const signal = new AbortController().signal;
    const disposeScript = scriptRegistry.register(
      owner,
      testManifest(owner),
      {
        id: "cancel-demo",
        label: "Cancel Demo",
        parameters: {
          parameters: {
            x: { kind: "number", label: "X", default: 1 },
          },
        },
        run: () => {},
      },
      signal,
      undefined,
      () => ({}),
    );
    const disconnectHost = connectScriptParameterHost({ collect: async () => null });
    try {
      const outcome = await scriptRegistry.run(`${owner}:cancel-demo`);
      assert.equal(outcome.ok, false);
      assert.equal(outcome.cancelled, true);
      assert.equal(
        scriptRunEntries().length,
        historyBefore,
        "cancelling parameter dialog must not record a failed run entry",
      );
    } finally {
      disconnectHost();
      disposeScript();
    }
  } finally {
    disconnectSelection();
  }
});

test("SE-OP-02: ScriptStudioPanel treats verifiedBuiltin scripts as read-only, hides delete, and supports one-click Fork", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  const signal = new AbortController().signal;
  const disposeBuiltin = scriptRegistry.register(
    "builtin.official",
    testManifest("builtin.official", ["ui.notice"]),
    {
      id: "builtin-test-shift",
      label: "Official Shift",
      description: "Read-only official script",
      steps: [{ op: "notice", message: "official" }],
    },
    signal,
    undefined,
    () => ({}),
  );
  try {
    writeScriptLibrary({ folders: [], scripts: [] });
    await dom.render(
      React.createElement(
        EditorRuntimeProvider,
        { runtime: null },
        React.createElement(ScriptStudioPanel),
      ),
    );

    const builtinRow = [...dom.container.querySelectorAll("[role='treeitem']")].find((row) =>
      row.textContent.includes("Official Shift"),
    );
    assert.ok(builtinRow, "expected official built-in script row");
    await click(dom, builtinRow);

    assert.ok(
      dom.container.querySelector(".redux-script-workbench-readonly-bar"),
      "built-in script must render read-only guidance bar",
    );
    const deleteButton = [...dom.container.querySelectorAll("button")].find((button) =>
      /delete script/iu.test(button.textContent || button.getAttribute("aria-label") || ""),
    );
    assert.equal(deleteButton, undefined, "built-in script must not expose a Delete button");

    const forkButton = [...dom.container.querySelectorAll("button")].find((button) =>
      /duplicate as my script|fork/iu.test(button.textContent),
    );
    assert.ok(forkButton, "built-in script must offer a one-click Fork button");
    await click(dom, forkButton);

    const saved = readScriptLibrary();
    assert.equal(saved.scripts.length, 1, "Fork must create a local editable script copy");
    assert.equal(saved.scripts[0].steps[0].message, "official");
  } finally {
    await dom.cleanup();
    disposeBuiltin();
  }
});

test("PR-6B: narrow sidebar stays list-only with per-row run, clicking auto-expands secondary page, and Back/external collapse restore list", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  const disposeMode = registerWorkspaceMode({
    id: "script-workbench",
    order: 70,
    label: "workspace.scripts.studio.title",
    icon: "layout",
  });
  let ranCount = 0;
  const signal = new AbortController().signal;
  const owner = `test.secondary.${Date.now()}`;
  const disposeScript = scriptRegistry.register(
    owner,
    testManifest(owner, ["ui.notice"]),
    {
      id: "quick-shift",
      label: "Quick Shift",
      run: () => {
        ranCount += 1;
      },
    },
    signal,
    undefined,
    () => ({}),
  );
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
          id: "local-alpha",
          name: "Local Alpha",
          folder: "",
          steps: [{ op: "notice", message: "hello" }],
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

    // Narrow list mode never mounts the Scratch flow canvas.
    assert.ok(dom.container.querySelector("[data-script-workbench-view='list']"));
    assert.equal(dom.container.querySelector(".redux-script-flow-scroll"), null);
    assert.equal(getWorkspaceModeState().id, "");

    // Per-row Run executes without opening the secondary edit page.
    const quickRow = [...dom.container.querySelectorAll("[role='treeitem']")].find((row) =>
      row.textContent.includes("Quick Shift"),
    );
    assert.ok(quickRow, "expected registered script row");
    const rowRunButton = quickRow.querySelector("[data-script-row-run='true']");
    assert.ok(rowRunButton, "expected per-row quick-run button in narrow list");
    await click(dom, rowRunButton);
    await flushFrames(dom, 2);
    assert.equal(ranCount, 1, "per-row run must execute script");
    assert.ok(
      dom.container.querySelector("[data-script-workbench-view='list']"),
      "per-row run must stay in the narrow script list",
    );

    // Clicking the registered script opens secondary page and Ctrl+Shift+Enter quick-runs it via global shortcutRegistry.
    const disposeShortcuts = registerEditorShortcuts();
    setEditorVisibility({ atHome: false, hasDocument: true, dirty: false, readOnly: false });
    const onGlobalKeyDown = (event) => {
      const context = readShortcutContext(event.target);
      const matched = matchRegisteredShortcut(event, context);
      if (matched?.run) {
        event.preventDefault();
        void matched.run({ event, context });
      }
    };
    dom.window.addEventListener("keydown", onGlobalKeyDown);
    try {
      await click(dom, quickRow);
      assert.equal(getWorkspaceModeState().id, "script-workbench");
      assert.ok(dom.container.querySelector("[data-script-workbench-view='editor']"));
      await dom.act(async () => {
        dom.window.dispatchEvent(
          new dom.TestEvent("keydown", {
            key: "Enter",
            code: "Enter",
            ctrlKey: true,
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      await flushFrames(dom, 2);
      assert.equal(ranCount, 2, "Ctrl+Shift+Enter must quick-run the actively edited script");
      await click(dom, dom.container.querySelector("[data-script-back='true']"));
      assert.equal(getWorkspaceModeState().id, "");
    } finally {
      dom.window.removeEventListener("keydown", onGlobalKeyDown);
      disposeShortcuts();
    }

    // Clicking a local script opens the secondary page and auto-expands workspace mode.
    const localRow = [...dom.container.querySelectorAll("[role='treeitem']")].find((row) =>
      row.textContent.includes("Local Alpha"),
    );
    assert.ok(localRow, "expected local script row");
    await click(dom, localRow);
    assert.equal(getWorkspaceModeState().id, "script-workbench");
    assert.ok(dom.container.querySelector("[data-script-workbench-view='editor']"));
    assert.ok(dom.container.querySelector("[data-script-shortcut-slot='true']"));
    assert.ok(dom.container.querySelector("[data-script-trigger-slot='true']"));
    assert.ok(dom.container.querySelector("[data-script-quick-run='true']"));
    assert.ok(dom.container.querySelector(".redux-script-flow-scroll"));

    // Unsaved step edit guards Back to scripts before discarding and collapsing workspace mode.
    installViewportRects(dom);
    await click(dom, dom.container.querySelector(".redux-script-step-surface"));
    const messageInput = dom.container.querySelector("[data-editor-card='true'] input");
    assert.ok(messageInput, "expected notice message input inside floating step editor");
    await dom.setInputValue(messageInput, "unsaved-edit");
    await click(dom, dom.container.querySelector("[data-script-back='true']"));
    const discardBtn = dom.container.querySelector("[data-script-back-discard='true']");
    assert.ok(discardBtn, "dirty step edit must prompt before leaving secondary page");
    await click(dom, discardBtn);
    assert.equal(getWorkspaceModeState().id, "");
    assert.ok(dom.container.querySelector("[data-script-workbench-view='list']"));
    assert.equal(dom.container.querySelector(".redux-script-flow-scroll"), null);

    // External navigation seam opens and expands directly; external workspace close returns to list.
    await dom.act(async () => {
      openScriptInWorkbench({ owner: "workbench-local", scriptId: "local-alpha" });
    });
    assert.equal(getWorkspaceModeState().id, "script-workbench");
    assert.ok(dom.container.querySelector("[data-script-workbench-view='editor']"));
    await dom.act(async () => {
      closeWorkspaceMode();
    });
    assert.ok(dom.container.querySelector("[data-script-workbench-view='list']"));
    assert.equal(dom.container.querySelector(".redux-script-flow-scroll"), null);
  } finally {
    closeWorkspaceMode();
    for (const disconnect of disconnectApis.reverse()) {
      disconnect();
    }
    await dom.cleanup();
    disposeScript();
    disposeMode();
  }
});
