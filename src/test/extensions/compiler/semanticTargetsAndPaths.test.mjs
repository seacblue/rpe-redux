/** Semantic target portability across RPE export/reopen UUID stripping (SE-CRT-06). */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import {
  createChart,
  createLine,
  normalizeChartObjectIds,
} from "../../../core/global/chart/chart.ts";
import { projectChartForExport } from "../../../core/global/chart/exportProjection.ts";
import { programFromSteps } from "../../../core/extensions/stepProgram.ts";
import {
  compileProgram,
  entityId,
  entityTargetCandidates,
  runProgram,
} from "../../../core/extensions/compiler/index.ts";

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

test("SE-CRT-06: semantic targets survive RPE export UUID stripping and reopen", () => {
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
