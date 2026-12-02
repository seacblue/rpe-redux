/** Owns the draft-only expression editor model so UI components can update AST paths purely. */

import type {
  StepAssignmentValue,
  StepBinaryOperator,
  StepUnaryOperator,
} from "../../../../../core/extensions/steps.ts";
import { expressionToSource } from "../../../../../core/extensions/scriptBlocks.ts";

/** A path segment inside an expression draft. */
export type ExpressionPathPart =
  | "value"
  | "target"
  | "binding"
  | "source"
  | "where"
  | "predicate"
  | "operand"
  | "left"
  | "right"
  | "from"
  | "to"
  | "step"
  | "condition"
  | "whenTrue"
  | "whenFalse"
  | "aggregateField"
  | "receiver"
  | "memberName"
  | "index"
  | "methodField"
  | "argument0"
  | "argument1"
  | "beatValue"
  | "numerator"
  | "denominator"
  | "id"
  | `fields:${number}`;

/** The path segment addressing one field of a create or update record. */
export function fieldPathPart(index: number): ExpressionPathPart {
  return `fields:${index}` as ExpressionPathPart;
}

/** The record-field index one path segment addresses, or undefined for any other segment. */
export function fieldPathIndex(part: ExpressionPathPart): number | undefined {
  return typeof part === "string" && part.startsWith("fields:")
    ? Number(part.slice("fields:".length))
    : undefined;
}

/** Identifies one expression node relative to its owning expression editor. */
export type ExpressionPath = readonly ExpressionPathPart[];

/** Select the restricted insertion vocabulary used by assignable expression slots. */
export function expressionEditorModeForPath(path: ExpressionPath | null): "value" | "target" {
  return path?.length === 1 && path[0] === "target" ? "target" : "value";
}

/** Return the AST parent path for the current selectable node, if one exists. */
export function parentExpressionPath(
  _value: ExpressionDraftValue,
  path: ExpressionPath,
): ExpressionPath | null {
  return path.length > 0 ? path.slice(0, -1) : null;
}

/** Return whether the current selectable node has an AST parent. */
export function hasParentExpression(value: ExpressionDraftValue, path: ExpressionPath): boolean {
  return parentExpressionPath(value, path) !== null;
}

export function firstEditableExpressionPath(value: ExpressionDraftValue): ExpressionPath {
  return childExpressionPath(value);
}

/** Return the first AST child path used by the explicit child-navigation button. */
export function childExpressionPath(value: ExpressionDraftValue): ExpressionPath {
  if (!isRecord(value) || isEmptyExpression(value)) {
    return [];
  }
  switch (value.kind) {
    case "unary":
      return ["operand"];
    case "binary":
      return ["left"];
    case "conditional":
      return ["condition"];
    case "member":
    case "index":
    case "method":
      return ["receiver"];
    case "beatOffset":
      return ["beatValue"];
    default:
      return [];
  }
}

/** Resolve the first AST child from a selected path, including selectable member-name slots. */
export function childExpressionPathAt(
  value: ExpressionDraftValue,
  path: ExpressionPath,
): ExpressionPath {
  const ownerPath = path.at(-1) === "memberName" ? path.slice(0, -1) : path;
  const owner = expressionValueAtPath(value, ownerPath);
  const child = childExpressionPath(owner ?? EMPTY_EXPRESSION);
  return child.length > 0 ? [...ownerPath, ...child] : [];
}

/** Return the path opened by direct selection, stopping at the first selectable leaf. */
export function firstSelectableExpressionPath(value: ExpressionDraftValue): ExpressionPath {
  if (!isRecord(value) || isEmptyExpression(value)) {
    return [];
  }
  switch (value.kind) {
    case "unary":
      return ["operand", ...firstSelectableExpressionPath(asExpressionDraftValue(value.value))];
    case "binary":
      return ["left", ...firstSelectableExpressionPath(asExpressionDraftValue(value.left))];
    case "conditional":
      return [
        "condition",
        ...firstSelectableExpressionPath(asExpressionDraftValue(value.condition)),
      ];
    case "index":
      return ["index", ...firstSelectableExpressionPath(asExpressionDraftValue(value.index))];
    case "method": {
      const args = Array.isArray(value.args) ? value.args : [];
      if (args.length > 0) {
        return ["argument0", ...firstSelectableExpressionPath(asExpressionDraftValue(args[0]))];
      }
      return [];
    }
    case "beatOffset":
      return ["beatValue", ...firstSelectableExpressionPath(asExpressionDraftValue(value.value))];
    case "member":
      return ["receiver", ...firstSelectableExpressionPath(asExpressionDraftValue(value.receiver))];
    default:
      return [];
  }
}

