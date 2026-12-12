/**
 * Real React 19 interactive DOM component tests for Plan A progressive
 * expressions, FX popup focus/keyboard isolation, four-layer AST inspection,
 * Beat/NumberList guards, CRUD semantic target selectors, and step editors.
 */
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { entityTargetCandidates } from "../../../core/extensions/compiler/entityTargets.ts";
import { shortcutRegistry } from "../../../core/shortcuts/registry.ts";
import { setLanguage } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "./tsxDomTestHarness.mjs";

installTsxLoader();

const { EMPTY_EXPRESSION } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptExpressionEditorModel.ts");
const { ExpressionEditor } =
  await import("../../../frontend/screens/editor/inspector/scripts/ExpressionEditor.tsx");
const { ScriptEquationEditorPopup } =
  await import("../../../frontend/screens/editor/inspector/scripts/ScriptEquationEditorModal.tsx");
const { NumberListEditor } =
  await import("../../../frontend/screens/editor/inspector/scripts/NumberListEditor.tsx");
const { ObjectOperationEditor } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptObjectOperationEditor.tsx");
const { AssignmentTargetEditor } =
  await import("../../../frontend/screens/editor/inspector/scripts/AssignmentTargetEditor.tsx");
const { StepEditorSurface } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptNodeEditors.tsx");
const { ScriptBlockEditor } =
  await import("../../../frontend/screens/editor/inspector/scripts/ScriptBlockEditor.tsx");
const { ShortcutBindingControl } =
  await import("../../../frontend/screens/settings/shortcuts/ShortcutBindingControl.tsx");
const { ScriptTriggerConfigControl } =
  await import("../../../frontend/screens/editor/inspector/scripts/ScriptTriggerConfigControl.tsx");

/** Dispatch a bubbling click inside React `act`. */
async function click(dom, element) {
  assert.ok(element, "expected element to exist before clicking");
  await dom.act(async () => {
    element.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
  });
}

test("SE-EX-01 & SE-EX-02: Plan A toggles schema-to-expression, unlocks composite AST drill-down, and gates syntax errors", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    // 1. Progressive toggle: simple literal starts in schema mode and expands on clicking `fx`.
    await dom.render(
      React.createElement(ExpressionEditor, {
        value: 42,
        variable: "note",
        bindings: [{ name: "note", object: "notes" }],
        readOnly: false,
        expectedType: "number",
        schemaControl: React.createElement("input", {
          "data-schema-input": "true",
          defaultValue: "42",
        }),
        onChange: () => {},
      }),
    );
    assert.ok(
      dom.container.querySelector(".redux-script-expression-composer.is-schema-mode"),
      "simple literal with schemaControl starts in safe schema mode",
    );
    const fxToggle = dom.container.querySelector(".reduxScriptExpressionFxButton");
    await click(dom, fxToggle);
    assert.ok(
      dom.container.querySelector(".redux-script-expression-plan-a"),
      "clicking fx expands into Plan A expression mode",
    );

    // 2. Composite AST (`note.positionX + 100`): drill down via part chip & navigate back with Up button.
    let current = {
      kind: "binary",
      operator: "add",
      left: { kind: "member", receiver: { kind: "identifier", name: "note" }, name: "positionX" },
      right: 100,
    };
    const validityEvents = [];
    const renderComposite = async () => {
      await dom.render(
        React.createElement(ExpressionEditor, {
          value: current,
          variable: "note",
          bindings: [{ name: "note", object: "notes" }],
          readOnly: false,
          expectedType: "number",
          onValidityChange: (valid, error) => validityEvents.push({ valid, error }),
          onChange: (next) => {
            current = next;
          },
        }),
      );
    };
    await renderComposite();

    // Four-layer inspector header & property rows must render on composite root.
    assert.ok(dom.container.querySelector(".redux-script-expression-sheet-header"));
    assert.ok(dom.container.querySelector(".redux-script-expression-node-badge"));
    assert.ok(dom.container.querySelector(".redux-script-expression-sheet-desc"));
    assert.ok(dom.container.querySelectorAll(".redux-script-expression-prop-row").length >= 2);

    // Click a navigable child chip inside the inspector to drill down (SE-EX-02 root lock broken).
    const partChips = [
      ...dom.container.querySelectorAll(".redux-script-expression-nav-chips button"),
    ];
    assert.ok(partChips.length >= 2, "binary root should expose clickable child part chips");
    await click(dom, partChips[0]);

    const parentBtn = dom.container.querySelector(".redux-script-expression-parent-btn");
    assert.ok(parentBtn, "drilling down into a child exposes the Up-to-parent button");
    await click(dom, parentBtn);

    // 3. Invalid formula in bidirectional bar reports alert + validity=false without mutating AST.
    const formulaInput = dom.container.querySelector(".redux-script-expression-formula-input");
    assert.ok(formulaInput, "expected live bidirectional formula bar input");
    const astBeforeError = current;
    await dom.setInputValue(formulaInput, "sin(");
    assert.ok(
      dom.container.querySelector(".redux-script-expression-error[role='alert']"),
      "syntax error must render an inline alert",
    );
    assert.equal(
      validityEvents.at(-1)?.valid,
      false,
      "syntax error must notify parent validity gate to block Apply",
    );
    assert.equal(current, astBeforeError, "syntax error must not overwrite the canonical AST");

    // 4. Valid formula updates the canonical AST and restores validity=true.
    await dom.setInputValue(formulaInput, "note.positionX + 250");
    assert.equal(validityEvents.at(-1)?.valid, true);
    assert.equal(current.kind, "binary");
    assert.equal(current.right, 250);
  } finally {
    await dom.cleanup();
  }
});

