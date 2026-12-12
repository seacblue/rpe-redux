/**
 * Semantic target portability across RPE export/reopen UUID stripping (SE-CRT-06)
 * and exact if/else diagnostic path alignment without then/otherwise inversion
 * (SE-CRT-07).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  createChart,
  createLine,
  normalizeChartObjectIds,
} from "../../../core/global/chart/chart.ts";
import { projectChartForExport } from "../../../core/global/chart/exportProjection.ts";
import { TempoMap } from "../../../core/global/chart/timing/tempo.ts";
import { compileEditorSteps } from "../../../core/extensions/editorProgram.ts";
import { programFromSteps } from "../../../core/extensions/stepProgram.ts";
import {
  compileProgram,
  entityId,
  entityTargetCandidates,
  runProgram,
} from "../../../core/extensions/compiler/index.ts";
import {
  chartActionDraft,
  chartActionStep,
} from "../../../frontend/screens/editor/inspector/scripts/scriptChartActions.ts";

/** Build a clean compile environment with optional typed parameters. */
function compileEnv(parameters = new Map()) {
  return {
    declarations: { properties: [], methods: [] },
    parameters,
  };
}

/** Compile and run a declarative step script against `session`, asserting success. */
function runSteps(session, steps, parameters = new Map()) {
  const program = programFromSteps(steps);
  const env = compileEnv(parameters);
  const compiled = compileProgram(program, env);
  assert.equal(
    compiled.canExecute,
    true,
    `Expected clean compile, got diagnostics: ${JSON.stringify(compiled.diagnostics)}`,
  );
  const result = runProgram(session, program, env, { params: {} });
  assert.equal(
    result.ok,
    true,
    `Expected clean run, got failure: ${result.ok ? "" : result.reason}`,
  );
  return result;
}

test("SE-CRT-06: semantic targets survive RPE export UUID stripping and reopen; scriptChartActions avoids [object Object]", () => {
  const chart = createChart();
  chart.judgeLineList[0].Name = "Main";
  chart.judgeLineList.push(createLine("Carrier"), createLine("Deco"));
  normalizeChartObjectIds(chart);
  const sessionA = new EditorSession(chart);

  const portableSteps = [
    {
      op: "create",
      object: "notes",
      binding: "carrierNote",
      fields: [
        {
          field: "lineId",
          value: {
            kind: "target",
            entity: "line",
            target: { mode: "lineByName", name: "Carrier" },
          },
        },
        { field: "type", value: 1 },
        { field: "startTime", value: [3, 0, 1] },
        { field: "endTime", value: [3, 0, 1] },
        { field: "positionX", value: 180 },
      ],
    },
    {
      op: "create",
      object: "notes",
      binding: "decoNote",
      fields: [
        {
          field: "lineId",
          value: { kind: "target", entity: "line", target: { mode: "lineByIndex", index: 2 } },
        },
        { field: "type", value: 1 },
        { field: "startTime", value: [4, 0, 1] },
        { field: "endTime", value: [4, 0, 1] },
        { field: "positionX", value: -180 },
      ],
    },
  ];

  // Export strips every internal `.id` (RPE/PEZ compatibility), then reopen assigns brand-new UUIDs.
  const exported = projectChartForExport(chart);
  assert.equal(exported.judgeLineList[0].id, undefined);
  const reopened = structuredClone(exported);
  normalizeChartObjectIds(reopened);
  assert.notEqual(reopened.judgeLineList[1].id, chart.judgeLineList[1].id);

  const sessionB = new EditorSession(reopened);
  runSteps(sessionA, portableSteps);
  runSteps(sessionB, portableSteps);

  assert.equal(sessionA.chart.judgeLineList[1].notes.length, 1);
  assert.equal(sessionB.chart.judgeLineList[1].notes.length, 1);
  assert.equal(sessionB.chart.judgeLineList[1].notes[0].positionX, 180);
  assert.equal(sessionB.chart.judgeLineList[2].notes[0].positionX, -180);

  // Verify scriptChartActions round-trip produces clean semantic line target and never "[object Object]".
  const tempo = new TempoMap(reopened.BPMList);
  const step = chartActionStep(
    {
      kind: "move",
      relative: false,
      lineId: reopened.judgeLineList[1].id,
      lineTarget: { mode: "lineByName", name: "Carrier" },
      start: 0,
      duration: 1,
      easing: 1,
      x: 100,
      y: -50,
      end: 0,
    },
    tempo,
  );
  const draft = chartActionDraft(step, tempo);
  assert.ok(draft);
  assert.notEqual(draft.lineId, "[object Object]");
  assert.deepEqual(draft.lineTarget, { mode: "lineByName", name: "Carrier" });

  // Verify entityTargetCandidates emits semantic candidates for PR-6 dropdowns.
  const program = programFromSteps(portableSteps);
  const compiled = compileProgram(program, compileEnv(new Map([["targetLine", entityId("line")]])));
  const candidates = entityTargetCandidates(compiled.analysis[0], "line", {
    includeSelection: true,
    lines: [
      { index: 0, name: "Main" },
      { index: 1, name: "Carrier" },
    ],
  });
  assert.ok(
    candidates.some((entry) => entry.ref.mode === "param" && entry.ref.name === "targetLine"),
  );
  assert.ok(candidates.some((entry) => entry.ref.mode === "selection"));
  assert.ok(
    candidates.some((entry) => entry.ref.mode === "lineByName" && entry.ref.name === "Carrier"),
  );
  assert.ok(candidates.some((entry) => entry.ref.mode === "lineByIndex" && entry.ref.index === 0));
});

test("SE-CRT-07: if/else diagnostics and editor step maps align precisely without then/otherwise inversion", () => {
  const steps = [
    {
      op: "if",
      when: 1, // intentionally non-boolean
      then: [
        { op: "define", name: "inThen", value: 1 },
        { op: "notice", message: "then-branch" },
      ],
      else: [
        { op: "define", name: "inElse", value: 2 },
        { op: "notice", message: "else-branch" },
      ],
    },
    { op: "notice", message: "after-if" },
  ];

  const analysis = compileEditorSteps(steps);
  assert.equal(analysis.canExecute, false);
  assert.ok(analysis.stepsByPath.has("0"));
  assert.ok(analysis.stepsByPath.has("0/then/0"));
  assert.ok(analysis.stepsByPath.has("0/then/1"));
  assert.ok(analysis.stepsByPath.has("0/otherwise/0"));
  assert.ok(analysis.stepsByPath.has("0/otherwise/1"));
  assert.ok(analysis.stepsByPath.has("1"));

  const [firstFormatted] = analysis.formattedDiagnostics;
  assert.ok(firstFormatted);
  assert.equal(firstFormatted.location.stepId, "0");
  assert.equal(firstFormatted.location.expressionKey, "condition");

  // Confirm valid condition keeps `then` statements before `otherwise` statements in compiled order.
  const validAnalysis = compileEditorSteps([
    {
      op: "if",
      when: { kind: "binary", operator: "greater", left: 2, right: 1 },
      then: [{ op: "notice", message: "first" }],
      else: [{ op: "notice", message: "second" }],
    },
  ]);
  assert.equal(validAnalysis.canExecute, true);
  const paths = validAnalysis.analysis.map((record) => record.path.join("/"));
  assert.ok(paths.indexOf("0/then/0") < paths.indexOf("0/otherwise/0"));
});
