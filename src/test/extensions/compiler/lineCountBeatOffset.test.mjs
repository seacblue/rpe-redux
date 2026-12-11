/**
 * Verifies that the declarative line-count beat offset keeps its exact runtime
 * meaning, including the historical guard for a chart with no lines.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart, createLine, createNote } from "../../../core/global/chart/chart.ts";
import { programFromSteps } from "../../../core/extensions/stepProgram.ts";
import { runProgram } from "../../../core/extensions/compiler/runtime.ts";

/** The built-in compiler environment has no Extension declarations. */
const environment = { declarations: { properties: [], methods: [] }, parameters: new Map() };

/** Build the declarative program that the official ToHold recipe uses. */
const offsetProgram = () =>
  programFromSteps([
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
            name: "endTime",
          },
          value: {
            kind: "beatOffset",
            value: {
              kind: "member",
              receiver: { kind: "identifier", name: "note" },
              name: "startTime",
            },
            numerator: 1,
            denominator: "lineCount",
          },
        },
      ],
    },
  ]);

test("a declarative line-count beat offset uses exact chart arithmetic", () => {
  const program = offsetProgram();
  const chart = createChart();
  chart.judgeLineList[0].notes = [createNote(2, [1, 0, 1], 0)];
  chart.judgeLineList.push(createLine());
  const session = new EditorSession(chart);
  session.selection = new Set([0]);
  const result = runProgram(
    session,
    { name: "line-count-offset", source: program.source, statements: program.statements },
    environment,
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
  assert.deepEqual(session.chart.judgeLineList[0].notes[0].endTime, [1, 1, 2]);
});

test("the line-count offset keeps a zero-line denominator safe", () => {
  const session = new EditorSession(createChart());
  session.chart.judgeLineList = [];
  const program = programFromSteps([
    {
      op: "define",
      name: "denominator",
      value: {
        kind: "method",
        method: "max",
        receiver: {
          kind: "method",
          method: "count",
          receiver: { kind: "member", receiver: { kind: "chart" }, name: "lines" },
        },
        args: [1],
      },
    },
  ]);
  const result = runProgram(
    session,
    { name: "line-count-guard", source: program.source, statements: program.statements },
    environment,
  );
  assert.equal(result.ok, true, !result.ok ? result.reason : "");
});