test("SE-EX-06: EMPTY_EXPRESSION renders the quick-fill panel and recovers into a valid expression", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    let current = EMPTY_EXPRESSION;
    await dom.render(
      React.createElement(ExpressionEditor, {
        value: current,
        variable: "note",
        bindings: [{ name: "note", object: "notes" }],
        variables: ["offset"],
        readOnly: false,
        onChange: (next) => {
          current = next;
        },
      }),
    );

    const fillPanel = dom.container.querySelector(".redux-script-expression-fill-panel");
    assert.ok(fillPanel, "EMPTY_EXPRESSION must render the quick-fill recovery panel");
    const fillButtons = [...fillPanel.querySelectorAll("button")];
    assert.ok(
      fillButtons.length >= 4,
      "quick-fill panel should offer literal, scope, operator, and function choices",
    );
    await click(dom, fillButtons[0]);
    assert.notDeepEqual(
      current,
      EMPTY_EXPRESSION,
      "clicking a quick-fill chip must replace the empty slot",
    );
  } finally {
    await dom.cleanup();
  }
});

test("SE-EX-07: FX equation popup focuses textarea, blocks Backspace from deleting canvas steps, and forwards readOnly", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  try {
    // 1. Standalone popup focuses inner textarea on mount and forwards readOnly -> disabled.
    let closed = false;
    await dom.render(
      React.createElement(ScriptEquationEditorPopup, {
        value: "note.positionX + 10",
        variables: ["step"],
        bindings: [{ name: "note", object: "notes" }],
        parameterNames: ["offset"],
        readOnly: false,
        onChange: () => {},
        onClose: () => {
          closed = true;
        },
      }),
    );
    const textarea = dom.container.querySelector("textarea");
    assert.ok(textarea, "FX popup must render a formula textarea");
    assert.equal(
      dom.document.activeElement,
      textarea,
      "FX popup must keep keyboard focus on the inner textarea rather than the dialog wrapper",
    );
    assert.equal(textarea.disabled, false);

    // 2. Backspace inside popup must NOT leak to an enclosing ScriptBlockEditor to delete steps.
    let stepChanges = 0;
    const steps = [{ op: "notice", message: "keep-me" }];
    await dom.render(
      React.createElement(
        "div",
        null,
        React.createElement(ScriptBlockEditor, {
          steps,
          language: "en",
          onChange: () => {
            stepChanges += 1;
          },
        }),
        React.createElement(ScriptEquationEditorPopup, {
          value: "1 + 2",
          variables: [],
          bindings: [],
          readOnly: false,
          onChange: () => {},
          onClose: () => {},
        }),
      ),
    );
    const popupTextarea = dom.container.querySelector(".reduxScriptExpressionFxWindow textarea");
    assert.ok(popupTextarea);
    await dom.act(async () => {
      popupTextarea.dispatchEvent(
        new dom.TestEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }),
      );
      popupTextarea.dispatchEvent(
        new dom.TestEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }),
      );
    });
    assert.equal(stepChanges, 0, "Backspace/Delete inside FX popup must never delete canvas steps");

    // 3. readOnly=true disables the formula textarea and palette chips.
    await dom.render(
      React.createElement(ScriptEquationEditorPopup, {
        value: "1 + 2",
        variables: [],
        bindings: [],
        readOnly: true,
        onChange: () => {},
        onClose: () => {
          closed = true;
        },
      }),
    );
    const readonlyTextarea = dom.container.querySelector("textarea");
    assert.equal(readonlyTextarea.disabled, true, "readOnly must disable FX equation textarea");
    assert.equal(closed, false);
  } finally {
    await dom.cleanup();
  }
});

