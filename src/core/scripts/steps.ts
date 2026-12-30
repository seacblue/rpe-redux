/** Core script step vocabulary shared by adapters and editors.
 * The editor's step vocabulary, and the analysis the block editor shows live.
 *
 * A step is what the editor authors; a program is what runs. `stepProgram.ts`
 * projects one onto the other and the compiler decides meaning, so nothing here
 * plans a script, executes one, or touches the document. What remains is the type
 * vocabulary plus the per-expression analysis the editor needs to colour a field,
 * name a loop binding, and point at an invalid reference.
 */
/* eslint-disable max-lines -- the step vocabulary and its per-expression analysis share one table. */
import { isChartObjectId, type ChartObjectId } from "../global/chart/identity.ts";
import { extendFields } from "../global/chart/extendFields.ts";
import { isBeat } from "../global/chart/timing/beat.ts";
import type { ExtensionText } from "./i18n.ts";
import type { ExtensionCapability } from "./capabilities.ts";
import { formulaMathArity, isFormulaMath } from "./formulaMath.ts";
import { isRecord } from "../utils/guards.ts";
import type { BatchEditRecipe, CloneParameters } from "../edit/multiEdit/parameters.ts";
import {
  expressionRegistry,
  type ExpressionRegistrationRef,
  type ExpressionValueType,
} from "./expressionRegistry.ts";

/** The deepest control-flow nesting the editor accepts, matching the runtime's bound. */
const MAX_CONTROL_DEPTH = 16;

/** A parameter reference is resolved to a validated script parameter, never evaluated as code. */
export interface StepParameterReference {
  readonly expression: string;
}

/** A more explicit spelling accepted for the same parameter-only reference. */
export interface StepNamedParameterReference {
  readonly parameter: string;
}

/** A nested object of step values. */
export interface StepRecord {
  readonly [key: string]: StepValue;
}

/** A literal or parameter reference; arrays and records recurse. */
export type StepValue =
  | string
  | number
  | boolean
  | StepParameterReference
  | StepNamedParameterReference
  | readonly StepValue[]
  | StepRecord;

import type {
  BlockAreaAction,
  BpmAction,
  LineGroupAction,
  MarkerAction,
  SelectionMutationMode,
  SemanticTargetRef,
  ShaderEffectAction,
} from "./compiler/ast.ts";

/** A host-supplied UUID whose entity family is fixed at compile time. */
export interface StepEntityIdExpression {
  readonly kind: "entityId";
  readonly entity: "lines" | "notes" | "events";
  readonly value: string;
}

/** A portable semantic entity target reference persisted without transient UUIDs. */
export interface StepTargetExpression {
  readonly kind: "target";
  readonly entity: "line" | "note" | "event";
  readonly target: SemanticTargetRef;
}

/** A loop binding that can be used as an expression receiver. */
export interface StepBindingExpression {
  readonly kind: "binding";
  readonly name: string;
  readonly object: "lines" | "notes" | "events";
}

/** A stable chart object that can be used as an expression receiver. */
export interface StepObjectExpression {
  readonly kind: "object";
  readonly object: "lines" | "notes" | "events";
  readonly id: ChartObjectId;
}

/** The chart metadata record used as an expression receiver. */
export interface StepMetadataExpression {
  readonly kind: "metadata";
}

/** The host-provided read-only trigger invocation context. */
export interface StepTriggerExpression {
  readonly kind: "trigger";
}

/** The host-provided selection context whose properties expose typed arrays. */
export interface StepSelectionExpression {
  readonly kind: "selection";
}

/** The host-provided chart context whose properties expose typed arrays. */
export interface StepChartExpression {
  readonly kind: "chart";
  /** Optional chart filters retained by the chart context, not by the property name. */
  readonly judgeLine?: StepAssignmentValue;
  readonly layer?: StepAssignmentValue;
  readonly type?: number | string;
}

/** Read a lexical name as a canonical expression receiver. */
export interface StepIdentifierExpression {
  readonly kind: "identifier";
  readonly name: string;
}

/** Read or write one named member on a value, object, or collection. */
export interface StepMemberExpression {
  readonly kind: "member";
  readonly receiver: StepAssignmentValue;
  readonly name: string;
  /** Optional Extension field identity for this member. */
  readonly extension?: ExpressionRegistrationRef;
}

/** Read or write one indexed item on a stable value or member path. */
export interface StepIndexExpression {
  readonly kind: "index";
  readonly receiver: StepAssignmentValue;
  readonly index: StepAssignmentValue;
}

/** Operators implemented by the host expression evaluator. */
export type StepBinaryOperator =
  | "add"
  | "subtract"
  | "multiply"
  | "divide"
  | "modulo"
  | "equal"
  | "notEqual"
  | "less"
  | "lessOrEqual"
  | "greater"
  | "greaterOrEqual"
  | "and"
  | "or";

/** A binary expression whose operands are evaluated by the host. */
export interface StepBinaryExpression {
  readonly kind: "binary";
  readonly operator: StepBinaryOperator;
  readonly left: StepAssignmentValue;
  readonly right: StepAssignmentValue;
}

/** Numeric and boolean unary operators implemented by the host expression evaluator. */
export type StepUnaryOperator = "negate" | "not";

/** A unary expression whose operand is evaluated by the host. */
export interface StepUnaryExpression {
  readonly kind: "unary";
  readonly operator: StepUnaryOperator;
  readonly value: StepAssignmentValue;
}

/** Built-in method names understood by the host expression evaluator. */
export type StepBuiltinMethodName =
  | "count"
  | "min"
  | "max"
  | "sum"
  | "clamp"
  | "lerp"
  | "concat"
  | "toUpperCase"
  | "toLowerCase"
  | "trim"
  | "includes"
  | "startsWith"
  | "endsWith"
  | "slice"
  | "replace"
  | "isNumber";

/** Apply a method to an expression receiver. */
export interface StepMethodExpression {
  readonly kind: "method";
  readonly method: string;
  /** The value on which the method is invoked. */
  readonly receiver: StepAssignmentValue;
  /** Arguments for scalar methods and the optional aggregation field name. */
  readonly args?: readonly StepAssignmentValue[];
  /** Optional Extension method identity; absent for built-in collection methods. */
  readonly extension?: ExpressionRegistrationRef;
}

/** A host- or Extension-provided inline value inferred at compile time. */
export interface StepInlineVariableExpression {
  readonly kind: "inlineVariable";
  readonly name: string;
  readonly extension: ExpressionRegistrationRef;
}

/** Select one of two values using a boolean expression. */
export interface StepConditionalExpression {
  readonly kind: "conditional";
  readonly condition: StepAssignmentValue;
  readonly whenTrue: StepAssignmentValue;
  readonly whenFalse: StepAssignmentValue;
}

/** Add a beat fraction to a chart time using a fixed denominator, editor division, or line count. */
export interface StepBeatOffsetExpression {
  readonly kind: "beatOffset";
  readonly value: StepAssignmentValue;
  readonly numerator: number;
  readonly denominator: number | "lineCount" | "division";
}

/** Read a named value from the current declarative variable scope. */
export interface StepVariableExpression {
  readonly kind: "variable";
  readonly name: string;
}

/** The non-evaluating expression vocabulary accepted by an assignment step. */
export type StepExpression =
  | StepBindingExpression
  | StepEntityIdExpression
  | StepTargetExpression
  | StepObjectExpression
  | StepMetadataExpression
  | StepTriggerExpression
  | StepSelectionExpression
  | StepChartExpression
  | StepIdentifierExpression
  | StepMemberExpression
  | StepIndexExpression
  | StepBinaryExpression
  | StepUnaryExpression
  | StepMethodExpression
  | StepInlineVariableExpression
  | StepConditionalExpression
  | StepBeatOffsetExpression
  | StepVariableExpression;

/** A literal, parameter reference, or bounded field expression. */
export type StepAssignmentValue = StepValue | StepExpression;

/** Return the value on which a method operates. */
export function stepMethodReceiver(value: StepMethodExpression): StepAssignmentValue | undefined {
  return value.receiver;
}

/** Return whether a built-in method is implemented for scalar strings. */
export function isStepStringMethod(
  value: string,
): value is Exclude<StepBuiltinMethodName, "count" | "min" | "max" | "sum" | "isNumber"> {
  return [
    "concat",
    "toUpperCase",
    "toLowerCase",
    "trim",
    "includes",
    "startsWith",
    "endsWith",
    "slice",
    "replace",
  ].includes(value as Exclude<StepBuiltinMethodName, "count" | "min" | "max" | "sum" | "isNumber">);
}

/** Return whether a built-in method is implemented for chart-object arrays. */
export function isStepCollectionMethod(value: string): value is "count" | "min" | "max" | "sum" {
  return ["count", "min", "max", "sum"].includes(value);
}

/** Return whether a built-in method is a receiver-type predicate. */
function isStepTypePredicateMethod(value: string): value is "isNumber" {
  return value === "isNumber";
}

/** The chart-object element families supported by array-producing expressions. */
export type StepArrayElement = "lines" | "notes" | "events";

/** The scalar names understood by the declarative expression type system. */
export type StepPrimitiveName =
  "number" | "string" | "boolean" | "beat" | "color" | "enum" | "value";

/** A scalar value type with one stable discriminant and one concrete name. */
export interface StepPrimitiveType {
  readonly kind: "primitive";
  readonly name: StepPrimitiveName;
}

/** A value whose type cannot be inferred statically. */
export interface StepUnknownType {
  readonly kind: "unknown";
}

/** A value explicitly allowed to remain dynamic. */
export interface StepAnyType {
  readonly kind: "any";
}

/** The one static representation used for every array, optionally with a known element family. */
export interface StepArrayType {
  readonly kind: "array";
  readonly element?: StepArrayElement;
  readonly numeric?: true;
}

/** A host object type that can expose typed properties through member access. */
export interface StepObjectType {
  readonly kind: "object";
  readonly name:
    "selection" | "chart" | "metadata" | "trigger" | "lines" | "notes" | "events" | "value";
}

/** The compile-time value family used to validate expressions. */
export type StepValueType =
  StepPrimitiveType | StepUnknownType | StepAnyType | StepArrayType | StepObjectType;

/** The static type a script slot requires from an expression. */
export type StepValueExpectation = StepPrimitiveType | StepAnyType | StepArrayType | StepObjectType;

/** Construct one scalar Step type without repeating its discriminant at call sites. */
export function stepPrimitiveType(name: StepPrimitiveName): StepPrimitiveType {
  return { kind: "primitive", name };
}

/** Return whether a static Step type is the unknown type. */
export function isUnknownStepValueType(type: StepValueType): type is StepUnknownType {
  return type.kind === "unknown";
}

/** Return whether a statically inferred value is an array, optionally typed by element object. */
export function isArrayStepValueType(type: StepValueType): type is StepArrayType {
  return typeof type === "object" && type.kind === "array";
}

/** Return the known chart-object element family carried by an array type. */
export function stepArrayElement(type: StepValueType): StepArrayElement | undefined {
  return isArrayStepValueType(type) ? type.element : undefined;
}

