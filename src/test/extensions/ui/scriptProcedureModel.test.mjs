/** Procedure helpers keep main steps first and recorded actions stay declarative. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  appendRecordedProcedure,
  createProcedureStep,
  normalizeRootSteps,
  procedureChoices,
  renameProcedureStep,
  splitRootFlows,
} from "../../../frontend/screens/editor/inspector/scripts/scriptProcedures.ts";
import { macroStepsToDeclarativeScript } from "../../../core/edit/session/macroToScript.ts";

test("procedures have random renameable names, stable ids, and stay below the red main flow", () => {
  const first = createProcedureStep(
    [],
    (code) => `过程 ${code}`,
    () => 0.5,
  );
  const second = createProcedureStep(
    [first],
    (code) => `过程 ${code}`,
    () => 0.5,
  );
  assert.notEqual(first.id, second.id);
  assert.match(first.name, /^过程 [0-9A-F]{4}$/u);

  const main = { op: "notice", message: "main" };
  const normalized = normalizeRootSteps([first, main, second]);
  assert.deepEqual(
    normalized.map((step) => step.op),
    ["notice", "procedure", "procedure"],
  );
  assert.deepEqual(procedureChoices(normalized), [
    { id: first.id, name: first.name },
    { id: second.id, name: second.name },
  ]);
  assert.deepEqual(splitRootFlows(normalized).main, [main]);
  assert.deepEqual(
    splitRootFlows(normalized).procedures.map(({ step, index }) => ({ id: step.id, index })),
    [
      { id: first.id, index: 1 },
      { id: second.id, index: 2 },
    ],
  );

  const renamed = renameProcedureStep(normalized, first.id, "镜面批次");
  assert.equal(procedureChoices(renamed)[0].id, first.id);
  assert.equal(procedureChoices(renamed)[0].name, "镜面批次");
});

test("a recorded take becomes a separate yellow procedure and leaves the red main flow untouched", () => {
  const main = [{ op: "notice", message: "main stays" }];
  const converted = macroStepsToDeclarativeScript([
    {
      historyId: 1,
      label: "Add note",
      affectedCount: 1,
      at: 1,
      replayable: true,
      payload: {
        kind: "notes.create",
        lineIndex: 0,
        notes: [
          {
            type: 1,
            startTime: [1, 0, 1],
            endTime: [1, 0, 1],
            positionX: 25,
          },
        ],
      },
    },
    {
      historyId: 2,
      label: "Nudge selected notes",
      affectedCount: 1,
      at: 2,
      replayable: true,
      payload: {
        kind: "notes.move",
        lineIndex: 0,
        deltaBeat: [0, 0, 1],
        deltaX: 40,
        scope: "selection",
      },
    },
  ]);
  assert.equal(converted.steps.length, 2);
  const procedure = createProcedureStep(
    [],
    (code) => `过程 ${code}`,
    () => 0.25,
  );
  const withTake = appendRecordedProcedure(main, { ...procedure, steps: converted.steps });
  assert.equal(withTake[0], main[0]);
  assert.equal(withTake.at(-1).op, "procedure");
  assert.equal(withTake.at(-1).steps.length, 2);
});

test("recording conversion covers cross-line batch moves, event values, and judge-line deletes", () => {
  const converted = macroStepsToDeclarativeScript([
    {
      historyId: 10,
      label: "Move notes to next line",
      affectedCount: 2,
      at: 10,
      replayable: true,
      payload: {
        kind: "notes.move",
        lineIndex: 0,
        deltaBeat: [1, 0, 1],
        deltaX: 16,
        targetLineDelta: 1,
        targets: [{ index: 0 }, { index: 1 }],
        scope: "selection",
      },
    },
    {
      historyId: 11,
      label: "Create text event",
      affectedCount: 1,
      at: 11,
      replayable: true,
      payload: {
        kind: "events.create",
        lineIndex: 1,
        layerIndex: 0,
        eventType: "textEvents",
        events: [
          {
            startTime: [0, 0, 1],
            endTime: [1, 0, 1],
            start: "Hello",
            end: "World",
          },
        ],
      },
    },
    {
      historyId: 12,
      label: "Edit color event",
      affectedCount: 1,
      at: 12,
      replayable: true,
      payload: {
        kind: "events.update",
        lineIndex: 0,
        layerIndex: 0,
        eventType: "colorEvents",
        patch: {
          start: [255, 0, 0],
          end: [0, 0, 255],
          bezier: true,
          bezierPoints: [0, 0, 1, 1],
        },
        targets: [{ index: 2 }],
        scope: "selection",
      },
    },
    {
      historyId: 13,
      label: "Delete judge line",
      affectedCount: 1,
      at: 13,
      replayable: true,
      payload: { kind: "lines.delete", lineIndex: 1 },
    },
    {
      historyId: 14,
      label: "Edit line control curves",
      affectedCount: 1,
      at: 14,
      replayable: true,
      payload: {
        kind: "lines.update",
        lineIndex: 0,
        patch: {
          alphaControl: [
            [0, 255],
            [1, 128],
          ],
          yControl: "0,0,1,1",
        },
      },
    },
  ]);
  assert.equal(converted.skipped.length, 0);
  const move = converted.steps.find(
    (step) =>
      step.op === "forEach" &&
      step.binding === "note" &&
      step.steps.some((inner) => inner.op === "assign" && inner.target.name === "lineIndex"),
  );
  assert.ok(move, "cross-line move emits a lineIndex assignment");
  const lineAssign = move.steps.find(
    (inner) => inner.op === "assign" && inner.target.name === "lineIndex",
  );
  assert.equal(lineAssign.value.kind, "binary");
  assert.equal(lineAssign.value.operator, "add");
  assert.equal(lineAssign.value.left.name, "lineIndex");
  assert.equal(lineAssign.value.right, 1);

  const textCreate = converted.steps.find(
    (step) => step.op === "create" && step.object === "events",
  );
  assert.ok(textCreate);
  assert.equal(textCreate.fields.find((field) => field.field === "startValue").value, "Hello");
  assert.equal(textCreate.fields.find((field) => field.field === "endValue").value, "World");

  const eventUpdate = converted.steps.find(
    (step) =>
      step.op === "forEach" &&
      step.binding === "event" &&
      step.steps.some((inner) => inner.op === "assign" && inner.target.name === "start"),
  );
  assert.ok(eventUpdate);
  const eventAssign = (field) =>
    eventUpdate.steps.find((inner) => inner.op === "assign" && inner.target.name === field).value;
  assert.equal(eventAssign("start"), "#ff0000");
  assert.equal(eventAssign("end"), "#0000ff");
  assert.equal(eventAssign("bezier"), true);
  assert.deepEqual(eventAssign("bezierPoints"), [0, 0, 1, 1]);

  const lineDelete = converted.steps.find(
    (step) => step.op === "delete" && step.object === "lines",
  );
  assert.ok(lineDelete);
  assert.equal(lineDelete.id.kind, "index");
  assert.equal(lineDelete.id.index, 1);

  const alphaAssign = converted.steps.find(
    (step) => step.op === "assign" && step.target.name === "alphaControl",
  );
  assert.deepEqual(alphaAssign.value, [
    [0, 255],
    [1, 128],
  ]);
  const yAssign = converted.steps.find(
    (step) => step.op === "assign" && step.target.name === "yControl",
  );
  assert.equal(yAssign.value, "0,0,1,1");
});