test("SE-EX-08: NumberListEditor never writes NaN and BeatInspector rejects zero denominator", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    // 1. NumberListEditor clearing an entry must never emit NaN.
    const emittedLists = [];
    await dom.render(
      React.createElement(NumberListEditor, {
        items: [10, 20],
        readOnly: false,
        onChange: (next) => emittedLists.push(next),
      }),
    );
    const firstInput = dom.container.querySelector("input");
    assert.ok(firstInput);
    await dom.setInputValue(firstInput, "");
    await dom.setInputValue(firstInput, "not-a-number");
    for (const list of emittedLists) {
      assert.ok(list.every((n) => typeof n === "number" && Number.isFinite(n)));
    }

    // 2. BeatInspector rejects 0 denominator with an alert and never emits [1, 1, 0].
    const emittedBeats = [];
    const validity = [];
    await dom.render(
      React.createElement(ExpressionEditor, {
        value: [1, 1, 4],
        variable: "note",
        bindings: [{ name: "note", object: "notes" }],
        readOnly: false,
        expectedType: "beat",
        onValidityChange: (valid, error) => validity.push({ valid, error }),
        onChange: (next) => emittedBeats.push(next),
      }),
    );
    const beatInputs = [
      ...dom.container.querySelectorAll(".redux-script-expression-inspector-fields.is-beat input"),
    ];
    assert.equal(
      beatInputs.length,
      3,
      "BeatInspector should render whole, numerator, denominator inputs",
    );
    await dom.setInputValue(beatInputs[2], "0");
    assert.ok(
      dom.container.querySelector(".redux-script-expression-error[role='alert']"),
      "zero beat denominator must render an inline validation error",
    );
    assert.equal(validity.at(-1)?.valid, false);
    assert.equal(
      emittedBeats.some((beat) => Array.isArray(beat) && beat[2] === 0),
      false,
      "BeatInspector must never emit a zero denominator",
    );
  } finally {
    await dom.cleanup();
  }
});

