/** Core script compiler module.
 * Structured diagnostics for the script compiler.
 *
 * A diagnostic is a stable code, a source range, and message parameters. Codes
 * are the contract: the editor switches on them to place an inline error, and
 * message text is built from the parameters only at the UI boundary. That means
 * no part of this module produces user-visible prose.
 */

import type { NodePath, SourceRange } from "./ast.ts";

/** A stable diagnostic code. Adding a code is a contract change; renaming one is a break. */
export type DiagnosticCode =
  | "syntax.unknownNode"
  | "name.unknown"
  | "name.duplicate"
  | "scope.unavailable"
  | "type.expectedArray"
  | "type.expectedBoolean"
  | "type.expectedNumber"
  | "type.mismatch"
  | "type.expectedObject"
  | "property.unknown"
  | "member.invalidReceiver"
  | "method.unknown"
  | "method.argumentCount"
  | "method.argumentType"
  | "target.notWritable"
  | "target.readOnly"
  | "index.notIndexable"
  | "index.invalidArgument"
  | "binary.invalidOperands"
  | "unary.invalidOperand"
  | "conditional.invalidCondition"
  | "schema.unknownField"
  | "schema.duplicateField"
  | "schema.missingField"
  | "loop.bindingShadowed"
  | "goto.unknownTarget";

/** Message parameters keyed by name; every code documents the keys it reads. */
export type DiagnosticParams = Readonly<Record<string, string>>;

/** One diagnostic. */
export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly range: SourceRange;
  /** The node the diagnostic belongs to, so the editor can highlight it directly. */
  readonly node: NodePath;
  readonly params: DiagnosticParams;
}

/** Every diagnostic code, for exhaustiveness checks and tests. */
export const DIAGNOSTIC_CODES: readonly DiagnosticCode[] = Object.freeze([
  "syntax.unknownNode",
  "name.unknown",
  "name.duplicate",
  "scope.unavailable",
  "type.expectedArray",
  "type.expectedBoolean",
  "type.expectedNumber",
  "type.mismatch",
  "type.expectedObject",
  "property.unknown",
  "member.invalidReceiver",
  "method.unknown",
  "method.argumentCount",
  "method.argumentType",
  "target.notWritable",
  "target.readOnly",
  "index.notIndexable",
  "index.invalidArgument",
  "binary.invalidOperands",
  "unary.invalidOperand",
  "conditional.invalidCondition",
  "schema.unknownField",
  "schema.duplicateField",
  "schema.missingField",
  "loop.bindingShadowed",
  "goto.unknownTarget",
]);

/** Build one diagnostic. */
export function diagnostic(
  code: DiagnosticCode,
  range: SourceRange,
  node: NodePath,
  params: DiagnosticParams = {},
): Diagnostic {
  return Object.freeze({
    code,
    range,
    node: Object.freeze([...node]),
    params: Object.freeze({ ...params }),
  });
}

/** Compare diagnostics by source position, code, then node path so output is stable. */
export function compareDiagnostics(left: Diagnostic, right: Diagnostic): number {
  if (left.range.start !== right.range.start) {
    return left.range.start - right.range.start;
  }
  if (left.range.end !== right.range.end) {
    return left.range.end - right.range.end;
  }
  if (left.code !== right.code) {
    return left.code < right.code ? -1 : 1;
  }
  const leftNode = left.node.join("/");
  const rightNode = right.node.join("/");
  return leftNode < rightNode ? -1 : leftNode > rightNode ? 1 : 0;
}

/** Sort diagnostics into a stable order and drop exact duplicates. */
export function normalizeDiagnostics(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const sorted = [...diagnostics].sort(compareDiagnostics);
  const unique: Diagnostic[] = [];
  for (const item of sorted) {
    const previous = unique.at(-1);
    if (
      previous &&
      previous.code === item.code &&
      previous.range.start === item.range.start &&
      previous.range.end === item.range.end &&
      previous.node.join("/") === item.node.join("/")
    ) {
      continue;
    }
    unique.push(item);
  }
  return unique;
}