/** Return whether an inferred expression type is accepted by a slot expectation. */
export function stepValueTypeMatches(
  actual: StepValueType,
  expected: StepValueExpectation,
): boolean {
  if (expected.kind === "any" || isUnknownStepValueType(actual) || actual.kind === "any") {
    return true;
  }
  if (expected.kind === "array") {
    return (
      isArrayStepValueType(actual) &&
      (expected.element === undefined || expected.element === stepArrayElement(actual))
    );
  }
  if (expected.kind === "object") {
    return actual.kind === "object" && actual.name === expected.name;
  }
  if (expected.kind !== "primitive") {
    return false;
  }
  if (expected.name === "value") {
    return true;
  }
  if (expected.name === "number") {
    return (
      actual.kind === "primitive" &&
      (actual.name === "number" ||
        actual.name === "string" ||
        actual.name === "boolean" ||
        actual.name === "value")
    );
  }
  if (expected.name === "beat") {
    return (
      actual.kind === "primitive" &&
      (actual.name === "beat" ||
        actual.name === "number" ||
        actual.name === "string" ||
        actual.name === "value")
    );
  }
  if (expected.name === "enum") {
    return actual.kind === "primitive" && (actual.name === "string" || actual.name === "number");
  }
  if (expected.name === "color") {
    return actual.kind === "primitive" && (actual.name === "string" || actual.name === "value");
  }
  return actual.kind === "primitive" && actual.name === expected.name;
}

/** Convert a concrete inferred type into the expectation used by a writable slot. */
export function stepValueExpectationForType(type: StepValueType): StepValueExpectation | undefined {
  if (isArrayStepValueType(type)) {
    return type;
  }
  return type.kind === "primitive" || type.kind === "any" || type.kind === "object"
    ? type
    : undefined;
}

/** Convert an optional declared type into the expectation used by variable writes. */
function stepValueExpectationForDeclaredType(
  type: StepValueType | undefined,
): StepValueExpectation | undefined {
  return type === undefined ? undefined : stepValueExpectationForType(type);
}

/** Return a compact diagnostic name for a slot expectation. */
export function stepValueExpectationName(expected: StepValueExpectation): string {
  if (expected.kind === "primitive") {
    return expected.name;
  }
  if (expected.kind === "any") {
    return "any";
  }
  if (expected.kind === "object") {
    return expected.name;
  }
  return expected.element === undefined ? "array" : `${expected.element} array`;
}

/** Public note and event fields that an assignment block may write. */
export const ASSIGNABLE_STEP_FIELDS = Object.freeze({
  notes: Object.freeze([
    "lineId",
    "lineIndex",
    "positionX",
    "above",
    "type",
    "isFake",
    "speed",
    "size",
    "yOffset",
    "visibleTime",
    "alpha",
    "color",
    "hitSound",
    "startTime",
    "endTime",
  ]),
  events: Object.freeze([
    "lineId",
    "lineIndex",
    "eventType",
    "layer",
    "start",
    "end",
    "startTime",
    "endTime",
    "easingType",
    "easingLeft",
    "easingRight",
    "bezier",
    "bezierPoints",
    "linkgroup",
    "inst",
    "font",
  ]),
} as const);

/** Whether a member name is a built-in writable field or a live extendFields registration. */
export function isKnownStepAssignmentField(
  object: "lines" | "notes" | "events",
  name: string,
): boolean {
  const objectKind = object === "notes" ? "note" : object === "events" ? "event" : "judgeLine";
  if (extendFields.findByField(name, objectKind) !== null) {
    return true;
  }
  return object === "lines" || (ASSIGNABLE_STEP_FIELDS[object] as readonly string[]).includes(name);
}

/** The conservative value family used by the execution-side assignment fallback. */
export type StepFieldValueKind = "number" | "beat" | "value";

/** Field families that can be known before looking at a particular chart object. */
export const ASSIGNABLE_STEP_FIELD_TYPES = Object.freeze({
  notes: Object.freeze({
    lineId: "value",
    lineIndex: "number",
    positionX: "number",
    above: "number",
    type: "number",
    isFake: "number",
    speed: "number",
    size: "number",
    yOffset: "number",
    visibleTime: "number",
    alpha: "number",
    color: "value",
    hitSound: "value",
    startTime: "beat",
    endTime: "beat",
  }),
  events: Object.freeze({
    lineId: "value",
    lineIndex: "number",
    eventType: "value",
    layer: "value",
    start: "value",
    end: "value",
    startTime: "beat",
    endTime: "beat",
    easingType: "number",
    easingLeft: "number",
    easingRight: "number",
    bezier: "value",
    bezierPoints: "value",
    linkgroup: "number",
    inst: "number",
    font: "value",
  }),
} as const satisfies Record<"notes" | "events", Record<string, StepFieldValueKind>>);

function registeredValueType(
  valueType: ExpressionValueType,
  collectionObject: "lines" | "notes" | "events" | undefined,
): StepValueType {
  if (valueType === "array" || valueType === "collection") {
    return collectionObject === undefined
      ? { kind: "unknown" }
      : { kind: "array", element: collectionObject };
  }
  return stepPrimitiveType(valueType);
}

/** Infer the value family of one built-in field on a chart object. */
function builtInFieldValueType(object: "lines" | "notes" | "events", field: string): StepValueType {
  if (object === "lines") {
    if (field === "notes") {
      return { kind: "array", element: "notes" };
    }
    if (field === "events") {
      return { kind: "array", element: "events" };
    }
    if (
      field === "index" ||
      field === "Group" ||
      field === "bpmfactor" ||
      field === "bpmFactor" ||
      field === "father" ||
      field === "isCover" ||
      field === "zOrder" ||
      field === "width" ||
      field === "height" ||
      field === "alpha" ||
      field === "angle" ||
      field === "speed"
    ) {
      return stepPrimitiveType("number");
    }
    if (field === "Name" || field === "name" || field === "Texture" || field === "attachUI") {
      return stepPrimitiveType("string");
    }
    if (field === "rotateWithFather" || field === "isGif") {
      return stepPrimitiveType("boolean");
    }
    if (field === "anchor") {
      return { kind: "array", numeric: true };
    }
    return stepPrimitiveType("value");
  }
  const fieldTypes = ASSIGNABLE_STEP_FIELD_TYPES[object];
  return stepPrimitiveType(
    (fieldTypes[field as keyof typeof fieldTypes] as StepFieldValueKind | undefined) ?? "value",
  );
}

/** Resolve the chart-object family of a receiver when the static context knows it. */
function knownReceiverObject(
  value: unknown,
  variables: ReadonlyMap<string, StepValueType>,
  bindings: ReadonlyMap<string, "lines" | "notes" | "events">,
): "lines" | "notes" | "events" | undefined {
  if (isRecord(value)) {
    if (
      (value.kind === "binding" || value.kind === "object") &&
      (value.object === "lines" || value.object === "notes" || value.object === "events")
    ) {
      return value.object;
    }
  }
  const inferred = inferStepValueType(value, variables, bindings);
  return isArrayStepValueType(inferred) ? stepArrayElement(inferred) : undefined;
}

/** Infer the static value family of one expression without evaluating chart state. */
export function inferStepValueType(
  value: unknown,
  variables: ReadonlyMap<string, StepValueType> = new Map(),
  bindings: ReadonlyMap<string, "lines" | "notes" | "events"> = new Map(),
): StepValueType {
  if (typeof value === "number") {
    return stepPrimitiveType("number");
  }
  if (typeof value === "string") {
    return stepPrimitiveType("string");
  }
  if (typeof value === "boolean") {
    return stepPrimitiveType("boolean");
  }
  if (Array.isArray(value)) {
    return isBeat(value) ? stepPrimitiveType("beat") : { kind: "array" };
  }
  if (!isRecord(value) || typeof value.kind !== "string") {
    return { kind: "unknown" };
  }
  switch (value.kind) {
    case "identifier": {
      const name = typeof value.name === "string" ? value.name : "";
      const declared = variables.get(name);
      if (declared) {
        return declared;
      }
      const object = bindings.get(name);
      return object ? { kind: "object", name: object } : { kind: "unknown" };
    }
    case "binding":
    case "object":
      return {
        kind: "object",
        name: value.object === "lines" ? "lines" : value.object === "notes" ? "notes" : "events",
      };
    case "metadata":
      return { kind: "object", name: "metadata" };
    case "trigger":
      return { kind: "object", name: "trigger" };
    case "selection":
      return { kind: "object", name: "selection" };
    case "chart":
      return { kind: "object", name: "chart" };
    case "member": {
      const registered =
        isRecord(value.extension) &&
        typeof value.extension.owner === "string" &&
        typeof value.extension.id === "string"
          ? expressionRegistry.field(value.extension as unknown as ExpressionRegistrationRef)
          : undefined;
      if (registered) {
        return registeredValueType(registered.valueType, registered.collectionObject);
      }
      const receiver = isRecord(value.receiver) ? value.receiver : undefined;
      const receiverObject =
        (receiver?.kind === "binding" || receiver?.kind === "object") &&
        (receiver.object === "lines" || receiver.object === "notes" || receiver.object === "events")
          ? receiver.object
          : undefined;
      if (receiverObject) {
        return builtInFieldValueType(receiverObject, String(value.name));
      }
      const receiverType = inferStepValueType(value.receiver, variables, bindings);
      if (receiverType.kind === "object") {
        if (receiverType.name === "selection" || receiverType.name === "chart") {
          if (["lines", "notes", "events"].includes(String(value.name))) {
            return { kind: "array", element: value.name as StepArrayElement };
          }
          if (receiverType.name === "chart" && String(value.name) === "blockAreas") {
            return { kind: "array" };
          }
          return stepPrimitiveType("value");
        }
        if (receiverType.name === "metadata") {
          return stepPrimitiveType("value");
        }
        if (receiverType.name === "trigger") {
          if (value.name === "number") {
            return stepPrimitiveType("number");
          }
          if (value.name === "tokens") {
            return { kind: "array" };
          }
          return stepPrimitiveType("string");
        }
        if (
          receiverType.name === "lines" ||
          receiverType.name === "notes" ||
          receiverType.name === "events"
        ) {
          return builtInFieldValueType(receiverType.name, String(value.name));
        }
      }
      if (isArrayStepValueType(receiverType)) {
        const object = stepArrayElement(receiverType);
        return object === undefined
          ? stepPrimitiveType("value")
          : builtInFieldValueType(object, String(value.name));
      }
      return stepPrimitiveType("value");
    }
    case "numberList":
      return { kind: "array", numeric: true };
    case "index": {
      const receiver = inferStepValueType(value.receiver, variables, bindings);
      return stepPrimitiveType(
        isArrayStepValueType(receiver) && receiver.numeric ? "number" : "value",
      );
    }
    case "binary":
      return [
        "equal",
        "notEqual",
        "less",
        "lessOrEqual",
        "greater",
        "greaterOrEqual",
        "and",
        "or",
      ].includes(String(value.operator))
        ? stepPrimitiveType("boolean")
        : stepPrimitiveType("number");
    case "unary":
      return value.operator === "not" ? stepPrimitiveType("boolean") : stepPrimitiveType("number");
    case "method": {
      const registered =
        isRecord(value.extension) &&
        typeof value.extension.owner === "string" &&
        typeof value.extension.id === "string"
          ? expressionRegistry.method(value.extension as unknown as ExpressionRegistrationRef)
          : undefined;
      if (registered) {
        return registeredValueType(registered.valueType, registered.collectionObject);
      }
      const receiver = stepMethodReceiver(value as unknown as StepMethodExpression);
      const receiverType = inferStepValueType(receiver, variables, bindings);
      if (isStepTypePredicateMethod(String(value.method))) {
        return stepPrimitiveType("boolean");
      }
      if (isStepStringMethod(String(value.method))) {
        return ["includes", "startsWith", "endsWith"].includes(String(value.method))
          ? stepPrimitiveType("boolean")
          : stepPrimitiveType("string");
      }
      if (value.method === "count") {
        return stepPrimitiveType("number");
      }
      // Chart and selection collection helpers return arrays; preserve their
      // element family so forEach exposes its binding to nested steps.
      if (
        receiverType.kind === "object" &&
        (receiverType.name === "chart" || receiverType.name === "selection") &&
        (value.method === "lines" || value.method === "notes" || value.method === "events")
      ) {
        return { kind: "array", element: value.method };
      }
      const object = stepArrayElement(receiverType);
      const aggregationField =
        Array.isArray(value.args) && typeof value.args[0] === "string" ? value.args[0] : undefined;
      return object !== undefined && aggregationField !== undefined
        ? builtInFieldValueType(object, aggregationField)
        : stepPrimitiveType("number");
    }
    case "inlineVariable": {
      const registered =
        isRecord(value.extension) &&
        typeof value.extension.owner === "string" &&
        typeof value.extension.id === "string"
          ? expressionRegistry.inlineVariable(
              value.extension as unknown as ExpressionRegistrationRef,
            )
          : undefined;
      return registered
        ? registeredValueType(registered.valueType, registered.collectionObject)
        : { kind: "unknown" };
    }
    case "conditional": {
      const whenTrue = inferStepValueType(value.whenTrue, variables, bindings);
      const whenFalse = inferStepValueType(value.whenFalse, variables, bindings);
      return JSON.stringify(whenTrue) === JSON.stringify(whenFalse)
        ? whenTrue
        : { kind: "unknown" };
    }
    case "beatOffset":
      return stepPrimitiveType("beat");
    case "variable": {
      if (typeof value.name !== "string") {
        return { kind: "unknown" };
      }
      const declared = variables.get(value.name);
      if (declared) {
        return declared;
      }
      const boundObject = bindings.get(value.name);
      return boundObject ? { kind: "object", name: boundObject } : { kind: "unknown" };
    }
    default:
      return { kind: "unknown" };
  }
}

