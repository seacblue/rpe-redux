/** Yellow procedures run only through goto, return at their end, and guard recursion at runtime. */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import {
  compileEnvironmentForEditor,
  compileEditorSteps,
} from "../../../core/scripts/editorProgram.ts";
import { executeProgram } from "../../../core/scripts/compiler/runtime.ts";
import { programFromSteps } from "../../../core/scripts/stepProgram.ts";

function notices(steps) {
  return (steps ?? []).flatMap((step) =>
    step.op === "notice"
      ? [step.message]
      : step.steps
        ? notices(step.steps)
        : step.then || step.else
          ? [...notices(step.then), ...notices(step.else)]
          : [],
  );
}

function run(steps) {
  const environment = compileEnvironmentForEditor();
  const program = { ...programFromSteps(steps), name: "procedure-test" };
  return executeProgram(new EditorSession(createChart()), program, environment);
}

test("goto runs nested procedures to their end and returns to the next caller step", () => {
  const steps = [
    { op: "notice", message: "main:start" },
    { op: "goto", target: "a" },
    { op: "notice", message: "main:end" },
    {
      op: "procedure",
      id: "a",
      name: "A",
      steps: [
        { op: "notice", message: "a:start" },
        { op: "goto", target: "b" },
        { op: "notice", message: "a:end" },
      ],
    },
    {
      op: "procedure",
      id: "b",
      name: "B",
      steps: [{ op: "notice", message: "b" }],
    },
  ];
  const outcome = run(steps);
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.plan.notices, ["main:start", "a:start", "b", "a:end", "main:end"]);
  assert.equal(notices(steps).length, 5);
});

test("goto only accepts an existing yellow procedure as its target", () => {
  const environment = compileEnvironmentForEditor();
  const missing = compileEditorSteps(
    [
      { op: "goto", target: "missing" },
      { op: "procedure", id: "a", name: "A", steps: [] },
    ],
    environment,
  );
  assert.equal(missing.canExecute, false);
  assert.ok(missing.diagnostics.some((item) => item.code === "goto.unknownTarget"));

  const mainOnly = compileEditorSteps(
    [
      { op: "goto", target: "main" },
      { op: "procedure", id: "a", name: "A", steps: [] },
    ],
    environment,
  );
  assert.equal(mainOnly.canExecute, false);
});

test("recursive goto is rejected at runtime instead of hanging", () => {
  const outcome = run([
    { op: "goto", target: "loop" },
    {
      op: "procedure",
      id: "loop",
      name: "Loop",
      steps: [{ op: "goto", target: "loop" }],
    },
  ]);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.code, "depthLimit");
});

test("procedure declarations are omitted from main statements and bound back for the editor", () => {
  const steps = [
    { op: "notice", message: "main" },
    { op: "procedure", id: "a", name: "A", steps: [{ op: "notice", message: "inside" }] },
  ];
  const program = programFromSteps(steps);
  assert.equal(program.statements.length, 1);
  assert.equal(program.procedures?.length, 1);
  assert.equal(program.procedures?.[0].id, "a");

  const compiled = compileEditorSteps(steps, compileEnvironmentForEditor());
  assert.equal(compiled.canExecute, true);
  const procedureStep = steps[1];
  assert.ok(compiled.statements.get(procedureStep.steps[0]));
});
