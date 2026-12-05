/**
 * Run authored editor steps through the script compiler.
 *
 * A test authors the editor's step vocabulary, so it needs the same projection a
 * real script uses: steps become a program, the program is compiled against the
 * parameters the test passes, and the run reports the same plan shape a script
 * does. Nothing here validates or executes steps on its own, so a test exercises
 * the production path rather than a second implementation of it.
 */
import { programFromSteps } from "../../../core/extensions/stepProgram.ts";
import { executeProgram } from "../../../core/extensions/compiler/runtime.ts";
import { unknown } from "../../../core/extensions/compiler/types.ts";

/** The compile environment for a test that declares parameters dynamically. */
function environment(params) {
  const parameters = new Map();
  for (const name of Object.keys(params)) {
    parameters.set(name, unknown("the caller supplies this value"));
  }
  return { declarations: { properties: [], methods: [] }, parameters };
}

/** Compile and plan one step list against a session, without committing. */
export function planSteps(session, steps, params = {}) {
  let program;
  try {
    program = programFromSteps(steps, { name: "test.script", source: "" });
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  return executeProgram(session, program, environment(params), { params });
}