/** Describe the read/write/call capabilities of one expression without evaluating it. */
export interface StepExpressionCapabilities {
  readonly readable: boolean;
  readonly writable: boolean;
  readonly callable: boolean;
}

const READ_ONLY_EXPRESSION_CAPABILITIES: StepExpressionCapabilities = Object.freeze({
  readable: true,
  writable: false,
  callable: false,
});

const READ_WRITE_EXPRESSION_CAPABILITIES: StepExpressionCapabilities = Object.freeze({
  readable: true,
  writable: true,
  callable: false,
});

/**
 * Infer expression capabilities at the same seam as value inference.
 *
 * A collection is readable but not itself writable; a member projected from a
 * collection may still be writable because it resolves to chart-object fields.
 */
export function getStepExpressionCapabilities(
  value: unknown,
  variables: ReadonlyMap<string, StepValueType> = new Map(),
  bindings: ReadonlyMap<string, "lines" | "notes" | "events"> = new Map(),
): StepExpressionCapabilities {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return READ_ONLY_EXPRESSION_CAPABILITIES;
  }
  if (!isRecord(value) || typeof value.kind !== "string") {
    return READ_ONLY_EXPRESSION_CAPABILITIES;
  }
  switch (value.kind) {
    case "identifier":
      return typeof value.name === "string" &&
        (variables.has(value.name) || bindings.has(value.name))
        ? READ_WRITE_EXPRESSION_CAPABILITIES
        : READ_ONLY_EXPRESSION_CAPABILITIES;
    case "variable":
      return typeof value.name === "string" && variables.has(value.name)
        ? READ_WRITE_EXPRESSION_CAPABILITIES
        : READ_ONLY_EXPRESSION_CAPABILITIES;
    case "binding":
    case "object":
    case "metadata":
      return READ_WRITE_EXPRESSION_CAPABILITIES;
    case "selection":
    case "chart":
    case "trigger":
      return READ_ONLY_EXPRESSION_CAPABILITIES;
    case "member": {
      const extension =
        isRecord(value.extension) &&
        typeof value.extension.owner === "string" &&
        typeof value.extension.id === "string"
          ? expressionRegistry.field(value.extension as unknown as ExpressionRegistrationRef)
          : undefined;
      if (extension?.writable === false && extension.write === undefined) {
        return READ_ONLY_EXPRESSION_CAPABILITIES;
      }
      const receiver = value.receiver;
      const receiverCapabilities = getStepExpressionCapabilities(receiver, variables, bindings);
      const receiverType = inferStepValueType(receiver, variables, bindings);
      const receiverObject = stepArrayElement(receiverType);
      const receiverKind = isRecord(receiver) ? receiver.kind : undefined;
      const canProjectWritableMember =
        receiverKind === "identifier" ||
        receiverKind === "binding" ||
        receiverKind === "object" ||
        receiverKind === "metadata" ||
        receiverKind === "member" ||
        receiverKind === "index" ||
        receiverObject !== undefined ||
        (receiverKind === "variable" &&
          (receiverType.kind === "unknown" ||
            receiverType.kind === "any" ||
            (receiverType.kind === "primitive" && receiverType.name === "value")));
      return {
        readable: receiverCapabilities.readable,
        writable: receiverCapabilities.readable && canProjectWritableMember,
        callable: false,
      };
    }
    case "index": {
      const receiver = value.receiver;
      const receiverCapabilities = getStepExpressionCapabilities(receiver, variables, bindings);
      const receiverKind = isRecord(receiver) ? receiver.kind : undefined;
      return {
        readable: receiverCapabilities.readable,
        writable:
          receiverCapabilities.writable &&
          receiverKind !== "method" &&
          receiverKind !== "binary" &&
          receiverKind !== "unary",
        callable: false,
      };
    }
    case "method":
      return READ_ONLY_EXPRESSION_CAPABILITIES;
    default:
      return READ_ONLY_EXPRESSION_CAPABILITIES;
  }
}

/** Emit one localized notice when the plan is applied. */
export interface NoticeStep {
  readonly op: "notice";
  readonly message: ExtensionText;
}
/** A composable expression that resolves to one or more writable locations. */
export type StepAssignableExpression = StepMemberExpression | StepIndexExpression;

/** Assign one expression to a composable writable target. */
export interface AssignStep {
  readonly op: "assign";
  readonly target: StepAssignableExpression;
  readonly value: StepAssignmentValue;
}

/** One field of the record a create or update step fills. */
export interface StepSchemaField {
  readonly field: string;
  readonly value: StepAssignmentValue;
}

/**
 * Add one line, note, or event from a filled record.
 *
 * The host assigns the new object an id, and this step binds it to `binding`, so
 * a later `update` or `delete` addresses exactly this object. Reading `id` off a
 * note or event yields the same handle.
 */
export interface CreateObjectStep {
  readonly op: "create";
  readonly object: "lines" | "notes" | "events";
  readonly binding: string;
  readonly fields: readonly StepSchemaField[];
}

/** Patch one line, note, or event addressed by its id. */
export interface UpdateObjectStep {
  readonly op: "update";
  readonly object: "lines" | "notes" | "events";
  readonly id: StepAssignmentValue;
  readonly fields: readonly StepSchemaField[];
}

/** Remove one line, note, or event addressed by its id. */
export interface DeleteObjectStep {
  readonly op: "delete";
  readonly object: "lines" | "notes" | "events";
  readonly id: StepAssignmentValue;
}

/** A bounded, host-owned condition used by control-flow blocks. */
export interface StepCondition {
  readonly source: "selection" | "chart";
  readonly kind: "lines" | "notes" | "events";
  /** Count is the single collection predicate; compare it with operator/value. */
  readonly test: "count";
  readonly operator: Exclude<StepBinaryOperator, "and" | "or">;
  readonly value: StepAssignmentValue;
}

/** Branch between two declarative step lists without evaluating JavaScript. */
export interface IfStep {
  readonly op: "if";
  readonly condition: StepCondition;
  /** A general boolean expression, when the author switches from the condition form. */
  readonly when?: StepAssignmentValue;
  readonly then: readonly ExtensionScriptStep[];
  readonly else?: readonly ExtensionScriptStep[];
}

/** Repeat a declarative step list a bounded number of times. */
export interface RepeatStep {
  readonly op: "repeat";
  readonly count: StepValue;
  readonly steps: readonly ExtensionScriptStep[];
}

/** Execute a nested program once for every stable object in an array. */
export interface ForEachStep {
  readonly op: "forEach";
  /** Any expression whose compile-time result is an array. */
  readonly source: StepAssignmentValue;
  /** The safe DSL identifier bound to the current collection element. */
  readonly binding: string;
  readonly steps: readonly ExtensionScriptStep[];
}

/** Define one named value in the current declarative variable scope. */
export interface DefineVariableStep {
  readonly op: "define";
  readonly name: string;
  readonly value: StepAssignmentValue;
}

/** Update one previously defined declarative variable. */
export interface SetVariableStep {
  readonly op: "set";
  readonly name: string;
  readonly value: StepAssignmentValue;
}

/** A named yellow procedure that runs only when entered by a goto step. */
export interface ProcedureStep {
  readonly op: "procedure";
  /** Stable identifier referenced by goto, unaffected by renaming. */
  readonly id: string;
  readonly name: string;
  readonly steps: readonly ExtensionScriptStep[];
}

/** Enter a procedure, run it to its end, then return to the next step. */
export interface GotoStep {
  readonly op: "goto";
  /** Target procedure identifier; the red main flow is never a target. */
  readonly target: string;
}

/** Move one or more notes/events to a target judge line, layer, or track preserving UUIDs. */
export interface MoveStep {
  readonly op: "move";
  readonly object: "notes" | "events";
  readonly id: StepAssignmentValue;
  readonly lineId?: StepAssignmentValue;
  readonly lineIndex?: StepAssignmentValue;
  readonly eventType?: StepAssignmentValue;
  readonly layer?: StepAssignmentValue;
  readonly fields?: readonly StepSchemaField[];
}

/** Clone one or more notes/events to a target judge line, layer, or track with optional overrides. */
export interface CloneStep {
  readonly op: "clone";
  readonly object: "notes" | "events";
  readonly id: StepAssignmentValue;
  readonly lineId?: StepAssignmentValue;
  readonly lineIndex?: StepAssignmentValue;
  readonly eventType?: StepAssignmentValue;
  readonly layer?: StepAssignmentValue;
  readonly fields?: readonly StepSchemaField[];
  readonly as?: string;
}

