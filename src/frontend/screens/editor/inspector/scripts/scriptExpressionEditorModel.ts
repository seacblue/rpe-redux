/**
 * Pure draft-only expression editor model: generalized AST path navigation, lossless
 * formula formatting, non-destructive subtree recomposition, and the four-layer node
 * descriptor consumed by the inspector and tree preview.
 */
/* eslint-disable max-lines -- one cohesive pure model for paths, formatting, recomposition, and node descriptors. */

import { OBJECT_PROPERTIES } from "../../../../../core/scripts/compiler/catalog.ts";
import { expressionRegistry } from "../../../../../core/scripts/expressionRegistry.ts";
import { isFormulaMath } from "../../../../../core/scripts/formulaMath.ts";
import { expressionToSource } from "../../../../../core/scripts/scriptBlocks.ts";
import {
  inferStepValueType,
  isArrayStepValueType,
  stepArrayElement,
  type StepAssignmentValue,
  type StepBinaryOperator,
  type StepScopeBinding,
  type StepUnaryOperator,
  type StepValueType,
} from "../../../../../core/scripts/steps.ts";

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
  | "when"
  | "count"
  | "condition"
  | "whenTrue"
  | "whenFalse"
  | "aggregateField"
  | "receiver"
  | "memberName"
  | "index"
  | "methodField"
  | `argument${number}`
  | "beatValue"
  | "numerator"
  | "denominator"
  | "id"
  | "lineId"
  | "lineIndex"
  | "eventType"
  | "layer"
  | "startTime"
  | "endTime"
  | "bpm"
  | "group"
  | "lines"
  | "beat"
  | "name"
  | "color"
  | "shader"
  | "line"
  | "global"
  | "order"
  | "readyFlash"
  | "readyFlashBeats"
  | "replace"
  | "track"
  | "mode"
  | "startValue"
  | "endValue"
  | "easingType"
  | `fields:${number}`
  | `item:${number}`;

/** The path segment addressing one field of a create or update record. */
export function fieldPathPart(index: number): ExpressionPathPart {
  return `fields:${index}` as ExpressionPathPart;
}