/** Operations exposed by the expression insertion menu. */
export type ExpressionOperation =
  | "literal-number"
  | "literal-beat"
  | "literal-boolean"
  | "literal-string"
  | "parameter"
  | `variable:${string}`
  | `binding:${string}:${string}`
  | "constant:selection"
  | "constant:chart"
  | "property"
  | `extension-property:${string}:${string}`
  | `unary:${StepUnaryOperator}`
  | `binary:${StepBinaryOperator}`
  | "method"
  | `extension-method:${string}:${string}`
  | `inline:${string}:${string}`
  | "index"
  | "variable";

/** Draft-only marker used for an expression slot that still needs a value. */
export type EmptyExpression = { readonly kind: "empty" };

/** A value that may temporarily contain an empty slot while the editor is open. */
export type ExpressionDraftValue = StepAssignmentValue | EmptyExpression;

/** Stable empty value shared by draft updates. */
export const EMPTY_EXPRESSION: EmptyExpression = Object.freeze({ kind: "empty" });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Return the semantic kind used by the expression tree and inspector. */
export function expressionValueKind(value: ExpressionDraftValue): string {
  if (isEmptyExpression(value)) {
    return "empty";
  }
  if (Array.isArray(value)) {
    return isBeatValue(value) ? "literal-beat" : "array";
  }
  if (typeof value === "number") {
    return "literal-number";
  }
  if (typeof value === "string") {
    return "literal-string";
  }
  if (typeof value === "boolean") {
    return "literal-boolean";
  }
  if (isRecord(value)) {
    const record = value as Record<string, unknown>;
    if (typeof record.parameter === "string" || typeof record.expression === "string") {
      return "parameter";
    }
    return typeof record.kind === "string" ? record.kind : "unknown";
  }
  return "unknown";
}

/** Labels used to turn an expression AST into text that reads like the editor UI. */
export type ExpressionTextLabels = {
  readonly variable: "line" | "note" | "event";
  readonly memberJoin: string;
  readonly propertySuffix: string;
  readonly methodCount: string;
  readonly methodAggregate: string;
};

/** Format an expression for people, keeping member access out of the code-only syntax. */
export function formatExpressionText(
  value: ExpressionDraftValue,
  labels: ExpressionTextLabels,
): string {
  const kind = expressionValueKind(value);
  if (isEmptyExpression(value)) {
    return "";
  }
  if (kind === "literal-number" || kind === "literal-boolean") {
    return String(value);
  }
  if (kind === "literal-string") {
    return JSON.stringify(value);
  }
  if (kind === "numberList" && isRecord(value) && Array.isArray(value.items)) {
    return `[${value.items.join(", ")}]`;
  }
  if (kind === "literal-beat" && Array.isArray(value)) {
    return `[${value.join(", ")}]`;
  }
  if (kind === "parameter" && isRecord(value)) {
    return `params.${String(value.parameter ?? value.expression ?? "")}`;
  }
  if ((kind === "variable" || kind === "binding" || kind === "inlineVariable") && isRecord(value)) {
    return String(value.name ?? "");
  }
  if (kind === "chart" || kind === "selection" || kind === "metadata") {
    return kind;
  }
  if (kind === "member" && isRecord(value)) {
    return `${formatExpressionText(asExpressionDraftValue(value.receiver), labels)}${labels.memberJoin}${String(value.name ?? "")}${labels.propertySuffix}`;
  }
  if (kind === "index" && isRecord(value)) {
    return `${formatExpressionText(asExpressionDraftValue(value.receiver), labels)}[${formatExpressionText(asExpressionDraftValue(value.index), labels)}]`;
  }
  if (kind === "unary" && isRecord(value)) {
    const operator = String(value.operator) === "not" ? "!" : "−";
    return `${operator}(${formatExpressionText(asExpressionDraftValue(value.value), labels)})`;
  }
  if (kind === "binary" && isRecord(value)) {
    const symbols: Readonly<Record<string, string>> = {
      add: "+",
      subtract: "−",
      multiply: "×",
      divide: "÷",
      modulo: "%",
      equal: "===",
      notEqual: "!==",
      less: "<",
      lessOrEqual: "≤",
      greater: ">",
      greaterOrEqual: "≥",
      and: "&&",
      or: "||",
    };
    return `(${formatExpressionText(asExpressionDraftValue(value.left), labels)} ${symbols[String(value.operator)] ?? "?"} ${formatExpressionText(asExpressionDraftValue(value.right), labels)})`;
  }
  if (kind === "conditional" && isRecord(value)) {
    return `(${formatExpressionText(asExpressionDraftValue(value.condition), labels)} ? ${formatExpressionText(asExpressionDraftValue(value.whenTrue), labels)} : ${formatExpressionText(asExpressionDraftValue(value.whenFalse), labels)})`;
  }
  if (kind === "method" && isRecord(value)) {
    const method =
      value.method === "count"
        ? labels.methodCount
        : String(value.method ?? labels.methodAggregate);
    const args = Array.isArray(value.args)
      ? value.args
          .map((item) => formatExpressionText(asExpressionDraftValue(item), labels))
          .join(", ")
      : "";
    return `${method}(${formatExpressionText(asExpressionDraftValue(value.receiver), labels)}${args ? `, ${args}` : ""})`;
  }
  if (kind === "array" && Array.isArray(value)) {
    return `[${value.map((item) => formatExpressionText(asExpressionDraftValue(item), labels)).join(", ")}]`;
  }
  return expressionToSource(value as StepAssignmentValue, labels.variable);
}