/** Update the active editor selection of notes, events, or judge lines on commit. */
export interface SelectStep {
  readonly op: "setSelection";
  readonly mode: SelectionMutationMode;
  readonly target?: StepAssignmentValue;
  readonly object?: "lines" | "notes" | "events";
}

/** Switch the active editor judge line by index, id, or name on commit. */
export interface SwitchLineStep {
  readonly op: "switchLine";
  readonly target: StepAssignmentValue;
}

/** Add, update, upsert, or remove a BPM entry in `chart.BPMList`. */
export interface SetBpmStep {
  readonly op: "setBpm" | "timing";
  readonly action?: BpmAction;
  readonly startTime: StepAssignmentValue;
  readonly bpm?: StepAssignmentValue;
}

/** Create a judge-line group and/or assign lines to a group. */
export interface LineGroupStep {
  readonly op: "lineGroup";
  readonly action: LineGroupAction;
  readonly group: StepAssignmentValue;
  readonly lines?: StepAssignmentValue;
}

/** Create, update, or delete a timeline marker on the chart root. */
export interface MarkerStep {
  readonly op: "marker";
  readonly action: MarkerAction;
  readonly id?: StepAssignmentValue;
  readonly beat?: StepAssignmentValue;
  readonly name?: StepAssignmentValue;
  readonly color?: StepAssignmentValue;
  readonly as?: string;
}

/** Create, update, or delete a chart shader event or effect entry. */
export interface ShaderEffectStep {
  readonly op: "shaderEvent" | "effect";
  readonly action: ShaderEffectAction;
  readonly id?: StepAssignmentValue;
  readonly shader?: StepAssignmentValue;
  readonly line?: StepAssignmentValue;
  readonly startTime?: StepAssignmentValue;
  readonly endTime?: StepAssignmentValue;
  readonly global?: StepAssignmentValue;
  readonly order?: StepAssignmentValue;
  readonly vars?: readonly StepSchemaField[];
  readonly as?: string;
}

/** Create, update, delete, or author intervals/events on native noise areas (`chart.blockAreaList`). */
export interface BlockAreaStep {
  readonly op: "blockArea";
  readonly action: BlockAreaAction;
  readonly target?: StepAssignmentValue;
  readonly fields?: readonly StepSchemaField[];
  readonly startTime?: StepAssignmentValue;
  readonly endTime?: StepAssignmentValue;
  readonly readyFlash?: StepAssignmentValue;
  readonly readyFlashBeats?: StepAssignmentValue;
  readonly replace?: StepAssignmentValue;
  readonly track?: StepAssignmentValue;
  readonly mode?: StepAssignmentValue;
  readonly startValue?: StepAssignmentValue;
  readonly endValue?: StepAssignmentValue;
  readonly easingType?: StepAssignmentValue;
  readonly as?: string;
}

/** Apply the existing multi-edit distribution to a typed note/event target. */
export interface BatchEditStep {
  readonly op: "batchEdit";
  /** One chart-object id or an array of ids; the compiler infers note vs event. */
  readonly target: StepAssignmentValue;
  readonly recipe: BatchEditRecipe;
}

/** Clone a typed event target to a target-line sequence with per-channel distribution. */
export interface CloneEventsStep {
  readonly op: "cloneEvents";
  /** One event id or an array of event ids; the compiler infers the event family. */
  readonly target: StepAssignmentValue;
  readonly recipe: CloneParameters & { readonly division: number };
}

/** The complete bounded operation vocabulary; arbitrary code is never a step. */
export type ExtensionScriptStep = (
  | NoticeStep
  | AssignStep
  | CreateObjectStep
  | UpdateObjectStep
  | DeleteObjectStep
  | MoveStep
  | CloneStep
  | SelectStep
  | SwitchLineStep
  | SetBpmStep
  | LineGroupStep
  | MarkerStep
  | ShaderEffectStep
  | BlockAreaStep
  | BatchEditStep
  | CloneEventsStep
  | IfStep
  | RepeatStep
  | ForEachStep
  | DefineVariableStep
  | SetVariableStep
  | ProcedureStep
  | GotoStep
) & {
  /** Optional author note shown with the node in the editor. */
  readonly description?: string;
};

/** The minimum capability a declarative program must disclose, with one useful diagnostic path. */
export interface StepCapabilityRequirement {
  readonly capability: ExtensionCapability;
  readonly action: string;
}

/**
 * Derive the least capability set used by a declarative program.
 *
 * A transaction is already the write boundary, so it does not imply chart or
 * selection reads. Selection changes are planned against the host-owned
 * snapshot and therefore need selection.read, but never selection.write.
 */
export function requiredStepCapabilities(
  steps: readonly ExtensionScriptStep[],
): readonly StepCapabilityRequirement[] {
  const requirements = new Map<ExtensionCapability, string>();
  const add = (capability: ExtensionCapability, action: string): void => {
    if (!requirements.has(capability)) {
      requirements.set(capability, action);
    }
  };
  const visit = (nested: readonly ExtensionScriptStep[]): void => {
    for (const step of nested) {
      switch (step.op) {
        case "assign":
          add("chart.read", `steps.${step.op}`);
          add("chart.write", `steps.${step.op}`);
          add("selection.read", `steps.${step.op}`);
          break;
        case "create":
        case "update":
        case "delete":
        case "move":
        case "clone":
        case "setBpm":
        case "timing":
        case "lineGroup":
        case "marker":
        case "shaderEvent":
        case "effect":
        case "blockArea":
          add("chart.write", `steps.${step.op}`);
          add("chart.read", `steps.${step.op}`);
          break;
        case "batchEdit":
        case "cloneEvents":
          add("chart.write", `steps.${step.op}`);
          add("chart.read", `steps.${step.op}`);
          if (stepValueUsesSelection(step.target)) {
            add("selection.read", `steps.${step.op}`);
          }
          break;
        case "setSelection":
          add("selection.write", "steps.setSelection");
          if (step.target !== undefined && stepValueUsesChart(step.target)) {
            add("chart.read", "steps.setSelection");
          }
          break;
        case "switchLine":
          add("chart.read", "steps.switchLine");
          add("selection.write", "steps.switchLine");
          break;
        case "notice":
          add("ui.notice", "steps.notice");
          break;
        case "if":
          if (step.when === undefined) {
            add(
              step.condition.source === "chart" ? "chart.read" : "selection.read",
              "steps.if.condition",
            );
          } else if (stepValueUsesChart(step.when)) {
            add("chart.read", "steps.if.condition");
          }
          visit(step.then);
          if (step.else) {
            visit(step.else);
          }
          break;
        case "repeat":
          visit(step.steps);
          break;
        case "forEach":
          add("chart.read", "steps.forEach");
          add("selection.read", "steps.forEach");
          visit(step.steps);
          break;
        case "define":
          if (stepValueUsesChart(step.value)) {
            add("chart.read", "steps.define");
          }
          break;
        case "set":
          add("chart.read", "steps.set");
          break;
        case "procedure":
          visit(step.steps);
          break;
        case "goto":
          break;
      }
    }
  };
  visit(steps);
  return Object.freeze(
    [...requirements].map(([capability, action]) => Object.freeze({ capability, action })),
  );
}

/** Determine whether an expression reads detached chart or selection state. */
function stepValueUsesChart(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(stepValueUsesChart);
  }
  if (!isRecord(value)) {
    return false;
  }
  if (
    value.kind === "selection" ||
    value.kind === "chart" ||
    value.kind === "method" ||
    value.kind === "inlineVariable"
  ) {
    return true;
  }
  return Object.values(value).some(stepValueUsesChart);
}

/** Determine whether an expression reads the current editor selection. */
function stepValueUsesSelection(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(stepValueUsesSelection);
  }
  if (!isRecord(value)) {
    return false;
  }
  if (value.kind === "selection") {
    return true;
  }
  return Object.values(value).some(stepValueUsesSelection);
}

/** Validate the declarative shape before a package can register executable steps. */
export function validateStepProgram(steps: readonly ExtensionScriptStep[]): string | null {
  if (!Array.isArray(steps) || steps.length === 0) {
    return "Steps must not be empty";
  }
  return validateStepList(steps, 0, new Set(), new Map(), new Map());
}

/** Describe one loop binding that is visible at a script step. */
export type StepScopeBinding = {
  readonly name: string;
  readonly object: "lines" | "notes" | "events";
};

/** Describe one unresolved binding or variable reference in a script step. */
export type StepScopeIssue = {
  readonly step: ExtensionScriptStep;
  readonly kind: "binding" | "variable";
  readonly name: string;
  readonly object?: "lines" | "notes" | "events";
  /** Distinguishes an assignment target from a binding used inside an expression. */
  readonly location?: "target" | "expression";
};

/** Publish the lexical scope and scope issues for every step in a script. */
export type StepScopeInfo = {
  readonly variables: readonly string[];
  /** Static value families visible to the step, including collection object types. */
  readonly variableTypes: ReadonlyMap<string, StepValueType>;
  readonly bindings: readonly StepScopeBinding[];
  readonly issues: readonly StepScopeIssue[];
};

type StepScopeState = {
  readonly variables: Set<string>;
  readonly bindings: Map<string, "lines" | "notes" | "events">;
};

/** Match a lexical binding by name; object metadata is optional editor-derived detail. */
function hasScopeBinding(
  bindings: ReadonlyMap<string, "lines" | "notes" | "events">,
  name: string,
  object: unknown,
): boolean {
  return bindings.has(name);
}

/** Return the scope issues for one step under an explicitly supplied scope. */
export function stepScopeIssues(
  step: ExtensionScriptStep,
  scope: Pick<StepScopeInfo, "variables" | "bindings">,
): readonly StepScopeIssue[] {
  const issues: StepScopeIssue[] = [];
  collectStepScopeValues(
    step,
    {
      variables: new Set(scope.variables),
      bindings: new Map(scope.bindings.map((binding) => [binding.name, binding.object])),
    },
    issues,
  );
  return issues;
}

