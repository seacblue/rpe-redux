/** Built-in runtime type predicates stay typed by the compiler and honest at execution. */
import assert from "node:assert/strict";
import test from "node:test";
import { EditorSession } from "../../../core/edit/session/session.ts";
import { createChart } from "../../../core/global/chart/chart.ts";
import { programFromSteps } from "../../../core/scripts/stepProgram.ts";
import { compileProgram } from "../../../core/scripts/compiler/compile.ts";
import { runProgram } from "../../../core/scripts/compiler/runtime.ts";

const env = { declarations: { properties: [], methods: [] }, parameters: new Map() };

/** Compile and run a predicate against one value, returning the notice text. */
function predicate(value) {
  const program = programFromSteps([
    {
      op: "define",
      name: "result",
      value: { kind: "method", method: "isNumber", receiver: value, args: [] },
    },
    { op: "notice", message: "result={result}" },
  ]);
  const compiled = compileProgram(program, env);
  assert.equal(compiled.canExecute, true, JSON.stringify(compiled.diagnostics));
  const result = runProgram(new EditorSession(createChart()), program, env, { params: {} });
  assert.equal(result.ok, true, result.ok ? "" : result.reason);
  return result.plan.notices[0];
}

test("isNumber is a typed predicate for any receiver type", () => {
  assert.equal(predicate(42), "result=true");
  assert.equal(predicate(0), "result=true");
  assert.equal(predicate("42"), "result=false");
  assert.equal(predicate({ kind: "numberList", items: [1, 2, 3] }), "result=false");
});
