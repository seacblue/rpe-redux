/* eslint-disable max-lines -- core bidirectional step/program projection shares one lossless translation table. */
/**
 * The bridge between the declarative step vocabulary and a canonical program.
 *
 * A script is stored as a program. Extension packages may author steps, so this
 * module converts in both directions: a step list becomes a program before it
 * runs, and a program becomes a step list for inspection and tests. The conversion
 * lives here because it is a projection, not a semantic step: nothing in this
 * file decides what a script means, and the compiler never reads a step.
 *
 * Two rules keep the mapping honest. A step shape the language cannot express is
 * refused with the operation named, rather than approximated, so a script either
 * runs with the meaning its author wrote or fails where the author can see it.
 * And a conversion to steps is allowed to return `undefined`: that is the
 * truthful answer for a program whose shape has no step representation.
 */

import type {
  BinaryOperator,
  Expression,
  FieldEntry,
  SemanticTargetRef,
  Statement,
} from "./compiler/ast.ts";
import { SYNTHETIC_RANGE } from "./compiler/ast.ts";
import type { ScriptProgram } from "./scriptProgram.ts";
import type { ExtensionText } from "./i18n.ts";
import type {
  ExtensionScriptStep,
  StepAssignmentValue,
  StepCondition,
  StepSchemaField,
  StepValue,
} from "./steps.ts";

/** Refuse one step because the program language has no shape for it. */
export class StepProgramRefused extends Error {
  /** The step operation that has no program shape. */
  readonly operation: string;

  constructor(operation: string, reason: string) {
    super(`Step "${operation}" cannot become a program: ${reason}`);
    this.name = "StepProgramRefused";
    this.operation = operation;
  }
}

/** Resolve one authored notice or label, so a program carries the text a user reads. */
export type StepTextResolver = (text: ExtensionText) => string;

const literal = (
  literalKind: "number" | "string" | "boolean" | "beat" | "numberList" | "entityId",
  value: number | string | boolean | readonly number[],
  entity?: "line" | "note" | "event",
): Expression => ({
  kind: "literal",
  literalKind,
  value,
  ...(entity ? { entity } : {}),
  range: SYNTHETIC_RANGE,
});

const identifier = (name: string): Expression => ({
  kind: "identifier",
  name,
  range: SYNTHETIC_RANGE,
});

const member = (receiver: Expression, name: string): Expression => ({
  kind: "member",
  receiver,
  name,
  range: SYNTHETIC_RANGE,
});

const method = (receiver: Expression, name: string, args: readonly Expression[]): Expression => ({
  kind: "method",
  receiver,
  method: name,
  args,
  range: SYNTHETIC_RANGE,
});

/** Read the array a control-flow condition counts, as an ordinary member access. */
function conditionArray(condition: StepCondition): Expression {
  return member(identifier(condition.source), condition.kind);
}

/** Turn the host's count condition into the program's own comparison. */
function conditionExpression(condition: StepCondition): Expression {
  const count = method(conditionArray(condition), "count", []);
  const operator = condition.operator;
  return {
    kind: "binary",
    operator,
    left: count,
    right: expressionOf(condition.value ?? 0, () => ""),
    range: SYNTHETIC_RANGE,
  };
}

