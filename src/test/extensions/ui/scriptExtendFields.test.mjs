/** Extension-registered chart fields work as script fields, recorder fields, and completion candidates. */
import assert from "node:assert/strict";
import test from "node:test";
import { extendFields } from "../../../core/global/chart/extendFields.ts";
import {
  compileEditorSteps,
  compileEnvironmentForEditor,
} from "../../../core/scripts/editorProgram.ts";
import { macroStepsToDeclarativeScript } from "../../../core/edit/session/macroToScript.ts";
import {
  isMacroActionPayload,
  snapshotMacroEvent,
  snapshotMacroNote,
} from "../../../core/edit/session/macroPayload.ts";
import { scriptFormulaCompletionAt } from "../../../frontend/screens/editor/inspector/scripts/scriptFormulaCompletion.ts";

const OWNER = "test.script-extend-fields";

function registerFixtures() {
  extendFields.register(
    {
      id: "hand",
      objectKind: "note",
      field: "hand",
      label: "Hand",
      kind: "number",
    },
    OWNER,
  );
  extendFields.register(
    {
      id: "event-tag",
      objectKind: "event",
      field: "eventTag",
      label: "Event tag",
      kind: "select",
      options: [
        ["", "None"],
        ["lead", "Lead"],
      ],
    },
    OWNER,
  );
  extendFields.register(
    {
      id: "roll-weight",
      objectKind: "judgeLine",
      field: "rollWeight",
      label: "Roll weight",
      kind: "number",
    },
    OWNER,
  );
}

test("extendFields note/event/judgeLine registrations validate as live script write fields", () => {
  registerFixtures();
  try {
    const steps = [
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
              name: "hand",
            },
            value: 2,
          },
        ],
      },
      {
        op: "forEach",
        source: { kind: "member", receiver: { kind: "selection" }, name: "events" },
        binding: "event",
        steps: [
          {
            op: "assign",
            target: {
              kind: "member",
              receiver: { kind: "identifier", name: "event" },
              name: "eventTag",
            },
            value: "lead",
          },
        ],
      },
      {
        op: "forEach",
        source: { kind: "member", receiver: { kind: "selection" }, name: "lines" },
        binding: "line",
        steps: [
          {
            op: "assign",
            target: {
              kind: "member",
              receiver: { kind: "identifier", name: "line" },
              name: "rollWeight",
            },
            value: 0.5,
          },
        ],
      },
    ];
    const environment = compileEnvironmentForEditor();
    const compiled = compileEditorSteps(steps, environment);
    assert.equal(compiled.canExecute, true, JSON.stringify(compiled.diagnostics));

    extendFields.unregister("hand", OWNER);
    const missing = compileEditorSteps(steps, compileEnvironmentForEditor());
    assert.equal(missing.canExecute, false);
    assert.ok(missing.diagnostics.length > 0);
  } finally {
    extendFields.removeOwner(OWNER);
  }
});

test("recording snapshots, validation, and conversion preserve registered fields", () => {
  registerFixtures();
  try {
    const note = snapshotMacroNote({
      type: 1,
      startTime: [0, 0, 1],
      endTime: [0, 0, 1],
      positionX: 10,
      hitSound: "tap.wav",
      hand: 2,
    });
    const event = snapshotMacroEvent({
      startTime: [0, 0, 1],
      endTime: [1, 0, 1],
      start: "Hello",
      end: "World",
      inst: 1,
      font: "Sans",
      eventTag: "lead",
    });
    assert.equal(note.hand, 2);
    assert.equal(event.eventTag, "lead");
    assert.equal(isMacroActionPayload({ kind: "notes.create", lineIndex: 0, notes: [note] }), true);
    assert.equal(
      isMacroActionPayload({
        kind: "events.create",
        lineIndex: 0,
        layerIndex: -1,
        eventType: "textEvents",
        events: [event],
      }),
      true,
    );

    const converted = macroStepsToDeclarativeScript([
      {
        historyId: 1,
        label: "Create note",
        affectedCount: 1,
        at: 1,
        replayable: true,
        payload: { kind: "notes.create", lineIndex: 0, notes: [note] },
      },
      {
        historyId: 2,
        label: "Update note",
        affectedCount: 1,
        at: 2,
        replayable: true,
        payload: {
          kind: "notes.update",
          lineIndex: 0,
          patch: { hand: 4, hitSound: "flick.wav" },
          targets: [{ index: 0 }],
          scope: "selection",
        },
      },
      {
        historyId: 3,
        label: "Update event",
        affectedCount: 1,
        at: 3,
        replayable: true,
        payload: {
          kind: "events.update",
          lineIndex: 0,
          layerIndex: -1,
          eventType: "textEvents",
          patch: { eventTag: "accent", inst: 0, font: "Mono" },
          targets: [{ index: 0 }],
          scope: "selection",
        },
      },
      {
        historyId: 4,
        label: "Create line",
        affectedCount: 1,
        at: 4,
        replayable: true,
        payload: {
          kind: "lines.create",
          name: "Custom",
          props: { rollWeight: 0.75, father: 0 },
        },
      },
    ]);
    assert.equal(converted.skipped.length, 0);
    const noteCreate = converted.steps.find(
      (step) => step.op === "create" && step.object === "notes",
    );
    assert.equal(noteCreate.fields.find((entry) => entry.field === "hand")?.value, 2);
    assert.equal(noteCreate.fields.find((entry) => entry.field === "hitSound")?.value, "tap.wav");

    const eventPatch = converted.steps.find(
      (step) => step.op === "forEach" && step.binding === "event",
    );
    const assignValue = (name) =>
      eventPatch.steps.find((inner) => inner.op === "assign" && inner.target.name === name)?.value;
    assert.equal(assignValue("eventTag"), "accent");
    assert.equal(assignValue("inst"), 0);
    assert.equal(assignValue("font"), "Mono");

    const lineCreate = converted.steps.find(
      (step) => step.op === "create" && step.object === "lines",
    );
    assert.equal(lineCreate.fields.find((entry) => entry.field === "rollWeight")?.value, 0.75);

    const completion = scriptFormulaCompletionAt("note.ha", "note.ha".length, {
      variableTypes: new Map([["note", { kind: "object", name: "notes" }]]),
      bindings: [],
      registeredFields: { notes: [{ name: "hand", type: "number" }] },
    });
    assert.ok(
      completion?.candidates.some((candidate) => candidate.name === "hand"),
      "registered extend field appears in dot completion",
    );
  } finally {
    extendFields.removeOwner(OWNER);
  }
});