test("SE-OP-03 & SE-OP-08: CRUD editor wires semantic target candidates, full create fields, numeric isFake, and safe field switching", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    const record = {
      bindings: [
        { name: "note", bindTo: "binding", type: { kind: "entityId", entity: "note" } },
        { name: "line", bindTo: "binding", type: { kind: "entityId", entity: "line" } },
        { name: "targetLine", bindTo: "parameter", type: { kind: "entityId", entity: "line" } },
      ],
    };
    const context = {
      includeSelection: true,
      lines: [
        { index: 0, name: "Main" },
        { index: 1, name: "FX" },
      ],
    };
    const candidatesByEntity = {
      line: entityTargetCandidates(record, "line", context),
      note: entityTargetCandidates(record, "note", context),
      event: entityTargetCandidates(record, "event", context),
    };

    // 1. Update note uses real PR-4 semantic target candidates (enabled select, non-empty options).
    let updateStep = {
      op: "update",
      object: "notes",
      id: { kind: "identifier", name: "note" },
      fields: [{ field: "isFake", value: 0 }],
    };
    await dom.render(
      React.createElement(ObjectOperationEditor, {
        step: updateStep,
        readOnly: false,
        bindings: [{ name: "note", object: "notes" }],
        variables: [],
        variableTypes: new Map(),
        targetCandidates: candidatesByEntity.note,
        targetCandidatesByEntity: candidatesByEntity,
        onChange: (next) => {
          updateStep = next;
        },
      }),
    );
    const selects = [...dom.container.querySelectorAll("select")];
    assert.ok(selects.length >= 2);
    const targetSelect = selects[0];
    assert.equal(
      targetSelect.disabled,
      false,
      "semantic target select must be enabled when candidates exist",
    );
    assert.ok(targetSelect.querySelectorAll("option").length >= 2);

    // Toggling isFake emits numeric 1 (matching compiler NUMBER type), never boolean true.
    const isFakeSelect = selects.find((select) =>
      [...select.querySelectorAll("option")].every((opt) => opt.value === "0" || opt.value === "1"),
    );
    assert.ok(isFakeSelect, "isFake should render numeric 0/1 select");
    await dom.setInputValue(isFakeSelect, "1");
    assert.strictEqual(updateStep.fields[0].value, 1);

    // 2. Create note exposes lineId and full configurable schema fields.
    const createStep = {
      op: "create",
      object: "notes",
      binding: "newNote",
      fields: [{ field: "startTime", value: [0, 0, 1] }],
    };
    await dom.render(
      React.createElement(ObjectOperationEditor, {
        step: createStep,
        readOnly: false,
        bindings: [{ name: "line", object: "lines" }],
        variables: [],
        variableTypes: new Map(),
        targetCandidates: candidatesByEntity.note,
        targetCandidatesByEntity: candidatesByEntity,
        onChange: () => {},
      }),
    );
    const createFieldSelect = [...dom.container.querySelectorAll("select")].find((select) =>
      [...select.querySelectorAll("option")].some((opt) => opt.value === "lineId"),
    );
    assert.ok(createFieldSelect, "create note must expose lineId and schema properties");
    const createOptions = new Set(
      [...createFieldSelect.querySelectorAll("option")].map((opt) => opt.value),
    );
    for (const field of ["lineId", "positionX", "speed", "isFake", "above"]) {
      assert.ok(createOptions.has(field), `create note should allow configuring ${field}`);
    }

    // 3. Replacing a numeric line field with `Name` resets value to string "" and renders text input.
    let lineUpdate = {
      op: "update",
      object: "lines",
      id: { kind: "identifier", name: "line" },
      fields: [{ field: "zOrder", value: 5 }],
    };
    const renderLineUpdate = async () => {
      await dom.render(
        React.createElement(ObjectOperationEditor, {
          step: lineUpdate,
          readOnly: false,
          bindings: [{ name: "line", object: "lines" }],
          variables: [],
          variableTypes: new Map(),
          targetCandidates: candidatesByEntity.line,
          targetCandidatesByEntity: candidatesByEntity,
          onChange: (next) => {
            lineUpdate = next;
          },
        }),
      );
    };
    await renderLineUpdate();
    const fieldNameSelect = [...dom.container.querySelectorAll("select")].find((select) =>
      [...select.querySelectorAll("option")].some((opt) => opt.value === "Name"),
    );
    assert.ok(fieldNameSelect);
    await dom.setInputValue(fieldNameSelect, "Name");
    assert.equal(lineUpdate.fields[0].field, "Name");
    assert.equal(typeof lineUpdate.fields[0].value, "string");
    await renderLineUpdate();
    const nameInput = dom.container.querySelector("input[type='text']");
    assert.ok(nameInput, "switching field to Name must render a text input");
    assert.equal(nameInput.getAttribute("inputmode"), null);
  } finally {
    await dom.cleanup();
  }
});

