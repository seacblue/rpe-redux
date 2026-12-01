/** Compiles block-editor steps once so editor validation and execution share semantics. */

import type { CompileEnvironment, CompileResult } from "./compiler/compile.ts";
import { compileProgram } from "./compiler/compile.ts";
import { EMPTY_DECLARATIONS } from "./compiler/registry.ts";
import type { StatementRecord } from "./compiler/ir.ts";
import { programFromSteps } from "./stepProgram.ts";
import type { ExtensionScriptStep } from "./steps.ts";

/** The compiler result projected back onto the block-editor step identities. */
export interface EditorCompileResult extends CompileResult {
  /** The statement analysis record corresponding to each step object. */
  readonly statements: ReadonlyMap<ExtensionScriptStep, StatementRecord>;
}

/** Default environment for built-in editor scripts with no Extension declarations. */
export const EDITOR_COMPILE_ENVIRONMENT: CompileEnvironment = Object.freeze({
  declarations: EMPTY_DECLARATIONS,
  parameters: new Map(),
});

/** Compile the current step list and preserve a stable lookup for editor nodes. */
export function compileEditorSteps(
  steps: readonly ExtensionScriptStep[],
  environment: CompileEnvironment = EDITOR_COMPILE_ENVIRONMENT,
): EditorCompileResult {
  const source = programFromSteps(steps);
  const compiled = compileProgram({ ...source, name: "editor-draft" }, environment);
  const statements = new Map<ExtensionScriptStep, StatementRecord>();
  collectStatements(steps, compiled.analysis, statements);
  return Object.freeze({ ...compiled, statements });
}

/** Map authored steps to compiler records without losing nested block identities. */
function collectStatements(
  steps: readonly ExtensionScriptStep[],
  records: readonly StatementRecord[],
  output: Map<ExtensionScriptStep, StatementRecord>,
  cursor: { value: number } = { value: 0 },
): void {
  for (const step of steps) {
    const record = records[cursor.value];
    cursor.value += 1;
    if (record) {
      output.set(step, record);
    }
    if (step.op === "if") {
      collectStatements(step.then, records, output, cursor);
      if (step.else) {
        collectStatements(step.else, records, output, cursor);
      }
    } else if ("steps" in step && Array.isArray(step.steps)) {
      collectStatements(step.steps, records, output, cursor);
    }
  }
}