function collectScopeExpressionIssues(
  value: unknown,
  step: ExtensionScriptStep,
  state: StepScopeState,
  issues: StepScopeIssue[],
): void {
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectScopeExpressionIssues(entry, step, state, issues);
    }
    return;
  }
  if (!isRecord(value) || typeof value.kind !== "string") {
    return;
  }
  switch (value.kind) {
    case "identifier": {
      const name = typeof value.name === "string" ? value.name : "";
      if (name === "selection" || name === "chart" || name === "metadata") {
        return;
      }
      if (
        !name ||
        (!hasScopeBinding(state.bindings, name, undefined) && !state.variables.has(name))
      ) {
        issues.push({
          step,
          kind: "binding",
          name,
          location: "expression",
        });
      }
      return;
    }
    case "binding": {
      const name = typeof value.name === "string" ? value.name : "";
      const object =
        value.object === "lines" || value.object === "notes" || value.object === "events"
          ? value.object
          : undefined;
      if (!name || !hasScopeBinding(state.bindings, name, object)) {
        issues.push({
          step,
          kind: "binding",
          name,
          ...(object ? { object } : {}),
          location: "expression",
        });
      }
      return;
    }
    case "member":
      collectScopeExpressionIssues(value.receiver, step, state, issues);
      return;
    case "index":
      collectScopeExpressionIssues(value.receiver, step, state, issues);
      collectScopeExpressionIssues(value.index, step, state, issues);
      return;
    case "unary":
      collectScopeExpressionIssues(value.value, step, state, issues);
      return;
    case "binary":
      collectScopeExpressionIssues(value.left, step, state, issues);
      collectScopeExpressionIssues(value.right, step, state, issues);
      return;
    case "conditional":
      collectScopeExpressionIssues(value.condition, step, state, issues);
      collectScopeExpressionIssues(value.whenTrue, step, state, issues);
      collectScopeExpressionIssues(value.whenFalse, step, state, issues);
      return;
    case "chart":
      collectScopeExpressionIssues(value.judgeLine, step, state, issues);
      collectScopeExpressionIssues(value.layer, step, state, issues);
      return;
    case "method":
      collectScopeExpressionIssues(
        stepMethodReceiver(value as unknown as StepMethodExpression),
        step,
        state,
        issues,
      );
      for (const argument of Array.isArray(value.args) ? value.args : []) {
        collectScopeExpressionIssues(argument, step, state, issues);
      }
      return;
    case "beatOffset":
      collectScopeExpressionIssues(value.value, step, state, issues);
      return;
    case "variable": {
      const name = typeof value.name === "string" ? value.name : "";
      if (!state.variables.has(name) && !state.bindings.has(name)) {
        issues.push({ step, kind: "variable", name });
      }
      return;
    }
    case "target": {
      const ref = value.target as SemanticTargetRef | undefined;
      if (
        ref?.mode === "binding" &&
        !state.variables.has(ref.name) &&
        !state.bindings.has(ref.name)
      ) {
        issues.push({ step, kind: "binding", name: ref.name });
      }
      return;
    }
    default:
      return;
  }
}

function collectStepScopeValues(
  step: ExtensionScriptStep,
  state: StepScopeState,
  issues: StepScopeIssue[],
): void {
  const collectExpression = (value: unknown): void => {
    const start = issues.length;
    collectScopeExpressionIssues(value, step, state, issues);
    for (let index = start; index < issues.length; index += 1) {
      issues[index] = { ...issues[index], location: "expression" };
    }
  };
  if (step.op === "assign") {
    const start = issues.length;
    collectScopeExpressionIssues(step.target, step, state, issues);
    for (let index = start; index < issues.length; index += 1) {
      issues[index] = { ...issues[index], location: "target" };
    }
    collectExpression(step.value);
  } else if (step.op === "create" || step.op === "update") {
    for (const entry of step.fields) {
      collectExpression(entry.value);
    }
    if (step.op === "update") {
      collectExpression(step.id);
    }
  } else if (step.op === "delete") {
    collectExpression(step.id);
  } else if (step.op === "move" || step.op === "clone") {
    collectExpression(step.id);
    if (step.lineId !== undefined) {
      collectExpression(step.lineId);
    }
    if (step.lineIndex !== undefined) {
      collectExpression(step.lineIndex);
    }
    if (step.eventType !== undefined) {
      collectExpression(step.eventType);
    }
    if (step.layer !== undefined) {
      collectExpression(step.layer);
    }
    for (const entry of step.fields ?? []) {
      collectExpression(entry.value);
    }
  } else if (step.op === "setSelection") {
    if (step.target !== undefined) {
      collectExpression(step.target);
    }
  } else if (step.op === "switchLine") {
    collectExpression(step.target);
  } else if (step.op === "setBpm" || step.op === "timing") {
    collectExpression(step.startTime);
    if (step.bpm !== undefined) {
      collectExpression(step.bpm);
    }
  } else if (step.op === "lineGroup") {
    collectExpression(step.group);
    if (step.lines !== undefined) {
      collectExpression(step.lines);
    }
  } else if (step.op === "marker") {
    if (step.id !== undefined) {
      collectExpression(step.id);
    }
    if (step.beat !== undefined) {
      collectExpression(step.beat);
    }
    if (step.name !== undefined) {
      collectExpression(step.name);
    }
    if (step.color !== undefined) {
      collectExpression(step.color);
    }
  } else if (step.op === "shaderEvent" || step.op === "effect") {
    if (step.id !== undefined) {
      collectExpression(step.id);
    }
    if (step.shader !== undefined) {
      collectExpression(step.shader);
    }
    if (step.line !== undefined) {
      collectExpression(step.line);
    }
    if (step.startTime !== undefined) {
      collectExpression(step.startTime);
    }
    if (step.endTime !== undefined) {
      collectExpression(step.endTime);
    }
    if (step.global !== undefined) {
      collectExpression(step.global);
    }
    if (step.order !== undefined) {
      collectExpression(step.order);
    }
    for (const entry of step.vars ?? []) {
      collectExpression(entry.value);
    }
  } else if (step.op === "blockArea") {
    for (const slot of [
      step.target,
      step.startTime,
      step.endTime,
      step.readyFlash,
      step.readyFlashBeats,
      step.replace,
      step.track,
      step.mode,
      step.startValue,
      step.endValue,
      step.easingType,
    ]) {
      if (slot !== undefined) {
        collectExpression(slot);
      }
    }
    for (const entry of step.fields ?? []) {
      collectExpression(entry.value);
    }
  } else if (step.op === "define") {
    collectExpression(step.value);
  } else if (step.op === "set") {
    if (!state.variables.has(step.name)) {
      issues.push({ step, kind: "variable", name: step.name });
    }
    collectExpression(step.value);
  } else if (step.op === "if") {
    if (step.when !== undefined) {
      collectExpression(step.when);
    } else if (isRecord(step.condition) && "value" in step.condition) {
      collectExpression(step.condition.value);
    }
  } else if (step.op === "forEach") {
    collectExpression(step.source);
  }
}

/** Recover the declared collection family for a loop binding from its source syntax. */
function loopBindingObject(value: unknown): "lines" | "notes" | "events" {
  if (isRecord(value)) {
    const method = typeof value.method === "string" ? value.method : undefined;
    if (method === "lines" || method === "notes" || method === "events") {
      return method;
    }
    if (value.kind === "member") {
      const name = typeof value.name === "string" ? value.name : undefined;
      if (name === "lines" || name === "notes" || name === "events") {
        return name;
      }
    }
  }
  return "notes";
}

/** Analyze every step against the same lexical scope rules used by validation. */
export function analyzeStepScopes(
  steps: readonly ExtensionScriptStep[],
): ReadonlyMap<ExtensionScriptStep, StepScopeInfo> {
  const result = new Map<ExtensionScriptStep, StepScopeInfo>();
  const visit = (
    list: readonly ExtensionScriptStep[],
    inheritedVariables: ReadonlySet<string>,
    inheritedBindings: ReadonlyMap<string, "lines" | "notes" | "events">,
    inheritedVariableTypes: ReadonlyMap<string, StepValueType>,
  ): void => {
    const variables = new Set(inheritedVariables);
    const bindings = new Map(inheritedBindings);
    const variableTypes = new Map(inheritedVariableTypes);
    for (const step of list) {
      const issues = stepScopeIssues(step, {
        variables: [...variables],
        bindings: [...bindings].map(([name, object]) => ({ name, object })),
      });
      result.set(step, {
        variables: [...variables],
        variableTypes: new Map(variableTypes),
        bindings: [...bindings].map(([name, object]) => ({ name, object })),
        issues,
      });
      if (step.op === "if") {
        visit(step.then, variables, bindings, variableTypes);
        if (step.else) {
          visit(step.else, variables, bindings, variableTypes);
        }
      } else if (step.op === "repeat") {
        visit(step.steps, variables, bindings, variableTypes);
      } else if (step.op === "forEach") {
        const loopBindings = new Map(bindings);
        const loopVariables = new Set(variables);
        const loopVariableTypes = new Map(variableTypes);
        const sourceType = inferStepValueType(step.source, variableTypes, bindings);
        // The binding is introduced by the forEach declaration itself.  Do not
        // make lexical visibility depend on whether a draft source currently
        // has a usable inferred array type; source validity is a separate issue.
        const element = isArrayStepValueType(sourceType) ? stepArrayElement(sourceType) : undefined;
        if (isArrayStepValueType(sourceType) && sourceType.numeric) {
          loopBindings.delete(step.binding);
          loopVariables.add(step.binding);
          loopVariableTypes.set(step.binding, stepPrimitiveType("number"));
          visit(step.steps, loopVariables, loopBindings, loopVariableTypes);
        } else {
          loopVariables.delete(step.binding);
          loopVariableTypes.delete(step.binding);
          loopBindings.set(step.binding, element ?? loopBindingObject(step.source));
          visit(step.steps, loopVariables, loopBindings, loopVariableTypes);
        }
      } else if (step.op === "procedure") {
        visit(step.steps, variables, bindings, variableTypes);
      }
      if (step.op === "define") {
        bindings.delete(step.name);
        variables.add(step.name);
        variableTypes.set(step.name, inferStepValueType(step.value, variableTypes, bindings));
      } else if (step.op === "set" && !variables.has(step.name)) {
        bindings.delete(step.name);
        variables.add(step.name);
        variableTypes.set(step.name, inferStepValueType(step.value, variableTypes, bindings));
      } else if (step.op === "create") {
        bindings.delete(step.binding);
        variables.add(step.binding);
        variableTypes.set(step.binding, { kind: "object", name: step.object });
      } else if (step.op === "clone" && typeof step.as === "string" && step.as.trim()) {
        variables.add(step.as);
        const sourceType = inferStepValueType(step.id, variableTypes, bindings);
        variableTypes.set(
          step.as,
          isArrayStepValueType(sourceType)
            ? { kind: "array", element: step.object }
            : { kind: "object", name: step.object },
        );
      } else if (
        (step.op === "marker" ||
          step.op === "shaderEvent" ||
          step.op === "effect" ||
          step.op === "blockArea") &&
        step.action === "create" &&
        typeof step.as === "string" &&
        step.as.trim()
      ) {
        variables.add(step.as);
        variableTypes.set(step.as, stepPrimitiveType("string"));
      }
    }
  };
  visit(steps, new Set(), new Map(), new Map());
  return result;
}

/**
 * Validate the record a create or update step fills.
 *
 * Each entry needs a name and a value the expression validator accepts; whether
 * the name is one the chart family defines is the compiler's decision, because
 * the editor's validator has no schema to read.
 */
function validateSchemaFields(
  fields: readonly StepSchemaField[],
  path: string,
  variables: Set<string>,
  bindings: Map<string, "lines" | "notes" | "events">,
  variableTypes: Map<string, StepValueType>,
): string | null {
  for (const [index, entry] of fields.entries()) {
    if (!isRecord(entry) || typeof entry.field !== "string" || entry.field.length === 0) {
      return `Invalid field name at ${path}[${index}]`;
    }
    const error = validateAssignmentValue(
      entry.value,
      `${path}[${index}].value`,
      variables,
      bindings,
      variableTypes,
    );
    if (error) {
      return error;
    }
  }
  return null;
}