/** Return whether a value is a leaf that can be selected without entering a composite expression. */
export function isDirectlySelectableExpression(value: ExpressionDraftValue): boolean {
  return !["unary", "member", "index", "binary", "conditional", "method", "beatOffset"].includes(
    expressionValueKind(value),
  );
}

/** Return whether an array is a chart beat tuple rather than a generic value array. */
export function isBeatValue(value: unknown): value is readonly [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((part) => typeof part === "number" && Number.isFinite(part))
  );
}

/** Return whether a value is the editor's temporary empty slot marker. */
export function isEmptyExpression(value: unknown): value is EmptyExpression {
  return isRecord(value) && value.kind === "empty";
}

/** Return whether an expression tree contains an unfilled draft slot. */
export function hasEmptyExpression(value: unknown): boolean {
  if (isEmptyExpression(value)) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((entry) => hasEmptyExpression(entry));
  }
  if (!isRecord(value)) {
    return false;
  }
  return Object.values(value).some((entry) => hasEmptyExpression(entry));
}

/** Read the expression node addressed by a relative path. */
export function expressionValueAtPath(
  value: ExpressionDraftValue,
  path: ExpressionPath,
): ExpressionDraftValue | undefined {
  const [part, ...rest] = path;
  if (!part) {
    return value;
  }
  if (!isRecord(value) || isEmptyExpression(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const child =
    part === "operand" || part === "beatValue"
      ? record.value
      : part === "left"
        ? record.left
        : part === "right"
          ? record.right
          : part === "condition"
            ? record.condition
            : part === "whenTrue"
              ? record.whenTrue
              : part === "whenFalse"
                ? record.whenFalse
                : part === "receiver"
                  ? record.receiver
                  : part === "memberName"
                    ? value
                    : part === "argument0"
                      ? Array.isArray(record.args)
                        ? record.args[0]
                        : undefined
                      : part === "argument1"
                        ? Array.isArray(record.args)
                          ? record.args[1]
                          : undefined
                        : part === "index"
                          ? record.index
                          : part === "numerator"
                            ? record.numerator
                            : part === "denominator"
                              ? record.denominator
                              : undefined;
  return isExpressionDraftValue(child) ? expressionValueAtPath(child, rest) : undefined;
}

/** Update one expression node without mutating any parent object. */
export function updateExpressionValueAtPath(
  value: ExpressionDraftValue,
  path: ExpressionPath,
  update: (value: ExpressionDraftValue) => ExpressionDraftValue,
): ExpressionDraftValue {
  const [part, ...rest] = path;
  if (!part) {
    return update(value);
  }
  if (!isRecord(value) || isEmptyExpression(value)) {
    return value;
  }
  const record = value as Record<string, unknown>;
  if ((part === "operand" || part === "beatValue") && "value" in record) {
    return {
      ...record,
      value: updateExpressionValueAtPath(asExpressionDraftValue(record.value), rest, update),
    } as ExpressionDraftValue;
  }
  if (part === "left" && "left" in record) {
    return {
      ...record,
      left: updateExpressionValueAtPath(asExpressionDraftValue(record.left), rest, update),
    } as ExpressionDraftValue;
  }
  if (part === "right" && "right" in record) {
    return {
      ...record,
      right: updateExpressionValueAtPath(asExpressionDraftValue(record.right), rest, update),
    } as ExpressionDraftValue;
  }
  if (part === "condition" && "condition" in record) {
    return {
      ...record,
      condition: updateExpressionValueAtPath(
        asExpressionDraftValue(record.condition),
        rest,
        update,
      ),
    } as ExpressionDraftValue;
  }
  if (part === "whenTrue" && "whenTrue" in record) {
    return {
      ...record,
      whenTrue: updateExpressionValueAtPath(asExpressionDraftValue(record.whenTrue), rest, update),
    } as ExpressionDraftValue;
  }
  if (part === "whenFalse" && "whenFalse" in record) {
    return {
      ...record,
      whenFalse: updateExpressionValueAtPath(
        asExpressionDraftValue(record.whenFalse),
        rest,
        update,
      ),
    } as ExpressionDraftValue;
  }
  if (part === "memberName" && record.kind === "member") {
    return rest.length === 0 ? update(value) : value;
  }
  if (part === "receiver" && "receiver" in record) {
    return {
      ...record,
      receiver: updateExpressionValueAtPath(asExpressionDraftValue(record.receiver), rest, update),
    } as ExpressionDraftValue;
  }
  if ((part === "argument0" || part === "argument1") && Array.isArray(record.args)) {
    const index = part === "argument0" ? 0 : 1;
    const args = [...record.args];
    args[index] = updateExpressionValueAtPath(asExpressionDraftValue(args[index]), rest, update);
    return { ...record, args } as ExpressionDraftValue;
  }
  if (part === "index" && "index" in record) {
    return {
      ...record,
      index: updateExpressionValueAtPath(asExpressionDraftValue(record.index), rest, update),
    } as ExpressionDraftValue;
  }
  if (part === "numerator" && "numerator" in record) {
    return {
      ...record,
      numerator: updateExpressionValueAtPath(
        asExpressionDraftValue(record.numerator),
        rest,
        update,
      ),
    } as ExpressionDraftValue;
  }
  if (part === "denominator" && "denominator" in record) {
    return {
      ...record,
      denominator: updateExpressionValueAtPath(
        asExpressionDraftValue(record.denominator),
        rest,
        update,
      ),
    } as ExpressionDraftValue;
  }
  return value;
}

function isExpressionDraftValue(value: unknown): value is ExpressionDraftValue {
  return (
    isEmptyExpression(value) ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    Array.isArray(value) ||
    isRecord(value)
  );
}

function asExpressionDraftValue(value: unknown): ExpressionDraftValue {
  return isExpressionDraftValue(value) ? value : EMPTY_EXPRESSION;
}

/** Format a path for the compact breadcrumb shown above the inspector. */
export function expressionPathLabel(
  path: ExpressionPath,
  labels: Readonly<Record<ExpressionPathPart, string>>,
): string {
  if (path.length === 0) {
    return labels.value;
  }
  return [labels.value, ...path.map((part) => labels[part])].join(" > ");
}

/** The user-visible result of checking a subtree move before it changes the draft. */
export type ExpressionMovePreview =
  | {
      readonly status: "ready";
      readonly from: ExpressionPath;
      readonly to: ExpressionPath;
      readonly source: ExpressionDraftValue;
      readonly target: ExpressionDraftValue;
    }
  | {
      readonly status: "same" | "descendant" | "empty-source" | "invalid-target";
      readonly from: ExpressionPath;
      readonly to: ExpressionPath;
    };

/** Inspect a move without changing the expression, as a touch-friendly confirmation step. */
export function previewExpressionMove(
  value: ExpressionDraftValue,
  from: ExpressionPath,
  to: ExpressionPath,
): ExpressionMovePreview {
  if (from.length === 0 || to.length === 0 || expressionPathKey(from) === expressionPathKey(to)) {
    return { status: "same", from, to };
  }
  if (isExpressionPathPrefix(from, to)) {
    return { status: "descendant", from, to };
  }
  const source = expressionValueAtPath(value, from);
  if (source === undefined || isEmptyExpression(source)) {
    return { status: "empty-source", from, to };
  }
  const target = expressionValueAtPath(value, to);
  if (target === undefined) {
    return { status: "invalid-target", from, to };
  }
  return { status: "ready", from, to, source, target };
}

/** Apply a confirmed subtree move by replacing the target without mutating the draft. */
export function moveExpressionValue(
  value: ExpressionDraftValue,
  from: ExpressionPath,
  to: ExpressionPath,
): ExpressionDraftValue {
  const preview = previewExpressionMove(value, from, to);
  if (preview.status !== "ready") {
    return value;
  }
  const cleared = updateExpressionValueAtPath(value, from, () => EMPTY_EXPRESSION);
  return updateExpressionValueAtPath(cleared, to, () => preview.source);
}

/** Return whether a path is contained by another path. */
export function isExpressionPathPrefix(prefix: ExpressionPath, path: ExpressionPath): boolean {
  return prefix.every((part, index) => path[index] === part);
}

/** Create a stable key for a path without serializing the whole expression. */
export function expressionPathKey(path: ExpressionPath): string {
  return path.join(".");
}
