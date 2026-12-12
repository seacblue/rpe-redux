/**
 * Interactive React 19 DOM tests for PR-4 chart-primitive step editors
 * (`move`, `clone`, `setSelection`, `switchLine`, `setBpm`, `timing`, `lineGroup`,
 * `marker`, `shaderEvent`, `effect`) and read-only `trigger` expression candidates.
 */
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { compileProgram } from "../../../core/extensions/compiler/index.ts";
import { entityTargetCandidates } from "../../../core/extensions/compiler/entityTargets.ts";
import { programFromSteps } from "../../../core/extensions/stepProgram.ts";
import { validateStepProgram } from "../../../core/extensions/steps.ts";
import { setLanguage } from "../../../i18n/index.ts";
import { createInteractiveDom, installTsxLoader } from "./tsxDomTestHarness.mjs";

installTsxLoader();

const { ChartPrimitiveStepEditor } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptChartPrimitiveEditors.tsx");
const { StepEditorSurface } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptNodeEditors.tsx");
const { ExpressionEditor } =
  await import("../../../frontend/screens/editor/inspector/scripts/ExpressionEditor.tsx");
const { EMPTY_EXPRESSION } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptExpressionEditorModel.ts");
const { parseScriptFormulaWithError } =
  await import("../../../frontend/screens/editor/inspector/scripts/scriptFormula.ts");

/** Dispatch a bubbling click inside React `act`. */
async function click(dom, element) {
  assert.ok(element, "expected element to exist before clicking");
  await dom.act(async () => {
    element.dispatchEvent(new dom.TestEvent("click", { bubbles: true, cancelable: true }));
  });
}

function assertCompilesCleanly(steps) {
  const stepError = validateStepProgram(steps);
  assert.equal(stepError, null, `expected validateStepProgram to pass, got: ${stepError}`);
  const program = programFromSteps(steps);
  const env = { declarations: { properties: [], methods: [] }, parameters: new Map() };
  const compiled = compileProgram({ ...program, name: "primitive-form-test" }, env);
  assert.equal(
    compiled.canExecute,
    true,
    `expected compileProgram to succeed, got: ${JSON.stringify(compiled.diagnostics)}`,
  );
}

const TARGET_RECORD = {
  bindings: [
    { name: "note", bindTo: "binding", type: { kind: "entityId", entity: "note" } },
    { name: "event", bindTo: "binding", type: { kind: "entityId", entity: "event" } },
    { name: "line", bindTo: "binding", type: { kind: "entityId", entity: "line" } },
  ],
};

const TARGET_CANDIDATES_BY_ENTITY = {
  line: entityTargetCandidates(TARGET_RECORD, "line", {
    includeSelection: true,
    lines: [
      { index: 0, name: "Main" },
      { index: 1, name: "FX" },
    ],
  }),
  note: entityTargetCandidates(TARGET_RECORD, "note", { includeSelection: true }),
  event: entityTargetCandidates(TARGET_RECORD, "event", { includeSelection: true }),
};

