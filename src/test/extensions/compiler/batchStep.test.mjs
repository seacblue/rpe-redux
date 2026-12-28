/** Verifies compact batch Steps and macro recipes use the same multi-edit planner. */
import assert from "node:assert/strict";
import test from "node:test";
import { createChart, createLine, createNote } from "../../../core/global/chart/chart.ts";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { captureSelection } from "../../../core/edit/selection/snapshot.ts";
import { previewMultiEdit } from "../../../core/edit/multiEdit/plan.ts";
import { previewEventClone } from "../../../core/edit/multiEdit/clone.ts";
import { defaultCloneParameters } from "../../../core/edit/multiEdit/parameters.ts";
import { executeProgram } from "../../../core/scripts/compiler/runtime.ts";
import { compileEnvironmentForEditor } from "../../../core/scripts/editorProgram.ts";
import { programFromSteps } from "../../../core/scripts/stepProgram.ts";
import { replayMacro } from "../../../core/edit/session/macroRecorder.ts";
import { macroPayloadFromRecipe } from "../../../core/edit/session/macroPayload.ts";
import { macroStepsToDeclarativeScript } from "../../../core/edit/session/macroToScript.ts";

const values = {
  mode: "edit",
  field: "positionX",
  operation: "By",
  lower: "12",
  upper: "0",
  easingType: 2,
  cycle: "1 -1",
  disturbance: "0",
  eventApplicationMode: "per-line",
  eventTypes: [],
};

test("recipe capture drops transient seed but preserves clone division", () => {
  const payload = macroPayloadFromRecipe({
    id: "builtin.multi-edit.notes",
    params: { ...values, seed: 987654 },
  });
  assert.equal(payload.kind, "batch.edit");
  assert.equal("seed" in payload.values, false);

  const clone = defaultCloneParameters("0");
  const clonePayload = macroPayloadFromRecipe({
    id: "builtin.multi-edit.clone",
    params: { ...clone, seed: 123, division: 8 },
  });
  assert.equal(clonePayload.kind, "batch.clone");
  assert.equal(clonePayload.division, 8);
  assert.equal("seed" in clonePayload.values, false);
});

test("macro conversion keeps edit and clone as separate native steps", () => {
  const converted = macroStepsToDeclarativeScript([
    {
      historyId: 10,
      label: "Batch edit",
      affectedCount: 1,
      at: 10,
      replayable: true,
      payload: {
        kind: "batch.edit",
        object: "events",
        values: { ...values, eventTypes: ["moveXEvents"] },
      },
    },
    {
      historyId: 11,
      label: "Clone events",
      affectedCount: 1,
      at: 11,
      replayable: true,
      payload: { kind: "batch.clone", values: defaultCloneParameters("1 2"), division: 4 },
    },
  ]);
  assert.deepEqual(
    converted.steps.map((step) => step.op),
    ["batchEdit", "cloneEvents"],
  );
});

function sessionWithNotes() {
  const chart = createChart();
  chart.judgeLineList = [createLine("Main")];
  chart.judgeLineList[0].notes = [createNote(1, [1, 0, 1], 0), createNote(1, [2, 0, 1], 20)];
  chart.judgeLineList[0].numOfNotes = 2;
  const session = new EditorSession(chart);
  session.selection = new Set([0, 1]);
  return session;
}

test("batch Step matches previewMultiEdit for a distributed note edit", () => {
  const session = sessionWithNotes();
  const expected = previewMultiEdit(captureSelection(session), "notes", values);
  const result = executeProgram(
    session,
    programFromSteps([
      {
        op: "batchEdit",
        target: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
        recipe: values,
      },
    ]),
    compileEnvironmentForEditor(),
  );
  assert.equal(result.ok, true, result.ok ? "" : result.reason);
  assert.equal(
    result.plan.chart.judgeLineList[0].notes[0].positionX,
    expected.chart.judgeLineList[0].notes[0].positionX,
  );
  assert.equal(
    result.plan.chart.judgeLineList[0].notes[1].positionX,
    expected.chart.judgeLineList[0].notes[1].positionX,
  );
});

test("batch target uses the authored chart collection instead of the current selection", () => {
  const session = sessionWithNotes();
  session.selection.clear();
  const authored = { ...values, operation: "To", lower: "12", upper: "12", cycle: "1" };
  const result = executeProgram(
    session,
    programFromSteps([
      {
        op: "batchEdit",
        target: { kind: "member", receiver: { kind: "chart" }, name: "notes" },
        recipe: authored,
      },
    ]),
    compileEnvironmentForEditor(),
  );
  assert.equal(result.ok, true, result.ok ? "" : result.reason);
  assert.equal(result.plan.chart.judgeLineList[0].notes[0].positionX, 12);
  assert.equal(result.plan.chart.judgeLineList[0].notes[1].positionX, 12);
});

test("batch macro replay runs the same edit recipe against the current selection", () => {
  const session = sessionWithNotes();
  const expected = previewMultiEdit(captureSelection(session), "notes", values);
  const outcome = replayMacro(
    [
      {
        historyId: 1,
        label: "Batch edit",
        affectedCount: 2,
        at: 1,
        replayable: true,
        payload: { kind: "batch.edit", object: "notes", values },
      },
    ],
    session,
  );
  assert.equal(outcome.ok, true, outcome.reason ?? "");
  assert.equal(
    session.chart.judgeLineList[0].notes[0].positionX,
    expected.chart.judgeLineList[0].notes[0].positionX,
  );
  assert.equal(
    session.chart.judgeLineList[0].notes[1].positionX,
    expected.chart.judgeLineList[0].notes[1].positionX,
  );
});

test("batch clone uses the authored clone recipe and division", () => {
  const session = sessionWithNotes();
  session.selection.clear();
  session.eventSelection = new Set(["moveXEvents:0"]);
  const clone = defaultCloneParameters("0");
  clone.retainSource = true;
  const expected = previewEventClone(captureSelection(session), clone, 4, 123).result;
  const result = executeProgram(
    session,
    programFromSteps([
      {
        op: "cloneEvents",
        target: { kind: "member", receiver: { kind: "selection" }, name: "events" },
        recipe: { ...clone, division: 4 },
      },
    ]),
    compileEnvironmentForEditor(),
  );
  assert.equal(result.ok, true, result.ok ? "" : result.reason);
  const actualEvents = result.plan.chart.judgeLineList[0].eventLayers[0].moveXEvents;
  const expectedEvents = expected.chart.judgeLineList[0].eventLayers[0].moveXEvents;
  assert.equal(actualEvents.length, expectedEvents.length);
  assert.equal(actualEvents[0].start, expectedEvents[0].start);
  assert.equal(actualEvents[1].start, expectedEvents[1].start);
});

test("batch clone macro replay is executable and keeps the source when requested", () => {
  const session = sessionWithNotes();
  session.selection.clear();
  session.eventSelection = new Set(["moveXEvents:0"]);
  const clone = defaultCloneParameters("0");
  clone.retainSource = true;
  const outcome = replayMacro(
    [
      {
        historyId: 2,
        label: "Batch clone",
        affectedCount: 1,
        at: 2,
        replayable: true,
        payload: { kind: "batch.clone", values: clone, division: 4 },
      },
    ],
    session,
  );
  assert.equal(outcome.ok, true, outcome.reason ?? "");
  assert.equal(session.chart.judgeLineList[0].eventLayers[0].moveXEvents.length, 2);
});