/** The record-field index one path segment addresses, or undefined for any other segment. */
export function fieldPathIndex(part: ExpressionPathPart): number | undefined {
  if (typeof part !== "string" || !part.startsWith("fields:")) {
    return undefined;
  }
  const parsed = Number(part.slice("fields:".length));
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

/** The path segment addressing the Nth method argument (0-based). */
export function argumentPathPart(index: number): ExpressionPathPart {
  return `argument${index}` as ExpressionPathPart;
}

/** Return the 0-based argument index addressed by `argument<N>`, or undefined. */
export function argumentPathIndex(part: ExpressionPathPart): number | undefined {
  if (typeof part !== "string") {
    return undefined;
  }
  const match = /^argument(\d+)$/u.exec(part);
  if (!match) {
    return undefined;
  }
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

/** The path segment addressing the Nth element of an array or number list (0-based). */
export function itemPathPart(index: number): ExpressionPathPart {
  return `item:${index}` as ExpressionPathPart;
}

/** Return the 0-based element index addressed by `item:<N>`, or undefined. */
export function itemPathIndex(part: ExpressionPathPart): number | undefined {
  if (typeof part !== "string") {
    return undefined;
  }
  const match = /^item:(\d+)$/u.exec(part);
  if (!match) {
    return undefined;
  }
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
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

/** Return the initial editable child path when opening an expression editor. */
export function firstEditableExpressionPath(value: ExpressionDraftValue): ExpressionPath {
  return childExpressionPath(value);
}

/** Return the first AST child path used by the explicit child-navigation button. */
export function childExpressionPath(value: ExpressionDraftValue): ExpressionPath {
  if (Array.isArray(value) && !isBeatValue(value)) {
    return value.length > 0 ? [itemPathPart(0)] : [];
  }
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
  if (Array.isArray(value) && !isBeatValue(value)) {
    if (value.length > 0) {
      return [itemPathPart(0), ...firstSelectableExpressionPath(asExpressionDraftValue(value[0]))];
    }
    return [];
  }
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
      const args = effectiveMethodArgs(value);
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
  | "constant:trigger"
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

/** Read canonical arguments for a `method` node, including legacy `field` fallback. */
export function effectiveMethodArgs(
  record: Record<string, unknown>,
): readonly ExpressionDraftValue[] {
  if (Array.isArray(record.args) && record.args.length > 0) {
    return record.args.map((entry) => asExpressionDraftValue(entry));
  }
  if (typeof record.field === "string" && record.field.trim()) {
    return [record.field];
  }
  return [];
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

function formatTargetText(record: Record<string, unknown>): string {
  const ref = isRecord(record.target) ? record.target : undefined;
  if (!ref) {
    return "";
  }
  const entity =
    record.entity === "note" || record.entity === "event" || record.entity === "line"
      ? record.entity
      : "line";
  switch (ref.mode) {
    case "binding":
      return `target(${JSON.stringify(entity)}, ${String(ref.name ?? "")})`;
    case "param":
      return `target(${JSON.stringify(entity)}, params.${String(ref.name ?? "")})`;
    case "selection":
      return `selection.${String(ref.entity ?? entity)}[${String(ref.index ?? 0)}]`;
    case "lineByIndex":
      return `line(${String(ref.index ?? 0)})`;
    case "lineByName":
      return `line(${JSON.stringify(String(ref.name ?? ""))})`;
    default:
      return "";
  }
}

function formatEntityIdText(record: Record<string, unknown>): string {
  const prefix = record.entity === "notes" ? "note" : record.entity === "events" ? "event" : "line";
  return `${prefix}Id(${JSON.stringify(String(record.value ?? ""))})`;
}

function isPurePrefixNumericCall(
  methodName: string,
  receiver: ExpressionDraftValue,
  args: readonly ExpressionDraftValue[],
): boolean {
  if (methodName === "random") {
    return expressionValueKind(receiver) !== "chart";
  }
  if (!isFormulaMath(methodName)) {
    return false;
  }
  if (methodName === "min" || methodName === "max") {
    if (args.length === 0) {
      return false;
    }
    if (typeof args[0] === "string") {
      return false;
    }
    const receiverKind = expressionValueKind(receiver);
    if (receiverKind === "numberList" || receiverKind === "array") {
      return false;
    }
    if (
      isRecord(receiver) &&
      receiver.kind === "member" &&
      (receiver.name === "notes" || receiver.name === "events" || receiver.name === "lines")
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Format an expression for human reading while preserving lossless round-trip
 * parseability through `parseEditableScriptFormula`.
 */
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
  if (
    (kind === "identifier" ||
      kind === "variable" ||
      kind === "binding" ||
      kind === "inlineVariable") &&
    isRecord(value)
  ) {
    return String(value.name ?? "");
  }
  if (kind === "chart" || kind === "selection" || kind === "metadata" || kind === "trigger") {
    return kind;
  }
  if (kind === "target" && isRecord(value)) {
    return formatTargetText(value);
  }
  if (kind === "entityId" && isRecord(value)) {
    return formatEntityIdText(value);
  }
  if (kind === "beatOffset" && isRecord(value)) {
    const baseText = formatExpressionText(asExpressionDraftValue(value.value), labels);
    const denText =
      value.denominator === "division" || value.denominator === "lineCount"
        ? value.denominator
        : String(value.denominator ?? 1);
    return `addBeat(${baseText}, ${String(value.numerator ?? 0)}, ${denText})`;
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
    const methodName = String(value.method ?? "");
    const receiver = asExpressionDraftValue(value.receiver);
    const args = effectiveMethodArgs(value);
    const receiverText = formatExpressionText(receiver, labels);
    const argsText = args.map((item) => formatExpressionText(item, labels)).join(", ");
    if (isPurePrefixNumericCall(methodName, receiver, args)) {
      if (methodName === "random" && receiver === 0 && args.length === 0) {
        return "random()";
      }
      return `${methodName}(${receiverText}${argsText ? `, ${argsText}` : ""})`;
    }
    const wrappedReceiver = typeof receiver === "number" ? `(${receiverText})` : receiverText;
    return `${wrappedReceiver}.${methodName}(${argsText})`;
  }
  if (kind === "array" && Array.isArray(value)) {
    return `[${value
      .map((item) => {
        const draft = asExpressionDraftValue(item);
        return isEmptyExpression(draft) ? "" : formatExpressionText(draft, labels);
      })
      .join(", ")}]`;
  }
  return expressionToSource(value as StepAssignmentValue, labels.variable);
}

/**
 * Format an expression into canonical ASCII formula syntax suitable for the
 * bidirectional formula bar and FX equation editor without leaking `[object Object]`
 * or dropping `method.field` / `beatOffset` / `target` / `entityId`.
 */
export function formatExpressionFormula(
  value: ExpressionDraftValue,
  variable: "line" | "note" | "event" = "note",
): string {
  if (isEmptyExpression(value)) {
    return "";
  }
  const kind = expressionValueKind(value);
  if (kind === "array" && Array.isArray(value)) {
    return `[${value
      .map((item) => formatExpressionFormula(asExpressionDraftValue(item), variable))
      .join(", ")}]`;
  }
  if (kind === "method" && isRecord(value)) {
    const methodName = String(value.method ?? "");
    const receiver = asExpressionDraftValue(value.receiver);
    const args = effectiveMethodArgs(value);
    const receiverText = formatExpressionFormula(receiver, variable);
    const argsText = args.map((item) => formatExpressionFormula(item, variable)).join(", ");
    if (isPurePrefixNumericCall(methodName, receiver, args)) {
      if (methodName === "random" && receiver === 0 && args.length === 0) {
        return "random()";
      }
      return `${methodName}(${receiverText}${argsText ? `, ${argsText}` : ""})`;
    }
    const wrappedReceiver = typeof receiver === "number" ? `(${receiverText})` : receiverText;
    return `${wrappedReceiver}.${methodName}(${argsText})`;
  }
  if (kind === "beatOffset" && isRecord(value)) {
    const baseText = formatExpressionFormula(asExpressionDraftValue(value.value), variable);
    const denText =
      value.denominator === "division" || value.denominator === "lineCount"
        ? value.denominator
        : String(value.denominator ?? 1);
    return `addBeat(${baseText}, ${String(value.numerator ?? 0)}, ${denText})`;
  }
  if (kind === "target" && isRecord(value)) {
    return formatTargetText(value);
  }
  if (kind === "entityId" && isRecord(value)) {
    return formatEntityIdText(value);
  }
  if (kind === "member" && isRecord(value)) {
    return `${formatExpressionFormula(asExpressionDraftValue(value.receiver), variable)}.${String(value.name ?? "")}`;
  }
  if (kind === "index" && isRecord(value)) {
    return `${formatExpressionFormula(asExpressionDraftValue(value.receiver), variable)}[${formatExpressionFormula(asExpressionDraftValue(value.index), variable)}]`;
  }
  if (kind === "unary" && isRecord(value)) {
    const operator = String(value.operator) === "not" ? "!" : "-";
    return `(${operator}${formatExpressionFormula(asExpressionDraftValue(value.value), variable)})`;
  }
  if (kind === "binary" && isRecord(value)) {
    const symbols: Readonly<Record<string, string>> = {
      add: "+",
      subtract: "-",
      multiply: "*",
      divide: "/",
      modulo: "%",
      equal: "===",
      notEqual: "!==",
      less: "<",
      lessOrEqual: "<=",
      greater: ">",
      greaterOrEqual: ">=",
      and: "&&",
      or: "||",
    };
    return `(${formatExpressionFormula(asExpressionDraftValue(value.left), variable)} ${symbols[String(value.operator)] ?? "?"} ${formatExpressionFormula(asExpressionDraftValue(value.right), variable)})`;
  }
  if (kind === "conditional" && isRecord(value)) {
    return `(${formatExpressionFormula(asExpressionDraftValue(value.condition), variable)} ? ${formatExpressionFormula(asExpressionDraftValue(value.whenTrue), variable)} : ${formatExpressionFormula(asExpressionDraftValue(value.whenFalse), variable)})`;
  }
  return expressionToSource(value as StepAssignmentValue, variable);
}

/** Return whether a value is a leaf that can be selected without entering a composite expression. */
export function isDirectlySelectableExpression(value: ExpressionDraftValue): boolean {
  return ![
    "unary",
    "member",
    "index",
    "binary",
    "conditional",
    "method",
    "beatOffset",
    "array",
  ].includes(expressionValueKind(value));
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
  const itemIdx = itemPathIndex(part);
  if (itemIdx !== undefined) {
    if (Array.isArray(value)) {
      const entry = value[itemIdx];
      return isExpressionDraftValue(entry) ? expressionValueAtPath(entry, rest) : undefined;
    }
    if (isRecord(value) && value.kind === "numberList" && Array.isArray(value.items)) {
      const entry = value.items[itemIdx];
      return isExpressionDraftValue(entry) ? expressionValueAtPath(entry, rest) : undefined;
    }
    return undefined;
  }
  if (!isRecord(value) || isEmptyExpression(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const argIdx = argumentPathIndex(part);
  if (argIdx !== undefined) {
    const args = effectiveMethodArgs(record);
    const arg = args[argIdx];
    return arg !== undefined ? expressionValueAtPath(arg, rest) : undefined;
  }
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
                    ? record.kind === "member"
                      ? value
                      : undefined
                    : part === "methodField"
                      ? effectiveMethodArgs(record)[0]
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
  const itemIdx = itemPathIndex(part);
  if (itemIdx !== undefined) {
    if (Array.isArray(value) && itemIdx < value.length) {
      const next = [...value];
      next[itemIdx] = updateExpressionValueAtPath(
        asExpressionDraftValue(next[itemIdx]),
        rest,
        update,
      );
      return next as unknown as ExpressionDraftValue;
    }
    if (
      isRecord(value) &&
      value.kind === "numberList" &&
      Array.isArray(value.items) &&
      itemIdx < value.items.length
    ) {
      const items = [...value.items];
      const updated = updateExpressionValueAtPath(
        asExpressionDraftValue(items[itemIdx]),
        rest,
        update,
      );
      if (typeof updated === "number" && Number.isFinite(updated)) {
        items[itemIdx] = updated;
        return { ...value, items } as ExpressionDraftValue;
      }
      return value;
    }
    return value;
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
    if (rest.length !== 0) {
      return value;
    }
    const next = update(value);
    return isRecord(next) && next.kind === "member" ? next : value;
  }
  if (part === "receiver" && "receiver" in record) {
    return {
      ...record,
      receiver: updateExpressionValueAtPath(asExpressionDraftValue(record.receiver), rest, update),
    } as ExpressionDraftValue;
  }
  const argIdx = argumentPathIndex(part);
  if (argIdx !== undefined && record.kind === "method") {
    const args = [...effectiveMethodArgs(record)];
    if (argIdx >= args.length) {
      while (args.length <= argIdx) {
        args.push(EMPTY_EXPRESSION);
      }
    }
    args[argIdx] = updateExpressionValueAtPath(asExpressionDraftValue(args[argIdx]), rest, update);
    const nextRecord: Record<string, unknown> = { ...record, args };
    if ("field" in nextRecord) {
      nextRecord.field = undefined;
    }
    return nextRecord as ExpressionDraftValue;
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
  labels: Readonly<Partial<Record<ExpressionPathPart, string>>> & { readonly value: string },
): string {
  if (path.length === 0) {
    return labels.value;
  }
  return [
    labels.value,
    ...path.map((part) => {
      const direct = labels[part];
      if (direct) {
        return direct;
      }
      const argIdx = argumentPathIndex(part);
      if (argIdx !== undefined) {
        return `#${argIdx + 1}`;
      }
      const itemIdx = itemPathIndex(part);
      if (itemIdx !== undefined) {
        return `[${itemIdx}]`;
      }
      return part;
    }),
  ].join(" > ");
}

/** Recomposition strategy for dragging one expression slot onto another. */
export type RecomposeMode = "swap" | "wrap";

/** Structural reason why a subtree recomposition cannot proceed. */
export type RecomposeFailureReason =
  | "same"
  | "root"
  | "member-name"
  | "descendant"
  | "ancestor"
  | "empty-source"
  | "invalid-target"
  | "incompatible-slot";

/** Pure outcome returned by `recomposeExpression`. */
export type RecomposeResult =
  | {
      readonly ok: true;
      readonly mode: RecomposeMode;
      readonly value: ExpressionDraftValue;
      readonly focusPath: ExpressionPath;
    }
  | {
      readonly ok: false;
      readonly reason: RecomposeFailureReason;
    };

function slotAcceptsValue(
  root: ExpressionDraftValue,
  slotPath: ExpressionPath,
  incoming: ExpressionDraftValue,
): boolean {
  const leafPart = slotPath.at(-1);
  if (!leafPart) {
    return false;
  }
  if (leafPart === "numerator") {
    return typeof incoming === "number" && Number.isFinite(incoming);
  }
  if (leafPart === "denominator") {
    return (
      incoming === "division" ||
      incoming === "lineCount" ||
      (typeof incoming === "number" && Number.isFinite(incoming) && incoming > 0)
    );
  }
  if (itemPathIndex(leafPart) !== undefined) {
    const parent = expressionValueAtPath(root, slotPath.slice(0, -1));
    if (isRecord(parent) && parent.kind === "numberList") {
      return typeof incoming === "number" && Number.isFinite(incoming);
    }
  }
  return true;
}

/**
 * Pure, non-destructive subtree recomposition for AST drag-and-drop.
 *
 * Defaults to `"swap"` (exchanging source and target slots without creating dead
 * `EMPTY_EXPRESSION` holes) and rejects root paths, `memberName` slots, ancestor/
 * descendant overlaps, and incompatible scalar-only slots with a typed reason.
 */
export function recomposeExpression(
  root: ExpressionDraftValue,
  sourcePath: ExpressionPath,
  targetPath: ExpressionPath,
  mode: RecomposeMode = "swap",
): RecomposeResult {
  if (sourcePath.length === 0 || targetPath.length === 0) {
    return { ok: false, reason: "root" };
  }
  if (sourcePath.at(-1) === "memberName" || targetPath.at(-1) === "memberName") {
    return { ok: false, reason: "member-name" };
  }
  if (expressionPathKey(sourcePath) === expressionPathKey(targetPath)) {
    return { ok: false, reason: "same" };
  }
  if (isExpressionPathPrefix(sourcePath, targetPath)) {
    return { ok: false, reason: "descendant" };
  }
  if (isExpressionPathPrefix(targetPath, sourcePath)) {
    return { ok: false, reason: "ancestor" };
  }

  const source = expressionValueAtPath(root, sourcePath);
  if (source === undefined || isEmptyExpression(source)) {
    return { ok: false, reason: "empty-source" };
  }
  const target = expressionValueAtPath(root, targetPath);
  if (target === undefined) {
    return { ok: false, reason: "invalid-target" };
  }

  if (mode === "wrap") {
    const wrapped: ExpressionDraftValue = {
      kind: "binary",
      operator: "add",
      left: target as StepAssignmentValue,
      right: source as StepAssignmentValue,
    };
    if (!slotAcceptsValue(root, targetPath, wrapped)) {
      return { ok: false, reason: "incompatible-slot" };
    }
    const next = updateExpressionValueAtPath(root, targetPath, () => wrapped);
    return { ok: true, mode: "wrap", value: next, focusPath: targetPath };
  }

  if (!slotAcceptsValue(root, targetPath, source) || !slotAcceptsValue(root, sourcePath, target)) {
    return { ok: false, reason: "incompatible-slot" };
  }
  const withSourceReplaced = updateExpressionValueAtPath(root, sourcePath, () => target);
  const swapped = updateExpressionValueAtPath(withSourceReplaced, targetPath, () => source);
  return { ok: true, mode: "swap", value: swapped, focusPath: targetPath };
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
  if (from.at(-1) === "memberName" || to.at(-1) === "memberName") {
    return { status: "invalid-target", from, to };
  }
  if (isExpressionPathPrefix(from, to) || isExpressionPathPrefix(to, from)) {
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
  if (!slotAcceptsValue(value, to, source) || !slotAcceptsValue(value, from, target)) {
    return { status: "invalid-target", from, to };
  }
  return { status: "ready", from, to, source, target };
}

/**
 * Apply a safe non-destructive subtree swap without leaving an `EMPTY_EXPRESSION` hole.
 *
 * Kept as a backwards-compatible wrapper over `recomposeExpression(..., "swap")`.
 */
export function moveExpressionValue(
  value: ExpressionDraftValue,
  from: ExpressionPath,
  to: ExpressionPath,
): ExpressionDraftValue {
  const result = recomposeExpression(value, from, to, "swap");
  return result.ok ? result.value : value;
}

/** Return whether a path is contained by another path. */
export function isExpressionPathPrefix(prefix: ExpressionPath, path: ExpressionPath): boolean {
  return prefix.every((part, index) => path[index] === part);
}

/** Create a stable key for a path without serializing the whole expression. */
export function expressionPathKey(path: ExpressionPath): string {
  return path.join(".");
}

/** One navigable/editable structural part of an AST node for the four-layer inspector. */
export interface ExpressionPartDescriptor {
  readonly key: ExpressionPathPart;
  readonly labelKey: string;
  readonly labelParams?: Readonly<Record<string, string | number>>;
  readonly editable: boolean;
  readonly childPath: ExpressionPath;
  readonly summary: string;
}

/** Origin category for an expression node shown in the inspector's source row. */
export type ExpressionNodeSourceKind =
  "literal" | "script" | "loop" | "context" | "parameter" | "extension" | "computed" | "empty";

/** Scope and mode hints passed into `describeExpressionNode`. */
export interface ExpressionNodeDescriptorContext {
  readonly variable?: "line" | "note" | "event";
  readonly mode?: "value" | "target" | "predicate";
  readonly bindings?: readonly StepScopeBinding[];
  readonly variables?: readonly string[];
  readonly variableTypes?: ReadonlyMap<string, StepValueType>;
}

/** Structured bottom navigation state derived from the current node and path. */
export interface ExpressionNavigationSummary {
  readonly state: "empty" | "leaf" | "composite" | "invalid" | "readonly";
  readonly depth: number;
  readonly totalEditableParts: number;
  readonly availableParts: readonly ExpressionPartDescriptor[];
  readonly parentPath: ExpressionPath | null;
}

/** Complete UI-facing descriptor for one selected AST node in the four-layer property sheet. */
export interface ExpressionNodeDescriptor {
  readonly kind: string;
  readonly role: "leaf" | "composite" | "empty";
  readonly titleKey: string;
  readonly descriptionKey: string;
  readonly resultType: string;
  readonly writable: boolean;
  readonly sourceKind: ExpressionNodeSourceKind;
  readonly sourceOwner?: string;
  readonly semanticSummary: string;
  readonly parts: readonly ExpressionPartDescriptor[];
  readonly navigation: ExpressionNavigationSummary;
}

function formatStepValueTypeName(type: StepValueType): string {
  if (type.kind === "primitive") {
    return type.name;
  }
  if (type.kind === "array") {
    if (type.numeric) {
      return "array<number>";
    }
    if (type.element) {
      const singular =
        type.element === "lines" ? "line" : type.element === "notes" ? "note" : "event";
      return `array<${singular}>`;
    }
    return "array<unknown>";
  }
  if (type.kind === "object") {
    return type.name;
  }
  return type.kind;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Resolve the human-facing result type token for any draft expression node. */
export function resolveExpressionResultType(
  value: ExpressionDraftValue,
  context: ExpressionNodeDescriptorContext = {},
): string {
  const kind = expressionValueKind(value);
  const record = asRecord(value);
  if (kind === "empty") {
    return "unknown";
  }
  if (kind === "literal-beat") {
    return "beat";
  }
  if (kind === "literal-number") {
    return "number";
  }
  if (kind === "literal-string") {
    return "string";
  }
  if (kind === "literal-boolean") {
    return "boolean";
  }
  if (kind === "numberList") {
    return "array<number>";
  }
  if (kind === "beatOffset") {
    return "beat";
  }
  if (kind === "target" && record) {
    return String(record.entity ?? "line");
  }
  if (kind === "entityId" && record) {
    const entity = record.entity;
    return entity === "lines" ? "line" : entity === "notes" ? "note" : "event";
  }
  if (kind === "method" && record) {
    const methodName = String(record.method ?? "");
    if (
      isFormulaMath(methodName) ||
      methodName === "random" ||
      methodName === "count" ||
      methodName === "sum"
    ) {
      return "number";
    }
    if (
      methodName === "concat" ||
      methodName === "toUpperCase" ||
      methodName === "toLowerCase" ||
      methodName === "trim" ||
      methodName === "slice" ||
      methodName === "replace"
    ) {
      return "string";
    }
    if (
      methodName === "includes" ||
      methodName === "startsWith" ||
      methodName === "endsWith" ||
      methodName === "isNumber"
    ) {
      return "boolean";
    }
    if (methodName === "filter") {
      return resolveExpressionResultType(asExpressionDraftValue(record.receiver), context);
    }
    if (methodName === "map") {
      return "array<unknown>";
    }
  }
  if (kind === "binary" && record) {
    const op = String(record.operator ?? "");
    if (
      [
        "equal",
        "notEqual",
        "less",
        "lessOrEqual",
        "greater",
        "greaterOrEqual",
        "and",
        "or",
      ].includes(op)
    ) {
      return "boolean";
    }
  }
  if (kind === "unary" && record) {
    return record.operator === "not" ? "boolean" : "number";
  }
  const bindings = context.bindings ?? [];
  const bindingTypes = new Map(bindings.map((binding) => [binding.name, binding.object] as const));
  const inferred = inferStepValueType(
    value as StepAssignmentValue,
    context.variableTypes ?? new Map(),
    bindingTypes,
  );
  if (inferred.kind !== "unknown") {
    return formatStepValueTypeName(inferred);
  }
  if (kind === "member" && record) {
    const receiverType = resolveExpressionResultType(
      asExpressionDraftValue(record.receiver),
      context,
    );
    const objectName =
      receiverType === "line"
        ? "lines"
        : receiverType === "note"
          ? "notes"
          : receiverType === "event"
            ? "events"
            : receiverType;
    const properties = OBJECT_PROPERTIES.get(objectName);
    const entry = properties?.find((item) => item.name === record.name);
    if (entry) {
      if (entry.type.kind === "primitive") {
        return entry.type.name;
      }
      if (entry.type.kind === "array") {
        return entry.type.element.kind === "entityId"
          ? `array<${entry.type.element.entity}>`
          : entry.type.element.kind === "primitive"
            ? `array<${entry.type.element.name}>`
            : "array<unknown>";
      }
      if (entry.type.kind === "entityId") {
        return entry.type.entity;
      }
    }
  }
  return "unknown";
}

function isMemberWritable(
  value: Record<string, unknown>,
  context: ExpressionNodeDescriptorContext,
): boolean {
  const receiver = asExpressionDraftValue(value.receiver);
  const propName = String(value.name ?? "");
  const extensionRef = isRecord(value.extension) ? value.extension : undefined;
  if (extensionRef) {
    const found = expressionRegistry.field({
      owner: String(extensionRef.owner ?? ""),
      id: String(extensionRef.id ?? ""),
    });
    if (found) {
      return found.writable !== false || found.write !== undefined;
    }
  }
  const receiverType = resolveExpressionResultType(receiver, context);
  const objectName =
    receiverType === "line" || receiverType === "array<line>"
      ? "lines"
      : receiverType === "note" || receiverType === "array<note>"
        ? "notes"
        : receiverType === "event" || receiverType === "array<event>"
          ? "events"
          : receiverType;
  const properties = OBJECT_PROPERTIES.get(objectName);
  const entry = properties?.find((item) => item.name === propName);
  return entry?.writeType !== undefined;
}

/**
 * Describe one selected AST node for the four-layer expression property sheet:
 * node type, human description, result type, writability, origin, dynamic summary,
 * and navigable child part descriptors.
 */
export function describeExpressionNode(
  root: ExpressionDraftValue,
  path: ExpressionPath,
  context: ExpressionNodeDescriptorContext = {},
): ExpressionNodeDescriptor {
  const variable = context.variable ?? "note";
  const bindings = context.bindings ?? [];
  const ownerPath = path.at(-1) === "memberName" ? path.slice(0, -1) : path;
  const node = expressionValueAtPath(root, ownerPath);
  const parentPath = parentExpressionPath(root, path);

  if (node === undefined) {
    return {
      kind: "unknown",
      role: "leaf",
      titleKey: "workspace.scripts.studio.expression.unknown",
      descriptionKey: "workspace.scripts.studio.expression.invalidValue",
      resultType: "unknown",
      writable: false,
      sourceKind: "empty",
      semanticSummary: "",
      parts: [],
      navigation: {
        state: "invalid",
        depth: path.length,
        totalEditableParts: 0,
        availableParts: [],
        parentPath,
      },
    };
  }

  const kind = expressionValueKind(node);
  const nodeRecord = asRecord(node);
  const resultType = resolveExpressionResultType(node, context);
  const summaryText = formatExpressionFormula(node, variable);
  const parts: ExpressionPartDescriptor[] = [];

  const pushPart = (
    key: ExpressionPathPart,
    labelKey: string,
    childValue: ExpressionDraftValue,
    editable = true,
    labelParams?: Readonly<Record<string, string | number>>,
  ) => {
    parts.push({
      key,
      labelKey,
      ...(labelParams ? { labelParams } : {}),
      editable,
      childPath: [...ownerPath, key],
      summary: formatExpressionFormula(childValue, variable),
    });
  };

  let titleKey = "workspace.scripts.studio.expression.unknown";
  let descriptionKey = "workspace.scripts.studio.expression.nodeDescription.literal";
  let role: "leaf" | "composite" | "empty" = "leaf";
  let writable = false;
  let sourceKind: ExpressionNodeSourceKind = "literal";
  let sourceOwner: string | undefined;

  switch (kind) {
    case "empty":
      titleKey = "workspace.scripts.studio.expression.empty";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.empty";
      role = "empty";
      sourceKind = "empty";
      break;
    case "literal-number":
    case "literal-string":
    case "literal-boolean":
    case "literal-beat":
      titleKey = `workspace.scripts.studio.expression.${kind}`;
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.literal";
      sourceKind = "literal";
      break;
    case "numberList":
      titleKey = "workspace.scripts.studio.expression.numberList";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.array";
      sourceKind = "literal";
      break;
    case "array":
      titleKey = "workspace.scripts.studio.expression.array";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.array";
      role = "composite";
      sourceKind = "computed";
      if (Array.isArray(node)) {
        node.forEach((entry, index) => {
          pushPart(
            itemPathPart(index),
            "workspace.scripts.studio.expression.arrayItem",
            asExpressionDraftValue(entry),
            true,
          );
        });
      }
      break;
    case "parameter":
      titleKey = "workspace.scripts.studio.expression.parameter";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.parameter";
      sourceKind = "parameter";
      break;
    case "selection":
      titleKey = "workspace.scripts.studio.expression.selection";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.selection";
      sourceKind = "context";
      break;
    case "chart":
      titleKey = "workspace.scripts.studio.expression.chartConstant";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.chart";
      sourceKind = "context";
      break;
    case "metadata":
      titleKey = "workspace.scripts.studio.expression.metadata";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.metadata";
      sourceKind = "context";
      break;
    case "trigger":
      titleKey = "workspace.scripts.studio.expression.triggerConstant";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.trigger";
      sourceKind = "context";
      break;
    case "binding":
      titleKey = "workspace.scripts.studio.expression.binding";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.binding";
      sourceKind = "loop";
      break;
    case "variable":
    case "identifier": {
      const name = nodeRecord ? String(nodeRecord.name ?? "") : "";
      const isLoopBinding = bindings.some((binding) => binding.name === name);
      const isConstant =
        name === "selection" || name === "chart" || name === "metadata" || name === "trigger";
      if (isLoopBinding) {
        titleKey = "workspace.scripts.studio.expression.binding";
        descriptionKey = "workspace.scripts.studio.expression.nodeDescription.binding";
        sourceKind = "loop";
      } else if (isConstant) {
        titleKey =
          name === "selection"
            ? "workspace.scripts.studio.expression.selection"
            : name === "chart"
              ? "workspace.scripts.studio.expression.chartConstant"
              : name === "trigger"
                ? "workspace.scripts.studio.expression.triggerConstant"
                : "workspace.scripts.studio.expression.metadata";
        descriptionKey = `workspace.scripts.studio.expression.nodeDescription.${name}`;
        sourceKind = "context";
      } else {
        titleKey = "workspace.scripts.studio.expression.variable";
        descriptionKey = "workspace.scripts.studio.expression.nodeDescription.variable";
        sourceKind = "script";
        writable = true;
      }
      break;
    }
    case "inlineVariable": {
      titleKey = "workspace.scripts.studio.expression.inlineVariable";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.variable";
      sourceKind = "extension";
      const extension = nodeRecord ? asRecord(nodeRecord.extension) : undefined;
      sourceOwner = typeof extension?.owner === "string" ? extension.owner : undefined;
      break;
    }
    case "target":
      titleKey = "workspace.scripts.studio.expression.target";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.target";
      sourceKind = "context";
      break;
    case "entityId":
      titleKey = "workspace.scripts.studio.expression.entityId";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.entityId";
      sourceKind = "context";
      break;
    case "member":
      titleKey = "workspace.scripts.studio.expression.member";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.member";
      role = "composite";
      sourceKind = "computed";
      if (nodeRecord) {
        writable = isMemberWritable(nodeRecord, context);
        const extensionRef = asRecord(nodeRecord.extension);
        if (extensionRef && typeof extensionRef.owner === "string") {
          sourceKind = "extension";
          sourceOwner = extensionRef.owner;
        }
        pushPart(
          "receiver",
          "workspace.scripts.studio.expression.path.receiver",
          asExpressionDraftValue(nodeRecord.receiver),
        );
        parts.push({
          key: "memberName",
          labelKey: "workspace.scripts.studio.expression.propertyName",
          editable: true,
          childPath: [...ownerPath, "memberName"],
          summary: String(nodeRecord.name ?? ""),
        });
      }
      break;
    case "method":
      titleKey = "workspace.scripts.studio.expression.method";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.method";
      role = "composite";
      sourceKind = "computed";
      if (nodeRecord) {
        const extensionRef = asRecord(nodeRecord.extension);
        if (extensionRef && typeof extensionRef.owner === "string") {
          sourceKind = "extension";
          sourceOwner = extensionRef.owner;
        }
        pushPart(
          "receiver",
          "workspace.scripts.studio.expression.path.receiver",
          asExpressionDraftValue(nodeRecord.receiver),
        );
        const args = effectiveMethodArgs(nodeRecord);
        args.forEach((arg, index) => {
          pushPart(
            argumentPathPart(index),
            "workspace.scripts.studio.expression.path.argument",
            arg,
            true,
            { index: index + 1 },
          );
        });
      }
      break;
    case "unary":
      titleKey = "workspace.scripts.studio.expression.unary";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.unary";
      role = "composite";
      sourceKind = "computed";
      if (nodeRecord) {
        pushPart(
          "operand",
          "workspace.scripts.studio.expression.path.operand",
          asExpressionDraftValue(nodeRecord.value),
        );
      }
      break;
    case "binary":
      titleKey = "workspace.scripts.studio.expression.binary";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.binary";
      role = "composite";
      sourceKind = "computed";
      if (nodeRecord) {
        pushPart(
          "left",
          "workspace.scripts.studio.expression.path.left",
          asExpressionDraftValue(nodeRecord.left),
        );
        pushPart(
          "right",
          "workspace.scripts.studio.expression.path.right",
          asExpressionDraftValue(nodeRecord.right),
        );
      }
      break;
    case "conditional":
      titleKey = "workspace.scripts.studio.expression.conditional";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.conditional";
      role = "composite";
      sourceKind = "computed";
      if (nodeRecord) {
        pushPart(
          "condition",
          "workspace.scripts.studio.expression.path.condition",
          asExpressionDraftValue(nodeRecord.condition),
        );
        pushPart(
          "whenTrue",
          "workspace.scripts.studio.expression.path.whenTrue",
          asExpressionDraftValue(nodeRecord.whenTrue),
        );
        pushPart(
          "whenFalse",
          "workspace.scripts.studio.expression.path.whenFalse",
          asExpressionDraftValue(nodeRecord.whenFalse),
        );
      }
      break;
    case "index":
      titleKey = "workspace.scripts.studio.expression.index";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.index";
      role = "composite";
      sourceKind = "computed";
      if (nodeRecord) {
        const receiverType = inferStepValueType(
          nodeRecord.receiver as StepAssignmentValue,
          context.variableTypes ?? new Map(),
          new Map(bindings.map((binding) => [binding.name, binding.object] as const)),
        );
        writable =
          isArrayStepValueType(receiverType) && stepArrayElement(receiverType) !== undefined;
        pushPart(
          "receiver",
          "workspace.scripts.studio.expression.path.receiver",
          asExpressionDraftValue(nodeRecord.receiver),
        );
        pushPart(
          "index",
          "workspace.scripts.studio.expression.path.index",
          asExpressionDraftValue(nodeRecord.index),
        );
      }
      break;
    case "beatOffset":
      titleKey = "workspace.scripts.studio.expression.beatOffset";
      descriptionKey = "workspace.scripts.studio.expression.nodeDescription.beatOffset";
      role = "composite";
      sourceKind = "computed";
      if (nodeRecord) {
        pushPart(
          "beatValue",
          "workspace.scripts.studio.expression.path.beatValue",
          asExpressionDraftValue(nodeRecord.value),
        );
        pushPart(
          "numerator",
          "workspace.scripts.studio.expression.path.numerator",
          asExpressionDraftValue(nodeRecord.numerator),
        );
        pushPart(
          "denominator",
          "workspace.scripts.studio.expression.path.denominator",
          asExpressionDraftValue(nodeRecord.denominator),
        );
      }
      break;
    default:
      break;
  }

  const navState: ExpressionNavigationSummary["state"] =
    role === "empty"
      ? "empty"
      : parts.length > 0
        ? "composite"
        : sourceKind === "context"
          ? "readonly"
          : "leaf";

  return {
    kind,
    role,
    titleKey,
    descriptionKey,
    resultType,
    writable,
    sourceKind,
    ...(sourceOwner ? { sourceOwner } : {}),
    semanticSummary: summaryText,
    parts,
    navigation: {
      state: navState,
      depth: path.length,
      totalEditableParts: parts.filter((part) => part.editable).length,
      availableParts: parts,
      parentPath,
    },
  };
}