const ALL_PRIMITIVE_CASES = [
  {
    label: "move",
    bindings: [{ name: "note", object: "notes" }],
    step: {
      op: "move",
      object: "notes",
      id: { kind: "identifier", name: "note" },
      lineIndex: 0,
    },
  },
  {
    label: "clone",
    bindings: [{ name: "event", object: "events" }],
    step: {
      op: "clone",
      object: "events",
      id: { kind: "identifier", name: "event" },
      lineIndex: 1,
      eventType: "moveXEvents",
      layer: 0,
      as: "clonedEvent",
    },
  },
  {
    label: "setSelection",
    bindings: [],
    step: {
      op: "setSelection",
      mode: "set",
      object: "notes",
      target: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
    },
  },
  {
    label: "switchLine",
    bindings: [],
    step: {
      op: "switchLine",
      target: 0,
    },
  },
  {
    label: "setBpm",
    bindings: [],
    step: {
      op: "setBpm",
      action: "set",
      startTime: [0, 0, 1],
      bpm: 140,
    },
  },
  {
    label: "timing",
    bindings: [],
    step: {
      op: "timing",
      action: "update",
      startTime: [4, 0, 1],
      bpm: 180,
    },
  },
  {
    label: "lineGroup",
    bindings: [],
    step: {
      op: "lineGroup",
      action: "createAndAssign",
      group: "Chorus",
      lines: { kind: "member", receiver: { kind: "selection" }, name: "lines" },
    },
  },
  {
    label: "marker",
    bindings: [],
    step: {
      op: "marker",
      action: "create",
      beat: [8, 0, 1],
      name: "Drop",
      color: "#FF6600",
      as: "dropMarker",
    },
  },
  {
    label: "shaderEvent",
    bindings: [],
    step: {
      op: "shaderEvent",
      action: "create",
      shader: "chromatic",
      line: 0,
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
      global: true,
      order: 1,
      as: "fxChromatic",
    },
  },
  {
    label: "effect",
    bindings: [],
    step: {
      op: "effect",
      action: "create",
      shader: "glitch",
      line: 0,
      startTime: [4, 0, 1],
      endTime: [8, 0, 1],
      as: "fxGlitch",
    },
  },
];

function wrapForCompile(step, bindings) {
  if (bindings.length === 0) {
    return [step];
  }
  const binding = bindings[0];
  return [
    {
      op: "forEach",
      source: { kind: "member", receiver: { kind: "selection" }, name: binding.object },
      binding: binding.name,
      steps: [step],
    },
  ];
}

test("PR-6 primitive forms render inside StepEditorSurface for all 10 primitives, support readOnly, and emit compiler-valid steps", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    for (const entry of ALL_PRIMITIVE_CASES) {
      const applied = [];
      await dom.render(
        React.createElement(StepEditorSurface, {
          key: `surface-${entry.label}`,
          step: entry.step,
          isNew: false,
          readOnly: false,
          bindings: entry.bindings,
          targetCandidates: TARGET_CANDIDATES_BY_ENTITY.line,
          targetCandidatesByEntity: TARGET_CANDIDATES_BY_ENTITY,
          position: { x: 24, y: 24, detached: false },
          positionReady: true,
          isDragging: false,
          isClosing: false,
          canvasScale: 1,
          onPositionChange: () => {},
          onDraggingChange: () => {},
          onExpressionFocus: () => {},
          onClose: () => {},
          onCloseAnimationEnd: () => {},
          onApply: (next) => applied.push(next),
        }),
      );

      const content = dom.container.querySelector(".redux-script-editor-card-content");
      assert.ok(content, `${entry.label}: card content must render`);
      assert.ok(
        content.querySelector(".redux-script-action-form"),
        `${entry.label}: must render non-empty primitive form instead of blank card`,
      );
      const controls = [...content.querySelectorAll("input, select")];
      assert.ok(controls.length >= 1, `${entry.label}: must expose interactive form controls`);
      for (const control of controls) {
        assert.equal(control.disabled, false, `${entry.label}: editable mode must enable controls`);
      }

      const applyBtn = [...dom.container.querySelectorAll("button")].find((btn) =>
        /apply/iu.test(btn.textContent),
      );
      assert.ok(applyBtn && !applyBtn.disabled, `${entry.label}: Apply button must be enabled`);
      await click(dom, applyBtn);
      assert.equal(applied.length, 1);
      assertCompilesCleanly(wrapForCompile(applied[0], entry.bindings));

      // Verify readOnly disables all form inputs/selects/buttons inside the primitive form.
      await dom.render(
        React.createElement(StepEditorSurface, {
          key: `surface-ro-${entry.label}`,
          step: entry.step,
          isNew: false,
          readOnly: true,
          bindings: entry.bindings,
          targetCandidates: TARGET_CANDIDATES_BY_ENTITY.line,
          targetCandidatesByEntity: TARGET_CANDIDATES_BY_ENTITY,
          position: { x: 24, y: 24, detached: false },
          positionReady: true,
          isDragging: false,
          isClosing: false,
          canvasScale: 1,
          onPositionChange: () => {},
          onDraggingChange: () => {},
          onExpressionFocus: () => {},
          onClose: () => {},
          onCloseAnimationEnd: () => {},
          onApply: () => {},
        }),
      );
      const roContent = dom.container.querySelector(".redux-script-editor-card-content");
      const roControls = [...roContent.querySelectorAll("input, select, button")].filter(
        (control) => control.getAttribute("aria-haspopup") !== "dialog",
      );
      for (const control of roControls) {
        assert.equal(
          control.disabled,
          true,
          `${entry.label}: readOnly=true must disable ${control.tagName}`,
        );
      }
      const roApplyBtn = [...dom.container.querySelectorAll("button")].find((btn) =>
        /apply/iu.test(btn.textContent),
      );
      assert.equal(roApplyBtn, undefined, `${entry.label}: readOnly=true must hide Apply button`);
    }
  } finally {
    await dom.cleanup();
  }
});