test("SE-OP-08 & SE-OP-03: AssignmentTargetEditor restores event start/end, drops *Control ghosts, and StepEditorSurface preserves if.when & forEach sources", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    // 1. Event assignment fields include `start` and `end`.
    const eventAssign = {
      op: "assign",
      target: {
        kind: "member",
        receiver: { kind: "binding", name: "ev", object: "events" },
        name: "start",
      },
      value: 0,
    };
    await dom.render(
      React.createElement(AssignmentTargetEditor, {
        step: eventAssign,
        bindings: [{ name: "ev", object: "events" }],
        readOnly: false,
        onChange: () => {},
      }),
    );
    const eventFieldValues = new Set(
      [...dom.container.querySelectorAll("option")].map((opt) => opt.value),
    );
    assert.ok(eventFieldValues.has("start"), "event fields must include start");
    assert.ok(eventFieldValues.has("end"), "event fields must include end");

    // 2. Line assignment fields exclude the 5 invalid `*Control` ghosts.
    const lineAssign = {
      op: "assign",
      target: { kind: "member", receiver: { kind: "identifier", name: "line" }, name: "Name" },
      value: "A",
    };
    await dom.render(
      React.createElement(AssignmentTargetEditor, {
        step: lineAssign,
        bindings: [{ name: "line", object: "lines" }],
        readOnly: false,
        onChange: () => {},
      }),
    );
    const lineFieldValues = new Set(
      [...dom.container.querySelectorAll("option")].map((opt) => opt.value),
    );
    for (const ghost of ["alphaControl", "posControl", "sizeControl", "skewControl", "yControl"]) {
      assert.equal(
        lineFieldValues.has(ghost),
        false,
        `line fields must not expose invalid ${ghost}`,
      );
    }

    // 3. StepEditorSurface keeps existing `if.when` expression when opened and applies it intact.
    const existingWhen = {
      kind: "binary",
      operator: "greater",
      left: { kind: "identifier", name: "score" },
      right: 10,
    };
    const applied = [];
    await dom.render(
      React.createElement(StepEditorSurface, {
        key: "if-step",
        step: {
          op: "if",
          condition: { source: "chart", kind: "notes", test: "hasAny" },
          when: existingWhen,
          then: [],
          else: [],
        },
        isNew: false,
        readOnly: false,
        bindings: [],
        variables: ["score"],
        variableTypes: new Map([["score", { kind: "primitive", name: "number" }]]),
        position: { x: 24, y: 24, detached: false },
        positionReady: true,
        isDragging: false,
        isClosing: false,
        canvasScale: 1,
        onPositionChange: () => {},
        onDraggingChange: () => {},
        onClose: () => {},
        onCloseAnimationEnd: () => {},
        onApply: (step) => applied.push(step),
      }),
    );
    const applyBtn = [...dom.container.querySelectorAll("button")].find((btn) =>
      /apply/iu.test(btn.textContent),
    );
    assert.ok(applyBtn && !applyBtn.disabled);
    await click(dom, applyBtn);
    assert.deepEqual(
      applied[0]?.when,
      existingWhen,
      "opening and applying an `if` step must preserve its existing `when` condition",
    );

    // 4. StepEditorSurface for `forEach` exposes sub-collection `line.notes` / `line.events` and custom expression option.
    await dom.render(
      React.createElement(StepEditorSurface, {
        key: "foreach-step",
        step: {
          op: "forEach",
          source: { kind: "member", receiver: { kind: "identifier", name: "line" }, name: "notes" },
          binding: "note",
          steps: [],
        },
        isNew: false,
        readOnly: false,
        bindings: [{ name: "line", object: "lines" }],
        variables: ["customList"],
        variableTypes: new Map([
          ["customList", { kind: "array", element: "number", numeric: true }],
        ]),
        position: { x: 24, y: 24, detached: false },
        positionReady: true,
        isDragging: false,
        isClosing: false,
        canvasScale: 1,
        onPositionChange: () => {},
        onDraggingChange: () => {},
        onClose: () => {},
        onCloseAnimationEnd: () => {},
        onApply: () => {},
      }),
    );
    const forEachOptions = [...dom.container.querySelectorAll("option")].map((opt) => opt.value);
    assert.ok(
      forEachOptions.some((val) => val.includes("line") && val.includes("notes")),
      "forEach source presets must include enclosing line.notes",
    );
    assert.ok(
      forEachOptions.includes("var:customList"),
      "forEach source presets must include array variables in scope",
    );
    const expressionModeBtn = [...dom.container.querySelectorAll("button")].find((btn) =>
      /custom|expression/iu.test(btn.textContent),
    );
    assert.ok(expressionModeBtn, "forEach source editor must offer segmented expression mode");
    await click(dom, expressionModeBtn);
    assert.ok(
      dom.container.querySelector(".redux-script-expression-composer"),
      "switching forEach source to expression mode renders ExpressionComposer",
    );
  } finally {
    await dom.cleanup();
  }
});

