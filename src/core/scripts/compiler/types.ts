/** Core script compiler module.
 * The script compiler's type algebra.
 *
 * A type is one of five shapes: primitive, array, object, unknown, or error. The
 * algebra deliberately has no `value`, `any`, or `collection` member: those are
 * escape hatches that let an untyped graph satisfy every slot, which is exactly
 * what the compiler exists to prevent. `unknown` is the honest answer for a
 * value whose type wins inference (a parameter, a conditional join), and an
 * obligation to document it as dynamic. `error` marks an expression that already
 * reported diagnostics, so callers never report a cascade on top of it.
 *
 * Structural equality is used everywhere a type is compared, so every
 * constructor in this module is pure and returns a fresh immutable value.
 */

/** The primitive type names a script value can have. */
export type PrimitiveName = "number" | "string" | "boolean" | "beat" | "color";

/** One primitive type. */
export interface PrimitiveType {
  readonly kind: "primitive";
  readonly name: PrimitiveName;
}

/** An array type carrying its element type. */
export interface ArrayType {
  readonly kind: "array";
  readonly element: Type;
}

/** The chart entity families whose runtime values are UUID strings. */
export type EntityName = "line" | "note" | "event";

/** A compile-time label on a runtime UUID string. */
export interface EntityIdType {
  readonly kind: "entityId";
  readonly entity: EntityName;
}

/** The compiler's context and schema namespaces. Entity records are not values. */
export type ObjectName =
  | "selection"
  | "chart"
  | "lines"
  | "notes"
  | "events"
  | "metadata"
  | "bpm"
  | "controlPoint"
  | "marker"
  | "shaderEffect"
  | "blockArea";

/** One object type: a chart context, a chart object, or a chart record. */
export interface ObjectType {
  readonly kind: "object";
  readonly name: ObjectName;
}

/** A value whose type cannot be known statically. */
export interface UnknownType {
  readonly kind: "unknown";
  /** Why the type is unknown, for diagnostics. Empty when nothing to explain. */
  readonly reason: string;
}

/** An expression that already failed to type-check. */
export interface ErrorType {
  readonly kind: "error";
}

/** The complete type algebra. */
export type Type = PrimitiveType | ArrayType | EntityIdType | ObjectType | UnknownType | ErrorType;

/** An object that can appear as an array element. */
export type ChartObjectName = "lines" | "notes" | "events";

/** The names of every primitive type, in diagnostic-stable order. */
export const PRIMITIVE_NAMES: readonly PrimitiveName[] = Object.freeze([
  "number",
  "string",
  "boolean",
  "beat",
  "color",
]);

/** Construct one primitive type. */
export function primitive(name: PrimitiveName): PrimitiveType {
  return Object.freeze({ kind: "primitive", name });
}

/** Construct one object type. */
export function objectType(name: ObjectName): ObjectType {
  return Object.freeze({ kind: "object", name });
}

/** Construct one array type. */
export function arrayOf(element: Type): ArrayType {
  return Object.freeze({ kind: "array", element });
}

/** Construct the compile-time type of one UUID-valued chart entity. */
export function entityId(entity: EntityName): EntityIdType {
  return Object.freeze({ kind: "entityId", entity });
}

/** Construct the unknown type with a stated reason. */
export function unknown(reason: string): UnknownType {
  return Object.freeze({ kind: "unknown", reason });
}

/** The one error type value. */
export const ERROR_TYPE: ErrorType = Object.freeze({ kind: "error" });

/** Well-known primitive types, so call sites do not rebuild them. */
export const NUMBER: PrimitiveType = primitive("number");
export const STRING: PrimitiveType = primitive("string");
export const BOOLEAN: PrimitiveType = primitive("boolean");
export const BEAT: PrimitiveType = primitive("beat");
export const COLOR: PrimitiveType = primitive("color");

/** The chart object type named `name`. */
export function chartObject(name: ChartObjectName): ObjectType {
  return objectType(name);
}

/** Return whether `type` is the error type. */
export function isErrorType(type: Type): type is ErrorType {
  return type.kind === "error";
}

/** Return whether `type` is either unknown or error; neither satisfies a slot. */
export function isUnresolved(type: Type): boolean {
  return type.kind === "unknown" || type.kind === "error";
}

/** Return whether `type` is a primitive of `name`. */
export function isPrimitive(type: Type, name: PrimitiveName): boolean {
  return type.kind === "primitive" && type.name === name;
}

/** Return whether `type` is an array whose elements are UUIDs of `name`. */
export function isChartObjectArray(type: Type, name: ChartObjectName): boolean {
  const entity = name === "lines" ? "line" : name === "notes" ? "note" : "event";
  return (
    type.kind === "array" && type.element.kind === "entityId" && type.element.entity === entity
  );
}

/**
 * Compare two types structurally.
 *
 * Two unknown types are equal regardless of reason: the reason explains how a
 * value became dynamic, it is not part of the value's type.
 */
export function sameType(left: Type, right: Type): boolean {
  if (left === right) {
    return true;
  }
  if (left.kind !== right.kind) {
    return false;
  }
  switch (left.kind) {
    case "primitive":
      return left.name === (right as PrimitiveType).name;
    case "object":
      return left.name === (right as ObjectType).name;
    case "entityId":
      return left.entity === (right as EntityIdType).entity;
    case "array":
      return sameType(left.element, (right as ArrayType).element);
    case "unknown":
    case "error":
      return true;
  }
}

/**
 * Join two types for a value that can be either.
 *
 * The join is used by conditionals and is deliberately conservative: it widens
 * to unknown instead of choosing one branch, so a slot never accepts a value
 * merely because the other branch happened to fit.
 */
export function joinTypes(left: Type, right: Type): Type {
  if (isErrorType(left) || isErrorType(right)) {
    return ERROR_TYPE;
  }
  if (sameType(left, right)) {
    return left;
  }
  return unknown("the two alternatives of a conditional disagree");
}

/** Render a type for a diagnostic message. */
export function describeType(type: Type): string {
  switch (type.kind) {
    case "primitive":
      return type.name;
    case "object":
      return `context<${type.name}>`;
    case "entityId":
      return `${type.entity}Id`;
    case "array":
      return `array<${describeType(type.element)}>`;
    case "unknown":
      return type.reason ? `unknown (${type.reason})` : "unknown";
    case "error":
      return "error";
  }
}