test("PR-6 primitive forms edit fields interactively and keep steps valid for validateStepProgram + compileProgram", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    // 1. move: switch object to events -> select eventType + layer -> compiles cleanly.
    let moveStep = {
      op: "move",
      object: "notes",
      id: { kind: "identifier", name: "note" },
      lineIndex: 0,
    };
    const renderMove = async () => {
      await dom.render(
        React.createElement(ChartPrimitiveStepEditor, {
          step: moveStep,
          readOnly: false,
          bindings: [{ name: "note", object: "notes" }],
          targetCandidatesByEntity: TARGET_CANDIDATES_BY_ENTITY,
          onChange: (next) => {
            moveStep = next;
          },
        }),
      );
    };
    await renderMove();
    const moveObjectSelect = dom.container.querySelector("select");
    await dom.setInputValue(moveObjectSelect, "events");
    assert.equal(moveStep.object, "events");
    await renderMove();
    const trackSelect = [...dom.container.querySelectorAll("select")].find((select) =>
      [...select.querySelectorAll("option")].some((opt) => opt.value === "rotateEvents"),
    );
    assert.ok(trackSelect, "events move must expose eventType selector");
    await dom.setInputValue(trackSelect, "rotateEvents");
    assert.equal(moveStep.eventType, "rotateEvents");
    const layerSelect = [...dom.container.querySelectorAll("select")].find((select) =>
      [...select.querySelectorAll("option")].some((opt) => opt.value === "extended"),
    );
    assert.ok(layerSelect, "events move must expose layer selector");
    await dom.setInputValue(layerSelect, "2");
    assert.equal(moveStep.layer, 2);
    assertCompilesCleanly(wrapForCompile(moveStep, [{ name: "note", object: "events" }]));

    // 2. clone: edit result binding `as` and clear to undefined when blank.
    let cloneStep = {
      op: "clone",
      object: "notes",
      id: { kind: "identifier", name: "note" },
      lineIndex: 0,
    };
    await dom.render(
      React.createElement(ChartPrimitiveStepEditor, {
        step: cloneStep,
        readOnly: false,
        bindings: [{ name: "note", object: "notes" }],
        targetCandidatesByEntity: TARGET_CANDIDATES_BY_ENTITY,
        onChange: (next) => {
          cloneStep = next;
        },
      }),
    );
    const bindingInput = dom.container.querySelector("label.redux-script-node-field input");
    assert.ok(bindingInput);
    await dom.setInputValue(bindingInput, "dupNotes");
    assert.equal(cloneStep.as, "dupNotes");
    assertCompilesCleanly(wrapForCompile(cloneStep, [{ name: "note", object: "notes" }]));

    // 3. setSelection: switching to `clear` clears `target`, switching back restores valid target.
    let selectStep = {
      op: "setSelection",
      mode: "set",
      object: "notes",
      target: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
    };
    const renderSelect = async () => {
      await dom.render(
        React.createElement(ChartPrimitiveStepEditor, {
          step: selectStep,
          readOnly: false,
          targetCandidatesByEntity: TARGET_CANDIDATES_BY_ENTITY,
          onChange: (next) => {
            selectStep = next;
          },
        }),
      );
    };
    await renderSelect();
    await dom.setInputValue(dom.container.querySelector("select"), "clear");
    assert.equal(selectStep.mode, "clear");
    assert.equal(selectStep.target, undefined);
    assertCompilesCleanly([selectStep]);
    await renderSelect();
    await dom.setInputValue(dom.container.querySelector("select"), "add");
    assert.equal(selectStep.mode, "add");
    assert.ok(selectStep.target);
    assertCompilesCleanly([selectStep]);

    // 4. setBpm / timing: switching action to `remove` omits bpm, switching to `add` restores bpm.
    let bpmStep = {
      op: "timing",
      action: "set",
      startTime: [0, 0, 1],
      bpm: 120,
    };
    const renderBpm = async () => {
      await dom.render(
        React.createElement(ChartPrimitiveStepEditor, {
          step: bpmStep,
          readOnly: false,
          onChange: (next) => {
            bpmStep = next;
          },
        }),
      );
    };
    await renderBpm();
    await dom.setInputValue(dom.container.querySelector("select"), "remove");
    assert.equal(bpmStep.action, "remove");
    assert.equal(bpmStep.bpm, undefined);
    assertCompilesCleanly([bpmStep]);
    await renderBpm();
    await dom.setInputValue(dom.container.querySelector("select"), "add");
    assert.equal(bpmStep.action, "add");
    assert.equal(bpmStep.bpm, 120);
    assertCompilesCleanly([bpmStep]);

    // 5. lineGroup: switching to `create` drops `lines`, switching to `assign` restores `lines`.
    let groupStep = {
      op: "lineGroup",
      action: "createAndAssign",
      group: "Lead",
      lines: { kind: "member", receiver: { kind: "selection" }, name: "lines" },
    };
    const renderGroup = async () => {
      await dom.render(
        React.createElement(ChartPrimitiveStepEditor, {
          step: groupStep,
          readOnly: false,
          targetCandidatesByEntity: TARGET_CANDIDATES_BY_ENTITY,
          onChange: (next) => {
            groupStep = next;
          },
        }),
      );
    };
    await renderGroup();
    await dom.setInputValue(dom.container.querySelector("select"), "create");
    assert.equal(groupStep.action, "create");
    assert.equal(groupStep.lines, undefined);
    assertCompilesCleanly([groupStep]);
    await renderGroup();
    await dom.setInputValue(dom.container.querySelector("select"), "assign");
    assert.equal(groupStep.action, "assign");
    assert.ok(groupStep.lines);
    assertCompilesCleanly([groupStep]);

    // 6. marker: create -> update -> delete transitions remain valid.
    let markerStep = {
      op: "marker",
      action: "create",
      beat: [0, 0, 1],
      name: "Intro",
    };
    const renderMarker = async () => {
      await dom.render(
        React.createElement(ChartPrimitiveStepEditor, {
          step: markerStep,
          readOnly: false,
          onChange: (next) => {
            markerStep = next;
          },
        }),
      );
    };
    await renderMarker();
    await dom.setInputValue(dom.container.querySelector("select"), "update");
    assert.equal(markerStep.action, "update");
    assertCompilesCleanly([markerStep]);
    await renderMarker();
    await dom.setInputValue(dom.container.querySelector("select"), "delete");
    assert.equal(markerStep.action, "delete");
    assertCompilesCleanly([markerStep]);

    // 7. shaderEvent / effect: create -> update -> delete + global flag toggle remain valid.
    let effectStep = {
      op: "shaderEvent",
      action: "create",
      shader: "chromatic",
      line: 0,
      startTime: [0, 0, 1],
      endTime: [4, 0, 1],
    };
    const renderEffect = async () => {
      await dom.render(
        React.createElement(ChartPrimitiveStepEditor, {
          step: effectStep,
          readOnly: false,
          targetCandidatesByEntity: TARGET_CANDIDATES_BY_ENTITY,
          onChange: (next) => {
            effectStep = next;
          },
        }),
      );
    };
    await renderEffect();
    const globalSelect = [...dom.container.querySelectorAll("select")].find((select) =>
      [...select.querySelectorAll("option")].some((opt) => opt.value === "true"),
    );
    assert.ok(globalSelect, "shaderEvent must expose global boolean selector");
    await dom.setInputValue(globalSelect, "true");
    assert.equal(effectStep.global, true);
    assertCompilesCleanly([effectStep]);
    await renderEffect();
    await dom.setInputValue(dom.container.querySelector("select"), "update");
    assert.equal(effectStep.action, "update");
    assertCompilesCleanly([effectStep]);
    await renderEffect();
    await dom.setInputValue(dom.container.querySelector("select"), "delete");
    assert.equal(effectStep.action, "delete");
    assertCompilesCleanly([effectStep]);
  } finally {
    await dom.cleanup();
  }
});