function validateStepList(
  steps: readonly ExtensionScriptStep[],
  depth: number,
  variables: Set<string>,
  bindings: Map<string, "lines" | "notes" | "events">,
  variableTypes: Map<string, StepValueType>,
): string | null {
  if (depth > MAX_CONTROL_DEPTH) {
    return `Step control nesting exceeds ${MAX_CONTROL_DEPTH} levels`;
  }
  for (const [index, step] of steps.entries()) {
    if (!isRecord(step) || typeof step.op !== "string") {
      return `Invalid step at index ${index}`;
    }
    switch (step.op) {
      case "notice":
        if (
          typeof step.message !== "string" &&
          !(isRecord(step.message) && typeof step.message.key === "string")
        ) {
          return `Invalid notice message at index ${index}`;
        }
        break;
      case "assign":
        {
          const targetError = validateAssignableExpression(
            step.target,
            `${index}.target`,
            variables,
            bindings,
            variableTypes,
          );
          if (targetError) {
            return targetError;
          }
          const targetType = stepValueExpectationForType(
            inferStepValueType(step.target, variableTypes, bindings),
          );
          const valueError = validateAssignmentValue(
            step.value,
            `${index}.value`,
            variables,
            bindings,
            variableTypes,
            targetType,
          );
          if (valueError) {
            return valueError;
          }
        }
        break;
      case "create": {
        if (
          (step.object !== "lines" && step.object !== "notes" && step.object !== "events") ||
          !Array.isArray(step.fields) ||
          !isStepVariableName(step.binding)
        ) {
          return `Invalid create operation at index ${index}`;
        }
        if (variables.has(step.binding)) {
          return `Invalid variable name at index ${index}`;
        }
        const createError = validateSchemaFields(
          step.fields,
          `${index}.fields`,
          variables,
          bindings,
          variableTypes,
        );
        if (createError) {
          return createError;
        }
        variables.add(step.binding);
        variableTypes.set(step.binding, stepPrimitiveType("string"));
        break;
      }
      case "update": {
        if (
          (step.object !== "lines" && step.object !== "notes" && step.object !== "events") ||
          !Array.isArray(step.fields) ||
          step.fields.length < 1
        ) {
          return `Update must change at least one field at index ${index}`;
        }
        const idError = validateAssignmentValue(
          step.id,
          `${index}.id`,
          variables,
          bindings,
          variableTypes,
          stepPrimitiveType("string"),
        );
        if (idError) {
          return idError;
        }
        const updateError = validateSchemaFields(
          step.fields,
          `${index}.fields`,
          variables,
          bindings,
          variableTypes,
        );
        if (updateError) {
          return updateError;
        }
        break;
      }
      case "delete": {
        if (step.object !== "lines" && step.object !== "notes" && step.object !== "events") {
          return `Invalid delete operation at index ${index}`;
        }
        const idError = validateAssignmentValue(
          step.id,
          `${index}.id`,
          variables,
          bindings,
          variableTypes,
          stepPrimitiveType("string"),
        );
        if (idError) {
          return idError;
        }
        break;
      }
      case "move":
      case "clone": {
        if (step.object !== "notes" && step.object !== "events") {
          return `Invalid ${step.op} operation at index ${index}`;
        }
        const idError = validateAssignmentValue(
          step.id,
          `${index}.id`,
          variables,
          bindings,
          variableTypes,
        );
        if (idError) {
          return idError;
        }
        for (const [slotName, slotValue] of [
          ["lineId", step.lineId],
          ["lineIndex", step.lineIndex],
          ["eventType", step.eventType],
          ["layer", step.layer],
        ] as const) {
          if (slotValue !== undefined) {
            const slotError = validateAssignmentValue(
              slotValue,
              `${index}.${slotName}`,
              variables,
              bindings,
              variableTypes,
            );
            if (slotError) {
              return slotError;
            }
          }
        }
        if (step.fields !== undefined) {
          const fieldError = validateSchemaFields(
            step.fields,
            `${index}.fields`,
            variables,
            bindings,
            variableTypes,
          );
          if (fieldError) {
            return fieldError;
          }
        }
        if (step.op === "clone" && step.as !== undefined) {
          if (!isStepVariableName(step.as) || variables.has(step.as)) {
            return `Invalid variable name at index ${index}`;
          }
          variables.add(step.as);
          const sourceType = inferStepValueType(step.id, variableTypes, bindings);
          variableTypes.set(
            step.as,
            isArrayStepValueType(sourceType)
              ? { kind: "array", element: step.object }
              : stepPrimitiveType("string"),
          );
        }
        break;
      }
      case "setSelection": {
        if (
          step.mode !== "set" &&
          step.mode !== "add" &&
          step.mode !== "remove" &&
          step.mode !== "clear"
        ) {
          return `Invalid setSelection mode at index ${index}`;
        }
        if (step.target !== undefined) {
          const targetError = validateAssignmentValue(
            step.target,
            `${index}.target`,
            variables,
            bindings,
            variableTypes,
          );
          if (targetError) {
            return targetError;
          }
        }
        break;
      }
      case "switchLine": {
        const targetError = validateAssignmentValue(
          step.target,
          `${index}.target`,
          variables,
          bindings,
          variableTypes,
        );
        if (targetError) {
          return targetError;
        }
        break;
      }
      case "setBpm":
      case "timing": {
        const startError = validateAssignmentValue(
          step.startTime,
          `${index}.startTime`,
          variables,
          bindings,
          variableTypes,
        );
        if (startError) {
          return startError;
        }
        if (step.bpm !== undefined) {
          const bpmError = validateAssignmentValue(
            step.bpm,
            `${index}.bpm`,
            variables,
            bindings,
            variableTypes,
            stepPrimitiveType("number"),
          );
          if (bpmError) {
            return bpmError;
          }
        }
        break;
      }
      case "lineGroup": {
        const groupError = validateAssignmentValue(
          step.group,
          `${index}.group`,
          variables,
          bindings,
          variableTypes,
        );
        if (groupError) {
          return groupError;
        }
        if (step.lines !== undefined) {
          const linesError = validateAssignmentValue(
            step.lines,
            `${index}.lines`,
            variables,
            bindings,
            variableTypes,
          );
          if (linesError) {
            return linesError;
          }
        }
        break;
      }
      case "marker": {
        if (step.action !== "create" && step.action !== "update" && step.action !== "delete") {
          return `Invalid marker action at index ${index}`;
        }
        for (const [slotName, slotValue] of [
          ["id", step.id],
          ["beat", step.beat],
          ["name", step.name],
          ["color", step.color],
        ] as const) {
          if (slotValue !== undefined) {
            const slotError = validateAssignmentValue(
              slotValue,
              `${index}.${slotName}`,
              variables,
              bindings,
              variableTypes,
            );
            if (slotError) {
              return slotError;
            }
          }
        }
        if (step.as !== undefined && step.action === "create") {
          if (!isStepVariableName(step.as) || variables.has(step.as)) {
            return `Invalid variable name at index ${index}`;
          }
          variables.add(step.as);
          variableTypes.set(step.as, stepPrimitiveType("string"));
        }
        break;
      }
      case "batchEdit": {
        const targetError = validateAssignmentValue(
          step.target,
          `${index}.target`,
          variables,
          bindings,
          variableTypes,
        );
        if (targetError) {
          return targetError;
        }
        if (!isRecord(step.recipe) || step.recipe.mode !== "edit") {
          return `Invalid batch edit recipe at index ${index}`;
        }
        break;
      }
      case "cloneEvents": {
        const targetError = validateAssignmentValue(
          step.target,
          `${index}.target`,
          variables,
          bindings,
          variableTypes,
        );
        if (targetError) {
          return targetError;
        }
        if (!isRecord(step.recipe) || step.recipe.mode !== "clone") {
          return `Invalid clone events recipe at index ${index}`;
        }
        if (typeof step.recipe.division !== "number" || !Number.isFinite(step.recipe.division)) {
          return `Invalid clone events division at index ${index}`;
        }
        break;
      }
      case "shaderEvent":
      case "effect": {
        if (step.action !== "create" && step.action !== "update" && step.action !== "delete") {
          return `Invalid ${step.op} action at index ${index}`;
        }
        for (const [slotName, slotValue] of [
          ["id", step.id],
          ["shader", step.shader],
          ["line", step.line],
          ["startTime", step.startTime],
          ["endTime", step.endTime],
          ["global", step.global],
          ["order", step.order],
        ] as const) {
          if (slotValue !== undefined) {
            const slotError = validateAssignmentValue(
              slotValue,
              `${index}.${slotName}`,
              variables,
              bindings,
              variableTypes,
            );
            if (slotError) {
              return slotError;
            }
          }
        }
        if (step.vars !== undefined) {
          const varsError = validateSchemaFields(
            step.vars,
            `${index}.vars`,
            variables,
            bindings,
            variableTypes,
          );
          if (varsError) {
            return varsError;
          }
        }
        if (step.as !== undefined && step.action === "create") {
          if (!isStepVariableName(step.as) || variables.has(step.as)) {
            return `Invalid variable name at index ${index}`;
          }
          variables.add(step.as);
          variableTypes.set(step.as, stepPrimitiveType("string"));
        }
        break;
      }
      case "blockArea": {
        if (
          step.action !== "create" &&
          step.action !== "update" &&
          step.action !== "delete" &&
          step.action !== "addInterval" &&
          step.action !== "setEvents"
        ) {
          return `Invalid blockArea action at index ${index}`;
        }
        for (const [slotName, slotValue] of [
          ["target", step.target],
          ["startTime", step.startTime],
          ["endTime", step.endTime],
          ["readyFlash", step.readyFlash],
          ["readyFlashBeats", step.readyFlashBeats],
          ["replace", step.replace],
          ["track", step.track],
          ["mode", step.mode],
          ["startValue", step.startValue],
          ["endValue", step.endValue],
          ["easingType", step.easingType],
        ] as const) {
          if (slotValue !== undefined) {
            const slotError = validateAssignmentValue(
              slotValue,
              `${index}.${slotName}`,
              variables,
              bindings,
              variableTypes,
            );
            if (slotError) {
              return slotError;
            }
          }
        }
        if (step.fields !== undefined) {
          const fieldsError = validateSchemaFields(
            step.fields,
            `${index}.fields`,
            variables,
            bindings,
            variableTypes,
          );
          if (fieldsError) {
            return fieldsError;
          }
        }
        if (step.as !== undefined && step.action === "create") {
          if (!isStepVariableName(step.as) || variables.has(step.as)) {
            return `Invalid variable name at index ${index}`;
          }
          variables.add(step.as);
          variableTypes.set(step.as, stepPrimitiveType("string"));
        }
        break;
      }
      case "if": {
        if (
          !isRecord(step.condition) ||
          (step.condition.source !== "selection" && step.condition.source !== "chart") ||
          !["lines", "notes", "events"].includes(step.condition.kind) ||
          step.condition.test !== "count" ||
          !Array.isArray(step.then)
        ) {
          return `Invalid if condition at index ${index}`;
        }
        if (step.when !== undefined) {
          const conditionError = validateAssignmentValue(
            step.when,
            `${index}.when`,
            variables,
            bindings,
            variableTypes,
            stepPrimitiveType("boolean"),
          );
          if (conditionError) {
            return conditionError;
          }
        } else if (step.condition.test === "count") {
          const comparisonOperators = new Set([
            "equal",
            "notEqual",
            "less",
            "lessOrEqual",
            "greater",
            "greaterOrEqual",
          ]);
          if (
            step.condition.source !== "selection" ||
            !comparisonOperators.has(step.condition.operator ?? "") ||
            step.condition.value === undefined
          ) {
            return `Selection count conditions need a comparison at index ${index}`;
          }
          const countError = validateAssignmentValue(
            step.condition.value,
            `${index}.condition.value`,
            variables,
            bindings,
            variableTypes,
            stepPrimitiveType("number"),
          );
          if (countError) {
            return countError;
          }
        }
        const thenError = validateStepList(
          step.then as readonly ExtensionScriptStep[],
          depth + 1,
          new Set(variables),
          new Map(bindings),
          new Map(variableTypes),
        );
        if (thenError) {
          return thenError;
        }
        if (step.else !== undefined) {
          if (!Array.isArray(step.else)) {
            return `Invalid if else branch at index ${index}`;
          }
          const elseError = validateStepList(
            step.else as readonly ExtensionScriptStep[],
            depth + 1,
            new Set(variables),
            new Map(bindings),
            new Map(variableTypes),
          );
          if (elseError) {
            return elseError;
          }
        }
        break;
      }
      case "repeat": {
        if (!Object.hasOwn(step, "count") || !Array.isArray(step.steps)) {
          return `Invalid repeat block at index ${index}`;
        }
        const repeatError = validateStepList(
          step.steps as readonly ExtensionScriptStep[],
          depth + 1,
          new Set(variables),
          new Map(bindings),
          new Map(variableTypes),
        );
        if (repeatError) {
          return repeatError;
        }
        break;
      }
      case "forEach": {
        if (
          step.source === undefined ||
          !Array.isArray(step.steps) ||
          !isStepBindingName(step.binding)
        ) {
          return `Invalid for-each source at index ${index}`;
        }
        const sourceError = validateAssignmentValue(
          step.source,
          `${index}.source`,
          variables,
          bindings,
          variableTypes,
          { kind: "array" },
        );
        if (sourceError) {
          return sourceError;
        }
        const sourceType = inferStepValueType(step.source, variableTypes, bindings);
        if (!isArrayStepValueType(sourceType)) {
          return `For-each source must produce an array at index ${index}`;
        }
        const sourceObject = stepArrayElement(sourceType);
        if (sourceObject === undefined && !sourceType.numeric) {
          return `For-each source must identify its array element type at index ${index}`;
        }
        const loopBindings = new Map(bindings);
        const loopVariables = new Set(variables);
        const loopTypes = new Map(variableTypes);
        if (sourceObject !== undefined) {
          loopBindings.set(step.binding, sourceObject);
        } else {
          loopVariables.add(step.binding);
          loopTypes.set(step.binding, stepPrimitiveType("number"));
        }
        const forEachError = validateStepList(
          step.steps as readonly ExtensionScriptStep[],
          depth + 1,
          loopVariables,
          loopBindings,
          loopTypes,
        );
        if (forEachError) {
          return forEachError;
        }
        break;
      }
      case "define":
        if (!isStepVariableName(step.name) || variables.has(step.name)) {
          return `Invalid variable name at index ${index}`;
        }
        {
          const valueError = validateAssignmentValue(
            step.value,
            `${index}.value`,
            variables,
            bindings,
            variableTypes,
          );
          if (valueError) {
            return valueError;
          }
        }
        variables.add(step.name);
        variableTypes.set(step.name, inferStepValueType(step.value, variableTypes, bindings));
        break;
      case "set":
        if (!isStepVariableName(step.name)) {
          return `Invalid variable name at index ${index}`;
        }
        {
          const valueError = validateAssignmentValue(
            step.value,
            `${index}.value`,
            variables,
            bindings,
            variableTypes,
            variables.has(step.name)
              ? stepValueExpectationForDeclaredType(variableTypes.get(step.name))
              : undefined,
          );
          if (valueError) {
            return valueError;
          }
        }
        if (!variables.has(step.name)) {
          variables.add(step.name);
          variableTypes.set(step.name, inferStepValueType(step.value, variableTypes, bindings));
        }
        break;
      case "procedure": {
        if (
          depth !== 0 ||
          typeof step.id !== "string" ||
          step.id.length === 0 ||
          typeof step.name !== "string" ||
          !Array.isArray(step.steps)
        ) {
          return `Invalid procedure declaration at index ${index}`;
        }
        const procedureError = validateStepList(
          step.steps,
          depth + 1,
          new Set(variables),
          new Map(bindings),
          new Map(variableTypes),
        );
        if (procedureError) {
          return procedureError;
        }
        break;
      }
      case "goto": {
        if (typeof step.target !== "string" || step.target.length === 0) {
          return `Invalid goto target at index ${index}`;
        }
        break;
      }
      default:
        return `Unsupported step operation at index ${index}`;
    }
  }
  return null;
}