/** Convert one authored value into a program expression. */
export function expressionOf(
  value: StepAssignmentValue,
  resolveText: StepTextResolver,
): Expression {
  if (typeof value === "string") {
    return literal("string", value);
  }
  if (typeof value === "boolean") {
    return literal("boolean", value);
  }
  if (typeof value === "number") {
    return literal("number", value);
  }
  if (Array.isArray(value)) {
    const numbers = value as readonly StepAssignmentValue[];
    if (numbers.every((item) => typeof item === "number")) {
      const channels = numbers as readonly number[];
      // A beat is stored as its integer triple; a colour as four channels the
      // host writes as a normalized hex string.
      if (channels.length === 3) {
        return literal("beat", [channels[0], channels[1], channels[2]]);
      }
      if (channels.length === 4) {
        return literal("string", hexColor(channels));
      }
      throw new StepProgramRefused("literal", "an array is a beat triple or a colour quadruple");
    }
    throw new StepProgramRefused("literal", "a nested array has no program shape");
  }
  const record = value as Record<string, unknown>;
  if (typeof record.expression === "string") {
    return { kind: "parameter", name: record.expression, range: SYNTHETIC_RANGE };
  }
  if (typeof record.parameter === "string") {
    return { kind: "parameter", name: record.parameter, range: SYNTHETIC_RANGE };
  }
  const kind = record.kind;
  switch (kind) {
    case "numberList":
      return literal("numberList", record.items as readonly number[]);
    case "selection":
      return identifier("selection");
    case "chart":
      if (
        record.judgeLine !== undefined ||
        record.layer !== undefined ||
        record.type !== undefined
      ) {
        throw new StepProgramRefused("chart", "the program language has no chart filters");
      }
      return identifier("chart");
    case "variable":
    case "identifier":
      return identifier(String(record.name));
    case "entityId": {
      const entity = record.entity;
      if (entity !== "lines" && entity !== "notes" && entity !== "events") {
        throw new StepProgramRefused("entityId", "the entity family is required");
      }
      return literal(
        "entityId",
        String(record.value ?? ""),
        entity === "lines" ? "line" : entity === "notes" ? "note" : "event",
      );
    }
    case "target": {
      const entity = record.entity;
      if (entity !== "line" && entity !== "note" && entity !== "event") {
        throw new StepProgramRefused("target", "the target entity family is required");
      }
      return {
        kind: "target",
        entity,
        target: record.target as SemanticTargetRef,
        range: SYNTHETIC_RANGE,
      };
    }
    case "binding":
      return identifier(String(record.name));
    case "object":
      throw new StepProgramRefused("object", "a stable object reference has no program shape");
    case "metadata":
      return identifier("metadata");
    case "trigger":
      return identifier("trigger");
    case "member":
      return member(
        expressionOf(record.receiver as StepAssignmentValue, resolveText),
        String(record.name),
      );
    case "index":
      return {
        kind: "index",
        receiver: expressionOf(record.receiver as StepAssignmentValue, resolveText),
        index: expressionOf(record.index as StepAssignmentValue, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "binary":
      return {
        kind: "binary",
        operator: record.operator as never,
        left: expressionOf(record.left as StepAssignmentValue, resolveText),
        right: expressionOf(record.right as StepAssignmentValue, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "unary":
      return {
        kind: "unary",
        operator: record.operator as never,
        operand: expressionOf(record.value as StepAssignmentValue, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "method": {
      const receiver = expressionOf(record.receiver as StepAssignmentValue, resolveText);
      const name = String(record.method);
      const explicitArgs = Array.isArray(record.args)
        ? (record.args as readonly StepAssignmentValue[]).map((arg) =>
            expressionOf(arg, resolveText),
          )
        : [];
      const args =
        explicitArgs.length === 0 && typeof record.field === "string" && record.field.trim()
          ? [literal("string", record.field)]
          : explicitArgs;
      // Collection aggregation names the member it reads through an explicit argument.
      return method(receiver, name, args);
    }
    case "conditional":
      return {
        kind: "conditional",
        condition: expressionOf(record.condition as StepAssignmentValue, resolveText),
        whenTrue: expressionOf(record.whenTrue as StepAssignmentValue, resolveText),
        whenFalse: expressionOf(record.whenFalse as StepAssignmentValue, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "beatOffset": {
      const base = expressionOf(record.value as StepAssignmentValue, resolveText);
      const numerator = Number(record.numerator);
      const denominator = record.denominator;
      if (denominator === "division") {
        const fraction: Expression = {
          kind: "binary",
          operator: "divide",
          left: literal("beat", [0, numerator, 1]),
          right: divisionExpression(),
          range: SYNTHETIC_RANGE,
        };
        return {
          kind: "binary",
          operator: "add",
          left: base,
          right: fraction,
          range: SYNTHETIC_RANGE,
        };
      }
      if (denominator === "lineCount") {
        const fraction: Expression = {
          kind: "binary",
          operator: "divide",
          left: literal("beat", [0, numerator, 1]),
          right: lineCountExpression(),
          range: SYNTHETIC_RANGE,
        };
        return {
          kind: "binary",
          operator: "add",
          left: base,
          right: fraction,
          range: SYNTHETIC_RANGE,
        };
      }
      const fraction: Expression = {
        kind: "binary",
        operator: "divide",
        left: literal("beat", [0, numerator, Number(denominator) || 1]),
        right: literal("number", 1),
        range: SYNTHETIC_RANGE,
      };
      return {
        kind: "binary",
        operator: "add",
        left: base,
        right: fraction,
        range: SYNTHETIC_RANGE,
      };
    }
    case "inlineVariable":
      return identifier(String(record.name));
    default:
      throw new StepProgramRefused("expression", `unknown value shape ${JSON.stringify(kind)}`);
  }
}

/** Read the current editor beat subdivision, guarding against zero. */
function divisionExpression(): Expression {
  return method(member(identifier("chart"), "division"), "max", [literal("number", 1)]);
}

/** Read the current chart line count, preserving the historical zero-line guard. */
function lineCountExpression(): Expression {
  return method(method(member(identifier("chart"), "lines"), "count", []), "max", [
    literal("number", 1),
  ]);
}

/** Render four colour channels as the normalized hex string the chart stores. */
function hexColor(channels: readonly number[]): string {
  const hex = channels
    .map((channel) =>
      Math.max(0, Math.min(255, Math.round(channel)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
  return `#${hex}`;
}

/** Convert one step list into program statements. */
export function statementsOf(
  steps: readonly ExtensionScriptStep[],
  resolveText: StepTextResolver,
): readonly Statement[] {
  return steps
    .filter((step) => step.op !== "procedure")
    .map((step) => statementOf(step, resolveText));
}

/** Convert one step into a program statement. */
export function statementOf(step: ExtensionScriptStep, resolveText: StepTextResolver): Statement {
  switch (step.op) {
    case "notice":
      return { op: "notice", message: resolveText(step.message), range: SYNTHETIC_RANGE };
    case "goto":
      return { op: "goto", target: step.target, range: SYNTHETIC_RANGE };
    case "procedure":
      throw new Error("Procedure declarations are not executable statements");
    case "assign":
      return {
        op: "assign",
        target: expressionOf(step.target, resolveText) as never,
        value: expressionOf(step.value, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "define":
      return {
        op: "define",
        name: step.name,
        value: expressionOf(step.value, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "set":
      return {
        op: "set",
        name: step.name,
        value: expressionOf(step.value, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "if":
      return {
        op: "if",
        condition:
          step.when === undefined
            ? conditionExpression(step.condition)
            : expressionOf(step.when, resolveText),
        then: statementsOf(step.then, resolveText),
        otherwise: step.else === undefined ? undefined : statementsOf(step.else, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "repeat":
      return {
        op: "repeat",
        count: expressionOf(step.count, resolveText),
        body: statementsOf(step.steps, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "forEach":
      return {
        op: "forEach",
        source: expressionOf(step.source, resolveText),
        binding: step.binding,
        body: statementsOf(step.steps, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "create":
      return {
        op: "create",
        object: step.object,
        binding: step.binding,
        fields: fieldsOf(step.fields, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "update":
      return {
        op: "update",
        object: step.object,
        id: expressionOf(step.id, resolveText),
        fields: fieldsOf(step.fields, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "delete":
      return {
        op: "delete",
        object: step.object,
        id: expressionOf(step.id, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "move":
      return {
        op: "move",
        object: step.object,
        id: expressionOf(step.id, resolveText),
        ...(step.lineId === undefined ? {} : { lineId: expressionOf(step.lineId, resolveText) }),
        ...(step.lineIndex === undefined
          ? {}
          : { lineIndex: expressionOf(step.lineIndex, resolveText) }),
        ...(step.eventType === undefined
          ? {}
          : { eventType: expressionOf(step.eventType, resolveText) }),
        ...(step.layer === undefined ? {} : { layer: expressionOf(step.layer, resolveText) }),
        ...(step.fields === undefined ? {} : { fields: fieldsOf(step.fields, resolveText) }),
        range: SYNTHETIC_RANGE,
      };
    case "clone":
      return {
        op: "clone",
        object: step.object,
        id: expressionOf(step.id, resolveText),
        ...(step.lineId === undefined ? {} : { lineId: expressionOf(step.lineId, resolveText) }),
        ...(step.lineIndex === undefined
          ? {}
          : { lineIndex: expressionOf(step.lineIndex, resolveText) }),
        ...(step.eventType === undefined
          ? {}
          : { eventType: expressionOf(step.eventType, resolveText) }),
        ...(step.layer === undefined ? {} : { layer: expressionOf(step.layer, resolveText) }),
        ...(step.fields === undefined ? {} : { fields: fieldsOf(step.fields, resolveText) }),
        ...(step.as === undefined ? {} : { as: step.as }),
        range: SYNTHETIC_RANGE,
      };
    case "setSelection":
      return {
        op: "setSelection",
        mode: step.mode,
        ...(step.target === undefined ? {} : { target: expressionOf(step.target, resolveText) }),
        ...(step.object === undefined ? {} : { object: step.object }),
        range: SYNTHETIC_RANGE,
      };
    case "switchLine":
      return {
        op: "switchLine",
        target: expressionOf(step.target, resolveText),
        range: SYNTHETIC_RANGE,
      };
    case "setBpm":
    case "timing":
      return {
        op: "setBpm",
        ...(step.action === undefined ? {} : { action: step.action }),
        startTime: expressionOf(step.startTime, resolveText),
        ...(step.bpm === undefined ? {} : { bpm: expressionOf(step.bpm, resolveText) }),
        range: SYNTHETIC_RANGE,
      };
    case "lineGroup":
      return {
        op: "lineGroup",
        action: step.action,
        group: expressionOf(step.group, resolveText),
        ...(step.lines === undefined ? {} : { lines: expressionOf(step.lines, resolveText) }),
        range: SYNTHETIC_RANGE,
      };
    case "marker":
      return {
        op: "marker",
        action: step.action,
        ...(step.id === undefined ? {} : { id: expressionOf(step.id, resolveText) }),
        ...(step.beat === undefined ? {} : { beat: expressionOf(step.beat, resolveText) }),
        ...(step.name === undefined ? {} : { name: expressionOf(step.name, resolveText) }),
        ...(step.color === undefined ? {} : { color: expressionOf(step.color, resolveText) }),
        ...(step.as === undefined ? {} : { as: step.as }),
        range: SYNTHETIC_RANGE,
      };
    case "batchEdit":
      return {
        op: "batchEdit",
        target: expressionOf(step.target, resolveText),
        recipe: step.recipe,
        range: SYNTHETIC_RANGE,
      };
    case "cloneEvents":
      return {
        op: "cloneEvents",
        target: expressionOf(step.target, resolveText),
        recipe: step.recipe,
        range: SYNTHETIC_RANGE,
      };
    case "shaderEvent":
    case "effect":
      return {
        op: step.op,
        action: step.action,
        ...(step.id === undefined ? {} : { id: expressionOf(step.id, resolveText) }),
        ...(step.shader === undefined ? {} : { shader: expressionOf(step.shader, resolveText) }),
        ...(step.line === undefined ? {} : { line: expressionOf(step.line, resolveText) }),
        ...(step.startTime === undefined
          ? {}
          : { startTime: expressionOf(step.startTime, resolveText) }),
        ...(step.endTime === undefined ? {} : { endTime: expressionOf(step.endTime, resolveText) }),
        ...(step.global === undefined ? {} : { global: expressionOf(step.global, resolveText) }),
        ...(step.order === undefined ? {} : { order: expressionOf(step.order, resolveText) }),
        ...(step.vars === undefined ? {} : { vars: fieldsOf(step.vars, resolveText) }),
        ...(step.as === undefined ? {} : { as: step.as }),
        range: SYNTHETIC_RANGE,
      };
    case "blockArea":
      return {
        op: "blockArea",
        action: step.action,
        ...(step.target === undefined ? {} : { target: expressionOf(step.target, resolveText) }),
        ...(step.fields === undefined ? {} : { fields: fieldsOf(step.fields, resolveText) }),
        ...(step.startTime === undefined
          ? {}
          : { startTime: expressionOf(step.startTime, resolveText) }),
        ...(step.endTime === undefined ? {} : { endTime: expressionOf(step.endTime, resolveText) }),
        ...(step.readyFlash === undefined
          ? {}
          : { readyFlash: expressionOf(step.readyFlash, resolveText) }),
        ...(step.readyFlashBeats === undefined
          ? {}
          : { readyFlashBeats: expressionOf(step.readyFlashBeats, resolveText) }),
        ...(step.replace === undefined ? {} : { replace: expressionOf(step.replace, resolveText) }),
        ...(step.track === undefined ? {} : { track: expressionOf(step.track, resolveText) }),
        ...(step.mode === undefined ? {} : { mode: expressionOf(step.mode, resolveText) }),
        ...(step.startValue === undefined
          ? {}
          : { startValue: expressionOf(step.startValue, resolveText) }),
        ...(step.endValue === undefined
          ? {}
          : { endValue: expressionOf(step.endValue, resolveText) }),
        ...(step.easingType === undefined
          ? {}
          : { easingType: expressionOf(step.easingType, resolveText) }),
        ...(step.as === undefined ? {} : { as: step.as }),
        range: SYNTHETIC_RANGE,
      };
    default:
      throw new StepProgramRefused("step", "unknown step operation");
  }
}

/** Convert one filled record into program fields. */
function fieldsOf(
  fields: readonly StepSchemaField[],
  resolveText: StepTextResolver,
): readonly FieldEntry[] {
  return fields.map((entry) => ({
    field: entry.field,
    value: expressionOf(entry.value, resolveText),
    range: SYNTHETIC_RANGE,
  }));
}

/** Build the program a step list describes, resolving any authored text. */
export function programFromSteps(
  steps: readonly ExtensionScriptStep[],
  options: {
    readonly name?: string;
    readonly source?: string;
    readonly resolveText?: StepTextResolver;
  } = {},
): ScriptProgram {
  const resolveText =
    options.resolveText ?? ((text) => (typeof text === "string" ? text : text.key));
  const procedures = steps.flatMap((step) =>
    step.op === "procedure"
      ? [
          {
            id: step.id,
            name: step.name,
            statements: statementsOf(step.steps, resolveText),
          },
        ]
      : [],
  );
  return Object.freeze({
    source: options.source ?? "",
    statements: statementsOf(steps, resolveText),
    ...(procedures.length > 0 ? { procedures: Object.freeze(procedures) } : {}),
  });
}

/** The step vocabulary a program uses, or undefined when the editor cannot show it. */
export function stepsFromProgram(
  program: ScriptProgram,
): readonly ExtensionScriptStep[] | undefined {
  try {
    return [
      ...program.statements.map((statement) => stepOf(statement)),
      ...(program.procedures ?? []).map((procedure) => ({
        op: "procedure" as const,
        id: procedure.id,
        name: procedure.name ?? procedure.id,
        steps: procedure.statements.map((statement) => stepOf(statement)),
      })),
    ];
  } catch {
    return undefined;
  }
}

/** Convert one program statement back into the editor's vocabulary. */
function stepOf(statement: Statement): ExtensionScriptStep {
  switch (statement.op) {
    case "notice":
      return { op: "notice", message: statement.message };
    case "goto":
      return { op: "goto", target: statement.target };
    case "assign": {
      const target = valueOf(statement.target as Expression) as { readonly kind?: string };
      if (target.kind !== "member" && target.kind !== "index") {
        throw new Error("not a writable step target");
      }
      return {
        op: "assign",
        target,
        value: valueOf(statement.value),
      } as ExtensionScriptStep;
    }
    case "define":
      return { op: "define", name: statement.name, value: valueOf(statement.value) };
    case "set":
      return { op: "set", name: statement.name, value: valueOf(statement.value) };
    case "if":
      return {
        op: "if",
        ...stepConditionOf(statement.condition),
        then: statement.then.map(stepOf),
        ...(statement.otherwise === undefined ? {} : { else: statement.otherwise.map(stepOf) }),
      };
    case "repeat":
      return {
        op: "repeat",
        count: valueOf(statement.count) as StepValue,
        steps: statement.body.map(stepOf),
      };
    case "forEach":
      return {
        op: "forEach",
        source: valueOf(statement.source),
        binding: statement.binding,
        steps: statement.body.map(stepOf),
      };
    case "create":
      return {
        op: "create",
        object: statement.object,
        binding: statement.binding,
        fields: statement.fields.map(stepFieldOf),
      };
    case "update":
      return {
        op: "update",
        object: statement.object,
        id: valueOf(statement.id),
        fields: statement.fields.map(stepFieldOf),
      };
    case "delete":
      return {
        op: "delete",
        object: statement.object,
        id: valueOf(statement.id),
      };
    case "move":
      return {
        op: "move",
        object: statement.object,
        id: valueOf(statement.id),
        ...(statement.lineId === undefined ? {} : { lineId: valueOf(statement.lineId) }),
        ...(statement.lineIndex === undefined ? {} : { lineIndex: valueOf(statement.lineIndex) }),
        ...(statement.eventType === undefined ? {} : { eventType: valueOf(statement.eventType) }),
        ...(statement.layer === undefined ? {} : { layer: valueOf(statement.layer) }),
        ...(statement.fields === undefined ? {} : { fields: statement.fields.map(stepFieldOf) }),
      };
    case "clone":
      return {
        op: "clone",
        object: statement.object,
        id: valueOf(statement.id),
        ...(statement.lineId === undefined ? {} : { lineId: valueOf(statement.lineId) }),
        ...(statement.lineIndex === undefined ? {} : { lineIndex: valueOf(statement.lineIndex) }),
        ...(statement.eventType === undefined ? {} : { eventType: valueOf(statement.eventType) }),
        ...(statement.layer === undefined ? {} : { layer: valueOf(statement.layer) }),
        ...(statement.fields === undefined ? {} : { fields: statement.fields.map(stepFieldOf) }),
        ...(statement.as === undefined ? {} : { as: statement.as }),
      };
    case "setSelection":
      return {
        op: "setSelection",
        mode: statement.mode,
        ...(statement.target === undefined ? {} : { target: valueOf(statement.target) }),
        ...(statement.object === undefined ? {} : { object: statement.object }),
      };
    case "switchLine":
      return {
        op: "switchLine",
        target: valueOf(statement.target),
      };
    case "setBpm":
      return {
        op: "setBpm",
        ...(statement.action === undefined ? {} : { action: statement.action }),
        startTime: valueOf(statement.startTime),
        ...(statement.bpm === undefined ? {} : { bpm: valueOf(statement.bpm) }),
      };
    case "lineGroup":
      return {
        op: "lineGroup",
        action: statement.action,
        group: valueOf(statement.group),
        ...(statement.lines === undefined ? {} : { lines: valueOf(statement.lines) }),
      };
    case "marker":
      return {
        op: "marker",
        action: statement.action,
        ...(statement.id === undefined ? {} : { id: valueOf(statement.id) }),
        ...(statement.beat === undefined ? {} : { beat: valueOf(statement.beat) }),
        ...(statement.name === undefined ? {} : { name: valueOf(statement.name) }),
        ...(statement.color === undefined ? {} : { color: valueOf(statement.color) }),
        ...(statement.as === undefined ? {} : { as: statement.as }),
      };
    case "batchEdit":
      return {
        op: "batchEdit",
        target: valueOf(statement.target),
        recipe: statement.recipe,
      };
    case "cloneEvents":
      return {
        op: "cloneEvents",
        target: valueOf(statement.target),
        recipe: statement.recipe,
      };
    case "shaderEvent":
    case "effect":
      return {
        op: statement.op,
        action: statement.action,
        ...(statement.id === undefined ? {} : { id: valueOf(statement.id) }),
        ...(statement.shader === undefined ? {} : { shader: valueOf(statement.shader) }),
        ...(statement.line === undefined ? {} : { line: valueOf(statement.line) }),
        ...(statement.startTime === undefined ? {} : { startTime: valueOf(statement.startTime) }),
        ...(statement.endTime === undefined ? {} : { endTime: valueOf(statement.endTime) }),
        ...(statement.global === undefined ? {} : { global: valueOf(statement.global) }),
        ...(statement.order === undefined ? {} : { order: valueOf(statement.order) }),
        ...(statement.vars === undefined ? {} : { vars: statement.vars.map(stepFieldOf) }),
        ...(statement.as === undefined ? {} : { as: statement.as }),
      };
    case "blockArea":
      return {
        op: "blockArea",
        action: statement.action,
        ...(statement.target === undefined ? {} : { target: valueOf(statement.target) }),
        ...(statement.fields === undefined ? {} : { fields: statement.fields.map(stepFieldOf) }),
        ...(statement.startTime === undefined ? {} : { startTime: valueOf(statement.startTime) }),
        ...(statement.endTime === undefined ? {} : { endTime: valueOf(statement.endTime) }),
        ...(statement.readyFlash === undefined
          ? {}
          : { readyFlash: valueOf(statement.readyFlash) }),
        ...(statement.readyFlashBeats === undefined
          ? {}
          : { readyFlashBeats: valueOf(statement.readyFlashBeats) }),
        ...(statement.replace === undefined ? {} : { replace: valueOf(statement.replace) }),
        ...(statement.track === undefined ? {} : { track: valueOf(statement.track) }),
        ...(statement.mode === undefined ? {} : { mode: valueOf(statement.mode) }),
        ...(statement.startValue === undefined
          ? {}
          : { startValue: valueOf(statement.startValue) }),
        ...(statement.endValue === undefined ? {} : { endValue: valueOf(statement.endValue) }),
        ...(statement.easingType === undefined
          ? {}
          : { easingType: valueOf(statement.easingType) }),
        ...(statement.as === undefined ? {} : { as: statement.as }),
      };
  }
}

/** Convert one program field back into an editor field. */
function stepFieldOf(entry: FieldEntry): StepSchemaField {
  return { field: entry.field, value: valueOf(entry.value) };
}

/** Recover the host count condition from the comparison the program spells. */
/** Preserve general boolean expressions that cannot be represented by the shorthand form. */
function stepConditionOf(
  condition: Expression,
): Pick<Extract<ExtensionScriptStep, { op: "if" }>, "condition" | "when"> {
  try {
    return { condition: conditionOf(condition) };
  } catch {
    return {
      condition: {
        source: "selection",
        kind: "notes",
        test: "count",
        operator: "greater",
        value: 0,
      },
      when: valueOf(condition),
    };
  }
}

/** Invert a relational operator when flipping `threshold <op> count()` into `count() <op'> threshold`. */
function flipComparisonOperator(operator: BinaryOperator): BinaryOperator {
  switch (operator) {
    case "less":
      return "greater";
    case "lessOrEqual":
      return "greaterOrEqual";
    case "greater":
      return "less";
    case "greaterOrEqual":
      return "lessOrEqual";
    default:
      return operator;
  }
}

function conditionOf(condition: Expression): StepCondition {
  if (condition.kind === "binary") {
    const leftCounted = countedArray(condition.left);
    const rightCounted = leftCounted === undefined ? countedArray(condition.right) : undefined;
    const counted = leftCounted ?? rightCounted;
    const other = leftCounted === undefined ? condition.left : condition.right;
    if (counted !== undefined) {
      const operator =
        rightCounted !== undefined
          ? flipComparisonOperator(condition.operator)
          : condition.operator;
      const threshold = valueOf(other);
      if (operator === "greater" && threshold === 0) {
        return counted;
      }
      if (operator === "equal" && threshold === 0) {
        return { ...counted, test: "count", operator: "equal", value: 0 };
      }
      if (operator === "and" || operator === "or") {
        throw new Error("a logical operator has no count comparison");
      }
      return {
        ...counted,
        test: "count",
        operator,
        value: threshold,
      };
    }
  }
  throw new Error("the editor has no control for this condition");
}

/** Read `selection.notes.count()` back into the array a condition counts. */
function countedArray(expression: Expression): StepCondition | undefined {
  if (expression.kind !== "method" || expression.method !== "count") {
    return undefined;
  }
  const receiver = expression.receiver;
  if (receiver.kind !== "member") {
    return undefined;
  }
  const source = receiver.receiver;
  if (source.kind !== "identifier" || (source.name !== "selection" && source.name !== "chart")) {
    return undefined;
  }
  if (receiver.name !== "lines" && receiver.name !== "notes" && receiver.name !== "events") {
    return undefined;
  }
  return {
    source: source.name,
    kind: receiver.name,
    test: "count",
    operator: "greater",
    value: 0,
  };
}

/** Convert one program expression back into an editor value. */
function valueOf(expression: Expression): StepAssignmentValue {
  switch (expression.kind) {
    case "literal":
      if (expression.literalKind === "entityId") {
        const entity = expression.entity;
        return {
          kind: "entityId",
          entity: entity === "line" ? "lines" : entity === "note" ? "notes" : "events",
          value: String(expression.value),
        };
      }
      return literalValueOf(expression.literalKind, expression.value);
    case "target":
      return {
        kind: "target",
        entity: expression.entity,
        target: expression.target,
      } as StepAssignmentValue;
    case "parameter":
      return { expression: expression.name };
    case "identifier":
      if (expression.name === "selection") {
        return { kind: "selection" } as StepAssignmentValue;
      }
      if (expression.name === "chart") {
        return { kind: "chart" } as StepAssignmentValue;
      }
      if (expression.name === "metadata") {
        return { kind: "metadata" } as StepAssignmentValue;
      }
      if (expression.name === "trigger") {
        return { kind: "trigger" } as StepAssignmentValue;
      }
      return { kind: "variable", name: expression.name } as StepAssignmentValue;
    case "member":
      return {
        kind: "member",
        receiver: valueOf(expression.receiver),
        name: expression.name,
      } as StepAssignmentValue;
    case "index":
      return {
        kind: "index",
        receiver: valueOf(expression.receiver),
        index: valueOf(expression.index),
      } as StepAssignmentValue;
    case "binary": {
      const beatOffset = beatOffsetValueOf(expression);
      if (beatOffset !== undefined) {
        return beatOffset;
      }
      return {
        kind: "binary",
        operator: expression.operator,
        left: valueOf(expression.left),
        right: valueOf(expression.right),
      } as StepAssignmentValue;
    }
    case "unary":
      return {
        kind: "unary",
        operator: expression.operator,
        value: valueOf(expression.operand),
      } as StepAssignmentValue;
    case "method":
      return {
        kind: "method",
        method: expression.method,
        receiver: valueOf(expression.receiver),
        ...(expression.args.length === 0
          ? {}
          : { args: expression.args.map((argument) => valueOf(argument)) }),
      } as StepAssignmentValue;
    case "conditional":
      return {
        kind: "conditional",
        condition: valueOf(expression.condition),
        whenTrue: valueOf(expression.whenTrue),
        whenFalse: valueOf(expression.whenFalse),
      } as StepAssignmentValue;
  }
}

/** Recover the authored Step value represented by a beatOffset binary fraction. */
function beatOffsetValueOf(
  expression: Extract<Expression, { kind: "binary" }>,
): StepAssignmentValue | undefined {
  if (expression.operator !== "add" || expression.right.kind !== "binary") {
    return undefined;
  }
  const fraction = expression.right;
  const offsetBeat = fraction.left.kind === "literal" ? fraction.left.value : undefined;
  if (
    fraction.operator !== "divide" ||
    fraction.left.kind !== "literal" ||
    fraction.left.literalKind !== "beat" ||
    !Array.isArray(offsetBeat) ||
    offsetBeat.length !== 3 ||
    offsetBeat[0] !== 0
  ) {
    return undefined;
  }
  if (
    fraction.right.kind === "literal" &&
    fraction.right.literalKind === "number" &&
    fraction.right.value === 1
  ) {
    return {
      kind: "beatOffset",
      value: valueOf(expression.left),
      numerator: offsetBeat[1],
      denominator: offsetBeat[2],
    };
  }
  if (
    offsetBeat[2] === 1 &&
    fraction.right.kind === "method" &&
    fraction.right.method === "max" &&
    fraction.right.args.length === 1 &&
    fraction.right.args[0]?.kind === "literal" &&
    fraction.right.args[0].literalKind === "number" &&
    fraction.right.args[0].value === 1 &&
    fraction.right.receiver.kind === "member" &&
    fraction.right.receiver.name === "division" &&
    fraction.right.receiver.receiver.kind === "identifier" &&
    fraction.right.receiver.receiver.name === "chart"
  ) {
    return {
      kind: "beatOffset",
      value: valueOf(expression.left),
      numerator: offsetBeat[1],
      denominator: "division",
    };
  }
  if (
    offsetBeat[2] === 1 &&
    fraction.right.kind === "method" &&
    fraction.right.method === "max" &&
    fraction.right.args.length === 1 &&
    fraction.right.args[0]?.kind === "literal" &&
    fraction.right.args[0].literalKind === "number" &&
    fraction.right.args[0].value === 1 &&
    fraction.right.receiver.kind === "method" &&
    fraction.right.receiver.method === "count" &&
    fraction.right.receiver.args.length === 0 &&
    fraction.right.receiver.receiver.kind === "member" &&
    fraction.right.receiver.receiver.name === "lines" &&
    fraction.right.receiver.receiver.receiver.kind === "identifier" &&
    fraction.right.receiver.receiver.receiver.name === "chart"
  ) {
    return {
      kind: "beatOffset",
      value: valueOf(expression.left),
      numerator: offsetBeat[1],
      denominator: "lineCount",
    };
  }
  return undefined;
}

/** Recover the authored value for one literal, keeping beats and colours in their editor form. */
function literalValueOf(
  literalKind: "number" | "string" | "boolean" | "beat" | "numberList",
  value: number | string | boolean | readonly number[],
): StepAssignmentValue {
  if (literalKind === "numberList" && typeof value === "object") {
    return { kind: "numberList", items: [...value] };
  }
  if (typeof value === "object") {
    return [value[0], value[1], value[2]] as unknown as StepAssignmentValue;
  }
  return value;
}
