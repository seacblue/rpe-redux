/** Owns the core editor-facing script block language and its lossless source projection. */
import { escapeStepString } from "./steps.ts";
import type {
  ExtensionScriptStep,
  StepAssignmentValue,
  StepBinaryOperator,
  StepConditionalExpression,
  StepMethodExpression,
  StepUnaryOperator,
} from "./steps.ts";

const member = (receiver: StepAssignmentValue, name: string): StepAssignmentValue => ({
  kind: "member",
  receiver,
  name,
});
const binary = (
  operator: StepBinaryOperator,
  left: StepAssignmentValue,
  right: StepAssignmentValue,
): StepAssignmentValue => ({ kind: "binary", operator, left, right });
const unary = (operator: StepUnaryOperator, value: StepAssignmentValue): StepAssignmentValue => ({
  kind: "unary",
  operator,
  value,
});
function sourceValue(value: unknown, variable: "line" | "note" | "event"): string {
  if (typeof value === "string") {
    return `"${escapeStepString(value)}"`;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => sourceValue(entry, variable)).join(", ")}]`;
  }
  if (!value || typeof value !== "object") {
    return "undefined";
  }
  const record = value as Record<string, unknown>;
  if (record.kind === "numberList" && Array.isArray(record.items)) {
    return `[${record.items.join(", ")}]`;
  }
  if (typeof record.parameter === "string") {
    return `params.${record.parameter}`;
  }
  if (typeof record.expression === "string") {
    return `params.${record.expression}`;
  }
  if (record.kind === "identifier") {
    return String(record.name ?? "");
  }
  if (record.kind === "binding") {
    return String(record.name ?? "");
  }
  if (record.kind === "object") {
    const object =
      record.object === "notes" ? "note" : record.object === "events" ? "event" : "line";
    return `${object}[${String(record.id ?? "")}]`;
  }
  if (record.kind === "entityId") {
    const object =
      record.entity === "notes" ? "note" : record.entity === "events" ? "event" : "line";
    return `${object}Id("${escapeStepString(String(record.value ?? ""))}")`;
  }
  if (record.kind === "target" && record.target && typeof record.target === "object") {
    const ref = record.target as Record<string, unknown>;
    switch (ref.mode) {
      case "binding":
        return String(ref.name ?? "");
      case "param":
        return `params.${String(ref.name ?? "")}`;
      case "selection":
        return `selection.${String(ref.entity ?? "line")}[${String(ref.index ?? 0)}]`;
      case "lineByIndex":
        return `chart.lines[${String(ref.index ?? 0)}]`;
      case "lineByName":
        return `line("${escapeStepString(String(ref.name ?? ""))}")`;
    }
  }
  if (record.kind === "metadata") {
    return "metadata";
  }
  if (record.kind === "trigger") {
    return "trigger";
  }
  if (record.kind === "selection") {
    return "selection";
  }
  if (record.kind === "chart") {
    const filters = [
      record.judgeLine === undefined ? "" : `judgeLine: ${sourceValue(record.judgeLine, variable)}`,
      record.layer === undefined ? "" : `layer: ${sourceValue(record.layer, variable)}`,
      record.type === undefined ? "" : `type: ${String(record.type)}`,
    ].filter(Boolean);
    return filters.length > 0 ? `chart(${filters.join(", ")})` : "chart";
  }
  if (record.kind === "member") {
    return `${sourceValue(record.receiver, variable)}.${String(record.name ?? "")}`;
  }
  if (record.kind === "index") {
    return `${sourceValue(record.receiver, variable)}[${sourceValue(record.index, variable)}]`;
  }
  if (record.kind === "unary") {
    const operand = sourceValue(record.value, variable);
    switch (record.operator) {
      case "negate":
        return `(-${operand})`;
      case "not":
        return `(!${operand})`;
    }
  }
  if (record.kind === "binary") {
    const operators: Record<string, string> = {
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
    return `(${sourceValue(record.left, variable)} ${operators[String(record.operator)] ?? "?"} ${sourceValue(record.right, variable)})`;
  }
  if (record.kind === "method") {
    const method = record as unknown as StepMethodExpression;
    const receiver = method.receiver;
    const legacyField = typeof record.field === "string" ? record.field : undefined;
    const argumentsText =
      method.args !== undefined && method.args.length > 0
        ? method.args.map((argument) => sourceValue(argument, variable)).join(", ")
        : legacyField && legacyField.trim()
          ? `"${escapeStepString(legacyField)}"`
          : "";
    const receiverText = sourceValue(receiver, variable);
    return `${typeof receiver === "number" ? `(${receiverText})` : receiverText}.${method.method}(${argumentsText})`;
  }
  if (record.kind === "inlineVariable" && typeof record.name === "string") {
    return record.name;
  }
  if (record.kind === "beatOffset") {
    return `addBeat(${sourceValue(record.value, variable)}, ${String(record.numerator)}, ${String(record.denominator)})`;
  }
  if (record.kind === "conditional") {
    return `(${sourceValue(record.condition, variable)} ? ${sourceValue(record.whenTrue, variable)} : ${sourceValue(record.whenFalse, variable)})`;
  }
  if (record.kind === "variable" && typeof record.name === "string") {
    return record.name;
  }
  return "undefined";
}

/** Render one structured expression in the code-shaped language shown inside a block. */
export function expressionToSource(
  value: StepAssignmentValue,
  variable: "line" | "note" | "event" = "note",
): string {
  return sourceValue(value, variable);
}

/** Render an executable step as source without claiming it is arbitrary JavaScript. */
export function stepToSource(step: ExtensionScriptStep, indent = 0): string {
  const padding = " ".repeat(indent);
  if (step.op === "assign") {
    const target = expressionToSource(step.target as StepAssignmentValue);
    return `${padding}${target} = ${expressionToSource(step.value)};`;
  }
  if (step.op === "if") {
    const conditionText =
      step.when !== undefined
        ? expressionToSource(step.when)
        : `${step.condition.source}.${step.condition.kind}.${step.condition.test}`;
    return `${padding}if (${conditionText}) { ... }`;
  }
  if (step.op === "create") {
    const fields = step.fields
      .map((entry) => `${entry.field}: ${expressionToSource(entry.value)}`)
      .join(", ");
    return `${padding}let ${step.binding} = create ${step.object}({ ${fields} });`;
  }
  if (step.op === "update") {
    const fields = step.fields
      .map((entry) => `${entry.field}: ${expressionToSource(entry.value)}`)
      .join(", ");
    return `${padding}update ${step.object}(${expressionToSource(step.id)}, { ${fields} });`;
  }
  if (step.op === "delete") {
    return `${padding}delete ${step.object}(${expressionToSource(step.id)});`;
  }
  if (step.op === "repeat") {
    return `for (${String(step.count)} times) { ... }`;
  }
  if (step.op === "forEach") {
    const body = step.steps.map((child) => stepToSource(child, indent + 2)).join("\n");
    return `${padding}for (${step.binding} of ${expressionToSource(step.source)}) {\n${body}\n${padding}}`;
  }
  if (step.op === "notice") {
    const message =
      typeof step.message === "string" ? `"${escapeStepString(step.message)}"` : step.message.key;
    return `notice(${message});`;
  }
  if (step.op === "define") {
    return `let ${step.name} = ${expressionToSource(step.value)};`;
  }
  if (step.op === "set") {
    return `${step.name} = ${expressionToSource(step.value)};`;
  }
  if (step.op === "for") {
    return `for (${step.variable} = ${expressionToSource(step.from)}; ${step.variable} <= ${expressionToSource(step.to)}; ${step.variable} += ${expressionToSource(step.step ?? 1)}) { ... }`;
  }
  if (step.op === "while") {
    return `while (${expressionToSource(step.condition)}) { ... }`;
  }
  if (step.op === "move") {
    return `${padding}move ${step.object} ${expressionToSource(step.id)};`;
  }
  if (step.op === "clone") {
    return `${padding}clone ${step.object} ${expressionToSource(step.id)}${step.as ? ` as ${step.as}` : ""};`;
  }
  if (step.op === "setSelection") {
    return `${padding}select.${step.mode}(${step.target === undefined ? "" : expressionToSource(step.target)});`;
  }
  if (step.op === "switchLine") {
    return `${padding}switchLine(${expressionToSource(step.target)});`;
  }
  if (step.op === "setBpm" || step.op === "timing") {
    return `${padding}setBpm.${step.action ?? "set"}(${expressionToSource(step.startTime)}${step.bpm === undefined ? "" : `, ${expressionToSource(step.bpm)}`});`;
  }
  if (step.op === "lineGroup") {
    return `${padding}lineGroup.${step.action}(${expressionToSource(step.group)});`;
  }
  if (step.op === "marker") {
    return `${padding}marker.${step.action}(...);`;
  }
  if (step.op === "shaderEvent" || step.op === "effect") {
    return `${padding}${step.op}.${step.action}(...);`;
  }
  const fallback = step as { readonly op: string };
  return `${fallback.op}(...)`;
}

/** Return true when a program can be represented by the editable block language. */
export function isEditableScriptStep(step: ExtensionScriptStep): boolean {
  if (step.op === "if") {
    return (
      step.then.every(isEditableScriptStep) && (step.else?.every(isEditableScriptStep) ?? true)
    );
  }
  if (step.op === "repeat") {
    return step.steps.every(isEditableScriptStep);
  }
  if (step.op === "forEach") {
    return step.steps.every(isEditableScriptStep);
  }
  if (step.op === "for" || step.op === "while") {
    return step.steps.every(isEditableScriptStep);
  }
  return true;
}

/** Return true when all steps can be edited without hiding a host operation. */
export function canEditScriptSteps(steps: readonly ExtensionScriptStep[]): boolean {
  return steps.every(isEditableScriptStep);
}

/** Return an assignment member expression for a chart-object field. */
export function memberExpression(
  fieldName: string,
  object: "lines" | "notes" | "events",
  binding = object === "lines" ? "line" : object === "notes" ? "note" : "event",
): StepAssignmentValue {
  return member({ kind: "identifier", name: binding }, fieldName);
}

/** Return a structured binary expression, keeping operator semantics outside the UI. */
export function binaryExpression(
  operator: StepBinaryOperator,
  left: StepAssignmentValue,
  right: StepAssignmentValue,
): StepAssignmentValue {
  return binary(operator, left, right);
}

/** Return a structured numeric or boolean unary expression. */
export function unaryExpression(
  operator: StepUnaryOperator,
  value: StepAssignmentValue,
): StepAssignmentValue {
  return unary(operator, value);
}

/** Type guard for the conditional expression used by the visual editor. */
export function isConditionalExpression(
  value: StepAssignmentValue,
): value is StepConditionalExpression {
  return Boolean(
    value && typeof value === "object" && "kind" in value && value.kind === "conditional",
  );
}