function writableReceiver(
  value: unknown,
  variables: ReadonlyMap<string, StepValueType>,
  bindings: ReadonlyMap<string, "lines" | "notes" | "events">,
): boolean {
  if (!isRecord(value) || typeof value.kind !== "string") {
    return false;
  }
  const inferred = inferStepValueType(value, variables, bindings);
  return (
    isArrayStepValueType(inferred) ||
    getStepExpressionCapabilities(value, variables, bindings).writable
  );
}

/** Validate the structural and scope rules shared by every writable target. */
export function validateAssignableExpression(
  value: unknown,
  path: string,
  variables: ReadonlySet<string> = new Set(),
  bindings: ReadonlyMap<string, "lines" | "notes" | "events"> = new Map(),
  variableTypes: ReadonlyMap<string, StepValueType> = new Map(),
): string | null {
  if (!isRecord(value) || (value.kind !== "member" && value.kind !== "index")) {
    return `Invalid assignment target at ${path}`;
  }
  if (!getStepExpressionCapabilities(value, variableTypes, bindings).writable) {
    return `Expression at ${path} is not writable`;
  }
  if (value.kind === "member") {
    if (typeof value.name !== "string" || value.name.length === 0) {
      return `Invalid assignment member at ${path}`;
    }
    if (!writableReceiver(value.receiver, variableTypes, bindings)) {
      return `Assignment member receiver is not writable at ${path}`;
    }
    if (value.extension !== undefined) {
      const field = expressionRegistry.field(value.extension as ExpressionRegistrationRef);
      if (!field) {
        return `Unknown Extension member at ${path}`;
      }
      if (field.writable === false && field.write === undefined) {
        return `Read-only Extension member at ${path}`;
      }
      const receiverObject = knownReceiverObject(value.receiver, variableTypes, bindings);
      if (receiverObject !== undefined && receiverObject !== field.object) {
        return `Extension member ${value.name} expects a ${field.object} receiver at ${path}`;
      }
    } else {
      const receiverType = inferStepValueType(value.receiver, variableTypes, bindings);
      const receiverObject = stepArrayElement(receiverType);
      if (receiverObject !== undefined && receiverObject !== "lines") {
        if (!isKnownStepAssignmentField(receiverObject, value.name)) {
          return `Invalid assignment member at ${path}`;
        }
      }
    }
    return validateAssignmentValue(
      value.receiver,
      `${path}.receiver`,
      variables,
      bindings,
      variableTypes,
    );
  }
  if (!writableReceiver(value.receiver, variableTypes, bindings)) {
    return `Assignment index receiver is not writable at ${path}`;
  }
  const receiverError = validateAssignmentValue(
    value.receiver,
    `${path}.receiver`,
    variables,
    bindings,
    variableTypes,
  );
  return (
    receiverError ??
    validateAssignmentValue(value.index, `${path}.index`, variables, bindings, variableTypes)
  );
}

/** Validate one expression and then enforce the expectation of its owning slot. */
function validateAssignmentValue(
  value: unknown,
  path: string,
  variables: ReadonlySet<string> = new Set(),
  bindings: ReadonlyMap<string, "lines" | "notes" | "events"> = new Map(),
  variableTypes: ReadonlyMap<string, StepValueType> = new Map(),
  expected?: StepValueExpectation,
): string | null {
  const shapeError = validateAssignmentValueShape(value, path, variables, bindings, variableTypes);
  if (shapeError) {
    return shapeError;
  }
  if (
    expected !== undefined &&
    !stepValueTypeMatches(inferStepValueType(value, variableTypes, bindings), expected)
  ) {
    const expectationName = stepValueExpectationName(expected);
    const article = /^[aeiou]/u.test(expectationName) ? "an" : "a";
    return `Expression at ${path} must produce ${article} ${expectationName}`;
  }
  return null;
}

