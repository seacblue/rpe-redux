/** Core script compiler module.
 * UI-boundary formatting and source location mapping for script compiler and
 * runtime diagnostics.
 *
 * Compiler modules emit stable codes and parameter maps without prose; thrown
 * runtime errors stay in English. This module translates diagnostic codes and
 * runtime failure codes at the UI boundary through `src/i18n/` and splits any
 * `NodePath` into exact `(statementPath, expressionPath)` coordinates for block
 * editor highlighting.
 */

import { tRaw } from "../../../i18n/index.ts";
import type { NodePath } from "./ast.ts";
import { pathKey } from "./compile.ts";
import type { Diagnostic, DiagnosticCode } from "./diagnostics.ts";

/** Exact statement and sub-expression coordinates extracted from a diagnostic `NodePath`. */
export interface DiagnosticLocation {
  /** Path to the owning statement (for example `[0, "then", 1]`). */
  readonly statementPath: NodePath;
  /** Stable string key of `statementPath` (`"0/then/1"`), matching editor step maps. */
  readonly stepId: string;
  /** Relative path to the offending slot/sub-expression inside the statement (for example `["value", "left"]`). */
  readonly expressionPath: NodePath;
  /** Stable string key of `expressionPath` (`"value/left"`). */
  readonly expressionKey: string;
}

/** Localized presentation of one compiler diagnostic. */
export interface FormattedScriptDiagnostic {
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly location: DiagnosticLocation;
  readonly diagnostic: Diagnostic;
}

const STATEMENT_BRANCH_ROLES: ReadonlySet<string> = new Set(["then", "otherwise", "body"]);

/**
 * Split a compiler `NodePath` into the owning statement's `statementPath` and
 * the relative `expressionPath` inside that statement.
 *
 * Example: `[0, "then", 2, "value", "left"]` ->
 *   `statementPath: [0, "then", 2]`, `expressionPath: ["value", "left"]`.
 */
export function splitDiagnosticNodePath(node: NodePath): DiagnosticLocation {
  let cursor = 0;
  if (typeof node[0] === "string" && node[0].startsWith("procedure:")) {
    cursor = 1;
  }
  if (typeof node[cursor] === "number") {
    cursor += 1;
    while (
      cursor + 1 < node.length &&
      typeof node[cursor] === "string" &&
      STATEMENT_BRANCH_ROLES.has(String(node[cursor])) &&
      typeof node[cursor + 1] === "number"
    ) {
      cursor += 2;
    }
  }
  const statementPath = Object.freeze(node.slice(0, cursor));
  const expressionPath = Object.freeze(node.slice(cursor));
  return Object.freeze({
    statementPath,
    stepId: pathKey(statementPath),
    expressionPath,
    expressionKey: pathKey(expressionPath),
  });
}

/** Localize a compiler type description string when it matches a known type token. */
export function localizeTypeDescription(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return trimmed;
  }
  const arrayMatch = trimmed.match(/^array<(.+)>$/u);
  if (arrayMatch) {
    const inner = localizeTypeDescription(arrayMatch[1]);
    const label = tRaw("scriptDiagnostics.type.array");
    return `${label === "scriptDiagnostics.type.array" ? "array" : label}<${inner}>`;
  }
  const directKey = `scriptDiagnostics.type.${trimmed}`;
  const translated = tRaw(directKey);
  return translated === directKey ? trimmed : translated;
}

/** Translate one compiler `Diagnostic` for the active UI language and attach its location. */
export function formatCompilerDiagnostic(
  item: Diagnostic,
  stepIdOverride?: string,
): FormattedScriptDiagnostic {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(item.params)) {
    params[key] =
      key === "expected" ||
      key === "actual" ||
      key === "receiver" ||
      key === "left" ||
      key === "right" ||
      key === "operand"
        ? localizeTypeDescription(value)
        : value;
  }
  const key = `scriptDiagnostics.code.${item.code}`;
  const translated = tRaw(key, params);
  const message =
    translated === key
      ? `${item.code}${Object.keys(params).length > 0 ? ` (${JSON.stringify(params)})` : ""}`
      : translated;
  const location = splitDiagnosticNodePath(item.node);
  return Object.freeze({
    code: item.code,
    message,
    location:
      stepIdOverride === undefined
        ? location
        : Object.freeze({ ...location, stepId: stepIdOverride }),
    diagnostic: item,
  });
}

/** Runtime error codes mapped in `scriptDiagnostics.runtime.*`. */
export type ScriptRuntimeErrorCode =
  | "timeout"
  | "cancelled"
  | "loopLimit"
  | "statementLimit"
  | "depthLimit"
  | "divisionByZero"
  | "moduloByZero"
  | "unknownParameter"
  | "unknownVariable"
  | "invalidHandle"
  | "readOnly"
  | "stalePlan"
  | "targetNotFound"
  | "invalidEventValue"
  | "unknownProcedure"
  | "unavailable"
  | "generic";

/** Classify a raw English runtime error reason into a stable runtime error code. */
export function classifyRuntimeError(
  reason: string,
  explicitCode?: string,
): ScriptRuntimeErrorCode {
  const known: ReadonlySet<string> = new Set([
    "timeout",
    "cancelled",
    "loopLimit",
    "statementLimit",
    "depthLimit",
    "divisionByZero",
    "moduloByZero",
    "unknownParameter",
    "unknownVariable",
    "invalidHandle",
    "readOnly",
    "stalePlan",
    "targetNotFound",
    "invalidEventValue",
    "unknownProcedure",
    "unavailable",
    "generic",
  ]);
  if (explicitCode && known.has(explicitCode)) {
    return explicitCode as ScriptRuntimeErrorCode;
  }
  if (/scriptTimeout|did not finish within/i.test(reason)) {
    return "timeout";
  }
  if (/cancelled|canceled/i.test(reason)) {
    return "cancelled";
  }
  if (/exceeds .* executed statements/i.test(reason)) {
    return "statementLimit";
  }
  if (/loop exceeds|Repeat count must be/i.test(reason)) {
    return "loopLimit";
  }
  if (/nesting exceeds/i.test(reason)) {
    return "depthLimit";
  }
  if (/Division by zero/i.test(reason)) {
    return "divisionByZero";
  }
  if (/Modulo by zero/i.test(reason)) {
    return "moduloByZero";
  }
  if (/Unknown script parameter/i.test(reason)) {
    return "unknownParameter";
  }
  if (/Unknown script variable|no frame owns/i.test(reason)) {
    return "unknownVariable";
  }
  if (/not a chart object id/i.test(reason)) {
    return "invalidHandle";
  }
  if (/read-only/i.test(reason)) {
    return "readOnly";
  }
  if (/plan is stale/i.test(reason)) {
    return "stalePlan";
  }
  if (/does not exist|was not found|Selection has no|did not resolve to/i.test(reason)) {
    return "targetNotFound";
  }
  if (/event values|Opacity event/i.test(reason)) {
    return "invalidEventValue";
  }
  if (/runtime is unavailable/i.test(reason)) {
    return "unavailable";
  }
  return "generic";
}

/** Translate one script runtime failure at the UI boundary while keeping thrown errors in English. */
export function formatRuntimeFailure(reason: string, explicitCode?: string): string {
  const code = classifyRuntimeError(reason, explicitCode);
  if (code === "generic" && reason.trim()) {
    return reason;
  }
  const key = `scriptDiagnostics.runtime.${code}`;
  const translated = tRaw(key, { detail: reason });
  return translated === key ? reason : translated;
}