test("PR-6B: secondary-page header shortcut binding and gesture trigger controls capture, persist, and clear cleanly", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom({ reducedMotion: true });
  try {
    let savedTriggers = [];
    const renderTrigger = async () => {
      await dom.render(
        React.createElement(ScriptTriggerConfigControl, {
          scriptKey: "workbench-local:demo",
          triggers: savedTriggers,
          onChange: (next) => {
            savedTriggers = next;
          },
        }),
      );
    };
    await renderTrigger();
    const toggleBtn = dom.container.querySelector("[data-script-trigger-toggle='true']");
    assert.ok(toggleBtn);
    await click(dom, toggleBtn);
    assert.ok(dom.document.querySelector("[data-script-trigger-popover='true']"));

    const radios = [...dom.document.querySelectorAll("[role='radio']")];
    const holdSeqRadio = radios.find((btn) => /hold/iu.test(btn.textContent));
    assert.ok(holdSeqRadio, "expected Hold + sequence mode radio");
    await click(dom, holdSeqRadio);

    const altRadio = [...dom.document.querySelectorAll("[role='radio']")].find(
      (btn) => btn.textContent.trim() === "Alt",
    );
    assert.ok(altRadio, "expected Alt modifier radio");
    await click(dom, altRadio);
    await click(dom, dom.document.querySelector("[data-script-trigger-save='true']"));
    assert.equal(savedTriggers.length, 1);
    assert.equal(savedTriggers[0].kind, "modifier-sequence");
    assert.equal(savedTriggers[0].modifier, "ALT");
    assert.equal(savedTriggers[0].inputKind, "digits");
    assert.equal(savedTriggers[0].enabled, true);

    await renderTrigger();
    assert.match(
      dom.container.querySelector(".redux-script-trigger-summary")?.textContent ?? "",
      /Alt/u,
    );
    assert.equal(
      dom.container
        .querySelector("[data-script-trigger-slot='true']")
        ?.getAttribute("data-trigger-active"),
      "true",
    );

    // Switching back to standard Shortcut mode clears custom gesture triggers.
    await click(dom, dom.container.querySelector("[data-script-trigger-toggle='true']"));
    const shortcutRadio = [...dom.document.querySelectorAll("[role='radio']")].find((btn) =>
      /^shortcut$/iu.test(btn.textContent.trim()),
    );
    assert.ok(shortcutRadio, "expected Shortcut mode radio");
    await click(dom, shortcutRadio);
    await click(dom, dom.document.querySelector("[data-script-trigger-save='true']"));
    assert.deepEqual(savedTriggers, []);
    await renderTrigger();
    assert.equal(
      dom.container
        .querySelector("[data-script-trigger-slot='true']")
        ?.getAttribute("data-trigger-active"),
      "false",
    );

    // Key mode rejects mouse buttons (disables Apply) and accepts valid chords like Alt+K.
    await click(dom, dom.container.querySelector("[data-script-trigger-toggle='true']"));
    const keyEdgeRadio = [...dom.document.querySelectorAll("[role='radio']")].find((btn) =>
      /key down/iu.test(btn.textContent),
    );
    assert.ok(keyEdgeRadio, "expected Key down / up mode radio");
    await click(dom, keyEdgeRadio);
    const keyInput = dom.document.querySelector(
      "[data-script-trigger-popover='true'] input[type='text']",
    );
    assert.ok(keyInput, "expected trigger key input");
    await dom.setInputValue(keyInput, "MOUSE0");
    assert.equal(
      dom.document.querySelector("[data-script-trigger-save='true']")?.disabled,
      true,
      "Apply must stay disabled for pointer keys",
    );
    await dom.setInputValue(keyInput, "Alt+K");
    await click(dom, dom.document.querySelector("[data-script-trigger-save='true']"));
    assert.equal(savedTriggers.length, 1);
    assert.equal(savedTriggers[0].kind, "key");
    assert.equal(savedTriggers[0].key, "K");
    assert.deepEqual(savedTriggers[0].modifiers, ["ALT"]);
    assert.equal(savedTriggers[0].phase, "up");

    // Shared ShortcutBindingControl flags host conflicts and stays synced with shortcutRegistry.
    const suffix = Date.now();
    const targetId = `test.script.binding.${suffix}`;
    const disposeOther = shortcutRegistry.registerShortcut({
      id: `test.conflict.${suffix}`,
      category: "editor",
      title: "Conflict Target",
      defaults: [{ key: "K", modifiers: ["CTRL", "SHIFT"] }],
      scope: "editor",
      run: () => {},
    });
    const disposeScript = shortcutRegistry.registerShortcut({
      id: targetId,
      category: "editor",
      title: "Demo Script",
      defaults: [{ key: "K", modifiers: ["CTRL", "SHIFT"] }],
      scope: "editor",
      run: () => {},
    });
    try {
      await dom.render(
        React.createElement(ShortcutBindingControl, {
          shortcutId: targetId,
          fallbackLabel: "Demo Script",
          compact: true,
        }),
      );
      const chips = [...dom.container.querySelectorAll(".redux-shortcut-chip")];
      assert.equal(chips.length, 1, "expected registered shortcut chip");
      assert.equal(
        chips[0].getAttribute("data-conflict"),
        "true",
        "shortcut colliding with host shortcut must flag conflict",
      );
    } finally {
      disposeScript();
      disposeOther();
    }
  } finally {
    await dom.cleanup();
  }
});