/** Validate the structured expression tree without parsing or executing source text. */
function validateAssignmentValueShape(
  value: unknown,
  path: string,
  variables: ReadonlySet<string> = new Set(),
  bindings: ReadonlyMap<string, "lines" | "notes" | "events"> = new Map(),
  variableTypes: ReadonlyMap<string, StepValueType> = new Map(),
): string | null {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return null;
  }
  if (Array.isArray(value)) {
    for (const [index, child] of value.entries()) {
      const error = validateAssignmentValue(
        child,
        `${path}[${index}]`,
        variables,
        bindings,
        variableTypes,
      );
      if (error) {
        return error;
      }
    }
    return null;
  }
  if (!isRecord(value)) {
    return `Invalid assignment expression at ${path}`;
  }
  const keys = Object.keys(value);
  if (
    keys.length === 1 &&
    ((typeof value.parameter === "string" && value.parameter.trim().length > 0) ||
      (typeof value.expression === "string" && value.expression.trim().length > 0))
  ) {
    return null;
  }
  if (typeof value.kind !== "string") {
    return `Invalid assignment expression at ${path}`;
  }
  switch (value.kind) {
    case "numberList":
      return Array.isArray(value.items) &&
        value.items.length <= 256 &&
        value.items.every((item) => typeof item === "number" && Number.isFinite(item))
        ? null
        : `Invalid number list at ${path}`;
    case "binding":
      return isStepBindingName(value.name) &&
        (value.object === "lines" || value.object === "notes" || value.object === "events") &&
        bindings.get(value.name) === value.object
        ? null
        : `Unknown assignment binding at ${path}`;
    case "object":
      return (value.object === "lines" || value.object === "notes" || value.object === "events") &&
        isChartObjectId(value.id)
        ? null
        : `Invalid chart object reference at ${path}`;
    case "metadata":
    case "trigger":
      return null;
    case "member":
      if (typeof value.name !== "string" || value.name.length === 0) {
        return `Invalid member expression at ${path}`;
      }
      {
        const receiverType = inferStepValueType(value.receiver, variableTypes, bindings);
        if (
          receiverType.kind === "object" &&
          receiverType.name === "selection" &&
          !["lines", "notes", "events"].includes(value.name)
        ) {
          return `Unknown ${receiverType.name} property at ${path}`;
        }
        if (
          receiverType.kind === "object" &&
          receiverType.name === "chart" &&
          ![
            "lines",
            "notes",
            "events",
            "bpmList",
            "lineGroups",
            "markers",
            "effects",
            "shaderEvents",
            "blockAreas",
            "division",
          ].includes(value.name)
        ) {
          return `Unknown ${receiverType.name} property at ${path}`;
        }
        if (
          receiverType.kind === "object" &&
          receiverType.name === "trigger" &&
          !["kind", "text", "number", "tokens", "key", "phase"].includes(value.name)
        ) {
          return `Unknown trigger property at ${path}`;
        }
      }
      if (value.extension !== undefined) {
        const field = expressionRegistry.field(value.extension as ExpressionRegistrationRef);
        if (!field || field.name !== value.name) {
          return `Unknown Extension member at ${path}`;
        }
        const receiverObject = knownReceiverObject(value.receiver, variableTypes, bindings);
        if (receiverObject !== undefined && receiverObject !== field.object) {
          return `Extension member ${value.name} expects a ${field.object} receiver at ${path}`;
        }
      } else {
        const receiverType = inferStepValueType(value.receiver, variableTypes, bindings);
        const receiverObject = stepArrayElement(receiverType);
        if (receiverObject !== undefined && receiverObject !== "lines") {
          if (!isKnownStepAssignmentField(receiverObject, value.name)) {
            return `Invalid assignment member at ${path}`;
          }
        }
      }
      return validateAssignmentValue(
        value.receiver,
        `${path}.receiver`,
        variables,
        bindings,
        variableTypes,
      );
    case "index":
      return (
        validateAssignmentValue(
          value.receiver,
          `${path}.receiver`,
          variables,
          bindings,
          variableTypes,
        ) ??
        validateAssignmentValue(value.index, `${path}.index`, variables, bindings, variableTypes)
      );
    case "binary": {
      const operators = new Set([
        "add",
        "subtract",
        "multiply",
        "divide",
        "modulo",
        "equal",
        "notEqual",
        "less",
        "lessOrEqual",
        "greater",
        "greaterOrEqual",
        "and",
        "or",
      ]);
      if (typeof value.operator !== "string" || !operators.has(value.operator)) {
        return `Invalid binary operator at ${path}`;
      }
      return (
        validateAssignmentValue(value.left, `${path}.left`, variables, bindings, variableTypes) ??
        validateAssignmentValue(value.right, `${path}.right`, variables, bindings, variableTypes)
      );
    }
    case "unary": {
      const operators = new Set(["negate", "not"]);
      if (typeof value.operator !== "string" || !operators.has(value.operator)) {
        return `Invalid unary operator at ${path}`;
      }
      return validateAssignmentValue(
        value.value,
        `${path}.value`,
        variables,
        bindings,
        variableTypes,
      );
    }
    case "selection":
      return Object.keys(value).every((key) => key === "kind")
        ? null
        : `Unsupported assignment expression at ${path}`;
    case "chart": {
      if (
        !Object.keys(value).every((key) => ["kind", "judgeLine", "layer", "type"].includes(key))
      ) {
        return `Unsupported assignment expression at ${path}`;
      }
      if (value.judgeLine !== undefined) {
        const error = validateAssignmentValue(
          value.judgeLine,
          `${path}.judgeLine`,
          variables,
          bindings,
          variableTypes,
        );
        if (error) {
          return error;
        }
      }
      if (value.layer !== undefined) {
        const error = validateAssignmentValue(
          value.layer,
          `${path}.layer`,
          variables,
          bindings,
          variableTypes,
        );
        if (error) {
          return error;
        }
      }
      return typeof value.type === "undefined" ||
        typeof value.type === "string" ||
        Number.isSafeInteger(value.type)
        ? null
        : `Invalid chart expression type at ${path}`;
    }
    case "method": {
      const method = String(value.method);
      const builtin =
        isFormulaMath(method) ||
        isStepCollectionMethod(method) ||
        isStepStringMethod(method) ||
        isStepTypePredicateMethod(method);
      if (
        !builtin &&
        (!value.extension ||
          !expressionRegistry.method(value.extension as ExpressionRegistrationRef))
      ) {
        return `Invalid collection method at ${path}`;
      }
      if (
        value.extension &&
        !expressionRegistry.method(value.extension as ExpressionRegistrationRef)
      ) {
        return `Unknown Extension method at ${path}`;
      }
      const receiver = stepMethodReceiver(value as unknown as StepMethodExpression);
      if (receiver === undefined) {
        return `Method ${String(value.method)} needs a receiver at ${path}`;
      }
      const receiverObject = knownReceiverObject(receiver, variableTypes, bindings);
      const receiverType = inferStepValueType(receiver, variableTypes, bindings);
      if (isStepTypePredicateMethod(method)) {
        if (value.args !== undefined && (!Array.isArray(value.args) || value.args.length > 0)) {
          return `Type predicate ${method} takes no arguments at ${path}`;
        }
        return validateAssignmentValue(
          receiver,
          `${path}.receiver`,
          variables,
          bindings,
          variableTypes,
        );
      }
      if (
        isFormulaMath(method) &&
        receiverType.kind === "primitive" &&
        receiverType.name === "number"
      ) {
        const args = value.args;
        if (
          (method === "min" || method === "max") &&
          (args === undefined || (Array.isArray(args) && args.length === 0))
        ) {
          return null;
        }
        if (!Array.isArray(args) || args.length !== formulaMathArity[method]) {
          return `Invalid numeric method arguments at ${path}`;
        }
        for (const [index, argument] of args.entries()) {
          const error = validateAssignmentValue(
            argument,
            `${path}.args[${index}]`,
            variables,
            bindings,
            variableTypes,
            stepPrimitiveType("number"),
          );
          if (error) {
            return error;
          }
        }
        return null;
      }
      const isDynamicReceiver = isUnknownStepValueType(receiverType) || receiverType.kind === "any";
      const isStringReceiver = receiverType.kind === "primitive" && receiverType.name === "string";
      if (isStepStringMethod(String(value.method))) {
        if (!isStringReceiver && !isDynamicReceiver) {
          return `String method ${String(value.method)} needs a string receiver at ${path}`;
        }
      } else if (
        !isArrayStepValueType(receiverType) &&
        receiverObject === undefined &&
        !isDynamicReceiver
      ) {
        return `Collection method ${String(value.method)} needs an array receiver at ${path}`;
      }
      const registeredMethod = value.extension
        ? expressionRegistry.method(value.extension as ExpressionRegistrationRef)
        : undefined;
      if (
        registeredMethod &&
        registeredMethod.receiver !== "collection" &&
        receiverObject !== undefined &&
        registeredMethod.receiver !== receiverObject
      ) {
        return `Extension method ${registeredMethod.name} expects a ${registeredMethod.receiver} receiver at ${path}`;
      }
      const collectionError = validateAssignmentValue(
        receiver,
        `${path}.receiver`,
        variables,
        bindings,
        variableTypes,
        isStepStringMethod(String(value.method)) ? stepPrimitiveType("string") : { kind: "array" },
      );
      if (collectionError) {
        return collectionError;
      }
      if (value.args !== undefined) {
        if (!Array.isArray(value.args)) {
          return `Method arguments must be an array at ${path}`;
        }
        for (const [index, argument] of value.args.entries()) {
          const error = validateAssignmentValue(
            argument,
            `${path}.args[${index}]`,
            variables,
            bindings,
            variableTypes,
          );
          if (error) {
            return error;
          }
        }
      }
      return isStepStringMethod(String(value.method)) ||
        value.method === "count" ||
        (isArrayStepValueType(receiverType) &&
          receiverType.numeric === true &&
          isStepCollectionMethod(method)) ||
        value.extension !== undefined ||
        (Array.isArray(value.args) && typeof value.args[0] === "string")
        ? null
        : `Collection method ${value.method} needs a field at ${path}`;
    }
    case "conditional":
      return (
        validateAssignmentValue(
          value.condition,
          `${path}.condition`,
          variables,
          bindings,
          variableTypes,
          stepPrimitiveType("boolean"),
        ) ??
        validateAssignmentValue(
          value.whenTrue,
          `${path}.whenTrue`,
          variables,
          bindings,
          variableTypes,
        ) ??
        validateAssignmentValue(
          value.whenFalse,
          `${path}.whenFalse`,
          variables,
          bindings,
          variableTypes,
        )
      );
    case "beatOffset":
      return Number.isFinite(value.numerator) &&
        (value.denominator === "lineCount" ||
          value.denominator === "division" ||
          (Number.isFinite(value.denominator) && value.denominator !== 0))
        ? validateAssignmentValue(value.value, `${path}.value`, variables, bindings, variableTypes)
        : `Invalid beat offset expression at ${path}`;
    case "entityId":
      return (value.entity === "lines" || value.entity === "notes" || value.entity === "events") &&
        typeof value.value === "string" &&
        value.value.trim().length > 0
        ? null
        : `Invalid entityId reference at ${path}`;
    case "target": {
      if (value.entity !== "line" && value.entity !== "note" && value.entity !== "event") {
        return `Invalid semantic target reference at ${path}`;
      }
      if (!isRecord(value.target) || typeof value.target.mode !== "string") {
        return `Invalid semantic target reference at ${path}`;
      }
      const ref = value.target;
      switch (ref.mode) {
        case "binding":
        case "param":
        case "lineByName":
          return typeof ref.name === "string" && ref.name.trim().length > 0
            ? null
            : `Invalid semantic target reference at ${path}`;
        case "lineByIndex":
          return typeof ref.index === "number" && Number.isInteger(ref.index) && ref.index >= 0
            ? null
            : `Invalid semantic target reference at ${path}`;
        case "selection":
          return (ref.entity === "line" || ref.entity === "note" || ref.entity === "event") &&
            (ref.index === undefined ||
              (typeof ref.index === "number" && Number.isInteger(ref.index) && ref.index >= 0))
            ? null
            : `Invalid semantic target reference at ${path}`;
        default:
          return `Invalid semantic target reference at ${path}`;
      }
    }
    case "identifier":
      if (!isStepBindingName(value.name)) {
        return `Invalid identifier reference at ${path}`;
      }
      return variables.has(value.name) ||
        bindings.has(value.name) ||
        value.name === "selection" ||
        value.name === "chart" ||
        value.name === "metadata" ||
        value.name === "trigger"
        ? null
        : `Unknown step identifier at ${path}: ${value.name}`;
    case "variable":
      if (!isStepVariableName(value.name)) {
        return `Invalid variable reference at ${path}`;
      }
      return variables.has(value.name) || bindings.has(value.name)
        ? null
        : `Unknown step variable at ${path}: ${value.name}`;
    case "inlineVariable":
      return expressionRegistry.inlineVariable(value.extension as ExpressionRegistrationRef)
        ? null
        : `Unknown Extension inline variable at ${path}`;
    default:
      return `Unsupported assignment expression at ${path}`;
  }
}
/** Keep loop bindings inside the expression language, never inside JavaScript. */
function isStepBindingName(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/u.test(value);
}

/** Keep named variables distinct from host-provided pseudo objects. */
function isStepVariableName(value: unknown): value is string {
  return (
    isStepBindingName(value) && !new Set(["self", "selection", "metadata", "params"]).has(value)
  );
}

/** Escape a string using the script language's own string literal rules. */
export function escapeStepString(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}
