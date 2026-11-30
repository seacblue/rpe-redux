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
  const statementSteps: ExtensionScriptStep[] = [];
  collectSteps(steps, statementSteps);
  const statements = new Map<ExtensionScriptStep, StatementRecord>();
  for (const [index, step] of statementSteps.entries()) {
    const record = compiled.analysis[index];
    if (record) {
      statements.set(step, record);
    }
  }
  return Object.freeze({ ...compiled, statements });
}

/** Flatten steps in the same pre-order used by programFromSteps and compiler analysis. */
function collectSteps(steps: readonly ExtensionScriptStep[], output: ExtensionScriptStep[]): void {
  for (const step of steps) {
    output.push(step);
    if (step.op === "if") {
      collectSteps(step.then, output);
      if (step.else) {
        collectSteps(step.else, output);
      }
    } else if ("steps" in step && Array.isArray(step.steps)) {
      collectSteps(step.steps, output);
    }
  }
}