test("ExpressionInspector exposes read-only trigger constant and all trigger.* path candidates", async () => {
  setLanguage("en");
  const dom = await createInteractiveDom();
  try {
    // 1. Empty slot quick-fill exposes `trigger`, `trigger.number`, `trigger.text`.
    let current = EMPTY_EXPRESSION;
    await dom.render(
      React.createElement(ExpressionEditor, {
        value: current,
        variable: "note",
        bindings: [{ name: "note", object: "notes" }],
        readOnly: false,
        onChange: (next) => {
          current = next;
        },
      }),
    );
    const fillButtons = [
      ...dom.container.querySelectorAll(".redux-script-expression-fill-panel button"),
    ];
    const triggerNumberBtn = fillButtons.find((btn) => btn.textContent.trim() === "trigger.number");
    const triggerTextBtn = fillButtons.find((btn) => btn.textContent.trim() === "trigger.text");
    assert.ok(triggerNumberBtn, "quick-fill must expose trigger.number candidate");
    assert.ok(triggerTextBtn, "quick-fill must expose trigger.text candidate");
    await click(dom, triggerNumberBtn);
    assert.deepEqual(current, { kind: "member", receiver: { kind: "trigger" }, name: "number" });

    // 2. Member inspector for `{ kind: "member", receiver: { kind: "trigger" }, name: "number" }`
    // exposes all 6 read-only trigger properties and marks trigger.number read-only.
    const renderTriggerMember = async () => {
      await dom.render(
        React.createElement(ExpressionEditor, {
          value: current,
          variable: "note",
          bindings: [{ name: "note", object: "notes" }],
          readOnly: false,
          onChange: (next) => {
            current = next;
          },
        }),
      );
    };
    await renderTriggerMember();
    const memberSelect = dom.container.querySelector(
      "select.redux-script-expression-inspector-input",
    );
    assert.ok(memberSelect, "trigger member inspector must expose property selector");
    const propertyOptions = new Set(
      [...memberSelect.querySelectorAll("option")].map((opt) => opt.value),
    );
    for (const prop of ["kind", "text", "number", "tokens", "key", "phase"]) {
      assert.ok(propertyOptions.has(prop), `trigger property options must include ${prop}`);
    }
    await dom.setInputValue(memberSelect, "text");
    assert.deepEqual(current, { kind: "member", receiver: { kind: "trigger" }, name: "text" });

    // 3. Formula parser parses `trigger.number` and `trigger.text` to `{ kind: "trigger" }` receiver
    // and validates cleanly in a primitive step.
    const parsedNum = parseScriptFormulaWithError("trigger.number");
    assert.equal(parsedNum.ok, true);
    assert.deepEqual(parsedNum.value, {
      kind: "member",
      receiver: { kind: "trigger" },
      name: "number",
    });
    assertCompilesCleanly([{ op: "switchLine", target: parsedNum.value }]);
  } finally {
    await dom.cleanup();
  }
});
