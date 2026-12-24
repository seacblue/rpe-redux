/** Core block-editor compiler that binds each step by exact AST path. */

import type { NodePath } from "./compiler/ast.ts";
import { declarationsFromExpressionRegistry } from "./compiler/chartAccess.ts";
import type { CompileEnvironment, CompileResult } from "./compiler/compile.ts";
import { compileProgram, pathKey } from "./compiler/compile.ts";
import {
  formatCompilerDiagnostic,
  type FormattedScriptDiagnostic,
} from "./compiler/diagnosticMessages.ts";
import { EMPTY_DECLARATIONS } from "./compiler/registry.ts";
import type { StatementRecord } from "./compiler/ir.ts";
import {
  arrayOf,
  BEAT,
  BOOLEAN,
  COLOR,
  entityId,
  NUMBER,
  STRING,
  type Type,
} from "./compiler/types.ts";
import type { ExtensionParameter, ExtensionParameterSchema } from "./parameters.ts";
import { programFromSteps } from "./stepProgram.ts";
import type { ExtensionScriptStep } from "./steps.ts";

/** The compiler result projected back onto the block-editor step identities. */
export interface EditorCompileResult extends CompileResult {
  /** The statement analysis record corresponding to each step object, matched by exact NodePath. */
  readonly statements: ReadonlyMap<ExtensionScriptStep, StatementRecord>;
  /** Exact AST `NodePath` for each authored step object. */
  readonly stepPaths: ReadonlyMap<ExtensionScriptStep, NodePath>;
  /** Reverse lookup from `pathKey(statementPath)` to the authored step object. */
  readonly stepsByPath: ReadonlyMap<string, ExtensionScriptStep>;
  /** Localized diagnostics carrying `stepId` + `expressionPath` coordinates. */
  readonly formattedDiagnostics: readonly FormattedScriptDiagnostic[];
}

/** Default environment for built-in editor scripts with no Extension declarations. */
export const EDITOR_COMPILE_ENVIRONMENT: CompileEnvironment = Object.freeze({
  declarations: EMPTY_DECLARATIONS,
  parameters: new Map(),
});

/** Map one declared script parameter into its compiler type. */
function compilerTypeForParameter(parameter: ExtensionParameter): Type {
  switch (parameter.kind) {
    case "number":
      return NUMBER;
    case "beat":
      return BEAT;
    case "boolean":
      return BOOLEAN;
    case "color":
      return COLOR;
    case "text":
    case "select":
      return STRING;
    case "judgeLine": {
      const multiple =
        parameter.multiple === true ||
        (typeof parameter.count === "number" &&
          Number.isInteger(parameter.count) &&
          parameter.count > 1);
      return multiple ? arrayOf(entityId("line")) : entityId("line");
    }
    default:
      return { kind: "unknown", reason: "the caller supplies this value" };
  }
}

/** Build a live compile environment containing registered expression declarations and script parameters. */
export function compileEnvironmentForEditor(schema?: ExtensionParameterSchema): CompileEnvironment {
  const parameters = new Map<string, Type>();
  for (const [name, parameter] of Object.entries(schema?.parameters ?? {})) {
    parameters.set(name, compilerTypeForParameter(parameter as ExtensionParameter));
  }
  return {
    declarations: declarationsFromExpressionRegistry(),
    parameters,
  };
}

/** Compile the current step list and preserve exact path-keyed lookup for editor nodes. */
export function compileEditorSteps(
  steps: readonly ExtensionScriptStep[],
  environment?: CompileEnvironment,
): EditorCompileResult {
  const effectiveEnvironment: CompileEnvironment = environment ?? {
    declarations: declarationsFromExpressionRegistry(),
    parameters: new Map(),
  };
  const source = programFromSteps(steps);
  const compiled = compileProgram({ ...source, name: "editor-draft" }, effectiveEnvironment);
  const byPath = new Map<string, StatementRecord>(
    compiled.analysis.map((record) => [pathKey(record.path), record]),
  );
  const statements = new Map<ExtensionScriptStep, StatementRecord>();
  const stepPaths = new Map<ExtensionScriptStep, NodePath>();
  const stepsByPath = new Map<string, ExtensionScriptStep>();
  bindStatementsByPath(steps, [], byPath, statements, stepPaths, stepsByPath);
  const formattedDiagnostics = Object.freeze(
    compiled.diagnostics.map((item) => formatCompilerDiagnostic(item)),
  );
  return Object.freeze({
    ...compiled,
    statements,
    stepPaths,
    stepsByPath,
    formattedDiagnostics,
  });
}

/** Map authored steps to compiler records by exact `NodePath`, never by flat array index. */
function bindStatementsByPath(
  steps: readonly ExtensionScriptStep[],
  basePath: NodePath,
  byPath: ReadonlyMap<string, StatementRecord>,
  statements: Map<ExtensionScriptStep, StatementRecord>,
  stepPaths: Map<ExtensionScriptStep, NodePath>,
  stepsByPath: Map<string, ExtensionScriptStep>,
): void {
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (step.op === "procedure") {
      bindStatementsByPath(
        step.steps,
        Object.freeze([`procedure:${step.id}`]),
        byPath,
        statements,
        stepPaths,
        stepsByPath,
      );
      continue;
    }
    const path: NodePath = Object.freeze([...basePath, index]);
    const key = pathKey(path);
    stepPaths.set(step, path);
    stepsByPath.set(key, step);
    const record = byPath.get(key);
    if (record) {
      statements.set(step, record);
    }
    if (step.op === "if") {
      bindStatementsByPath(
        step.then,
        Object.freeze([...path, "then"]),
        byPath,
        statements,
        stepPaths,
        stepsByPath,
      );
      if (step.else) {
        bindStatementsByPath(
          step.else,
          Object.freeze([...path, "otherwise"]),
          byPath,
          statements,
          stepPaths,
          stepsByPath,
        );
      }
    } else if ("steps" in step && Array.isArray(step.steps)) {
      bindStatementsByPath(
        step.steps,
        Object.freeze([...path, "body"]),
        byPath,
        statements,
        stepPaths,
        stepsByPath,
      );
    }
  }
}
