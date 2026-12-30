/** Core script compiler module.
 * Runtime guards for untrusted input.
 *
 * Everything the compiler accepts arrives as `unknown`: a persisted script, an
 * Extension contribution, an IPC payload. These guards decide whether a value has
 * the canonical shape. There is one language, so a value that does not match it is
 * malformed input rather than an older dialect to translate.
 */

import type { Expression, Statement } from "./ast.ts";

/** Maximum allowed expression nesting depth before the guard rejects input. */
export const MAX_EXPRESSION_DEPTH = 64;

/** Maximum allowed statement nesting depth before the guard rejects input. */
export const MAX_STATEMENT_DEPTH = 32;

/** Property keys that must never be accessed or written via script fields or members. */
const UNSAFE_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/** Return whether a property key could traverse or pollute JavaScript prototypes. */
export function isUnsafePropertyKey(key: string): boolean {
  return UNSAFE_PROPERTY_KEYS.has(key);
}

/** The reason a value did not have a canonical shape. */
export interface ShapeRejection {
  readonly reason:
    "notAnObject" | "unknownKind" | "missingField" | "wrongFieldType" | "depthExceeded";
  /** The dotted path to the offending value, relative to the guarded root. */
  readonly path: string;
  /** The offending value, for a message. */
  readonly detail: string;
}

/** The result of a shape guard. */
export type ShapeResult =
  { readonly ok: true } | { readonly ok: false; readonly rejection: ShapeRejection };

const OK: ShapeResult = Object.freeze({ ok: true });

/** Return whether a value is a non-array object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Check that a value is a program-shaped object with a statement list. */
export function checkProgramShape(value: unknown): ShapeResult {
  if (!isRecord(value)) {
    return reject("notAnObject", "", "a program is an object");
  }
  if (typeof value.name !== "string") {
    return reject("missingField", "name", "a program needs a name");
  }
  if (typeof value.source !== "string") {
    return reject("missingField", "source", "a program needs its source text");
  }
  if (!Array.isArray(value.statements)) {
    return reject("missingField", "statements", "a program needs a statement list");
  }
  if (value.procedures !== undefined) {
    if (!Array.isArray(value.procedures)) {
      return reject("wrongFieldType", "procedures", "procedures must be an array");
    }
    for (const [index, procedure] of value.procedures.entries()) {
      if (
        !isRecord(procedure) ||
        typeof procedure.id !== "string" ||
        !Array.isArray(procedure.statements)
      ) {
        return reject(
          "missingField",
          `procedures/${index}`,
          "a procedure needs an id and statements",
        );
      }
      if (procedure.name !== undefined && typeof procedure.name !== "string") {
        return reject(
          "wrongFieldType",
          `procedures/${index}/name`,
          "a procedure name must be a string",
        );
      }
      const result = checkStatements(procedure.statements, `procedures/${index}`);
      if (!result.ok) {
        return result;
      }
    }
  }
  return checkStatements(value.statements, "");
}

/** Check a statement list at `base`. */
export function checkStatements(value: readonly unknown[], base: string, depth = 0): ShapeResult {
  if (depth > MAX_STATEMENT_DEPTH) {
    return reject(
      "depthExceeded",
      base,
      `statement nesting exceeds maximum depth of ${MAX_STATEMENT_DEPTH}`,
    );
  }
  for (const [index, statement] of value.entries()) {
    const result = checkStatement(statement, `${base}/${index}`, depth);
    if (!result.ok) {
      return result;
    }
  }
  return OK;
}

/** Check one statement. */
export function checkStatement(value: unknown, path: string, depth = 0): ShapeResult {
  if (depth > MAX_STATEMENT_DEPTH) {
    return reject(
      "depthExceeded",
      path,
      `statement nesting exceeds maximum depth of ${MAX_STATEMENT_DEPTH}`,
    );
  }
  if (!isRecord(value)) {
    return reject("notAnObject", path, "a statement is an object");
  }
  if (typeof value.op !== "string") {
    return reject("missingField", `${path}/op`, "a statement needs an op");
  }
  if (typeof value.range !== "object" || value.range === null) {
    return reject("missingField", `${path}/range`, "a statement needs a source range");
  }
  switch (value.op) {
    case "assign":
      return checkTargetThenValue(value.target, value.value, path);
    case "define":
    case "set":
      if (typeof value.name !== "string") {
        return reject("missingField", `${path}/name`, "a variable statement needs a name");
      }
      return checkExpression(value.value, `${path}/value`);
    case "notice":
      if (typeof value.message !== "string") {
        return reject("missingField", `${path}/message`, "a notice needs a message");
      }
      return OK;
    case "goto":
      if (typeof value.target !== "string" || value.target.length === 0) {
        return reject("missingField", `${path}/target`, "a goto needs a procedure target");
      }
      return OK;
    case "if":
      return first(
        checkExpression(value.condition, `${path}/condition`),
        checkBody(value.then, `${path}/then`, depth + 1),
        value.otherwise === undefined
          ? OK
          : checkBody(value.otherwise, `${path}/otherwise`, depth + 1),
      );
    case "forEach":
      if (typeof value.binding !== "string") {
        return reject("missingField", `${path}/binding`, "a for-each needs a binding name");
      }
      return first(
        checkExpression(value.source, `${path}/source`),
        checkBody(value.body, `${path}/body`, depth + 1),
      );
    case "repeat":
      return first(
        checkExpression(value.count, `${path}/count`),
        checkBody(value.body, `${path}/body`, depth + 1),
      );
    case "create":
      if (value.object !== "lines" && value.object !== "notes" && value.object !== "events") {
        return reject(
          "wrongFieldType",
          `${path}/object`,
          "a create targets lines, notes, or events",
        );
      }
      if (typeof value.binding !== "string") {
        return reject("missingField", `${path}/binding`, "a create needs the name for its handle");
      }
      return checkFields(value.fields, `${path}/fields`);
    case "update":
      if (value.object !== "lines" && value.object !== "notes" && value.object !== "events") {
        return reject(
          "wrongFieldType",
          `${path}/object`,
          "an update targets lines, notes, or events",
        );
      }
      return first(
        checkExpression(value.id, `${path}/id`),
        checkFields(value.fields, `${path}/fields`),
      );
    case "delete":
      if (value.object !== "lines" && value.object !== "notes" && value.object !== "events") {
        return reject(
          "wrongFieldType",
          `${path}/object`,
          "a delete targets lines, notes, or events",
        );
      }
      return checkExpression(value.id, `${path}/id`);
    case "move":
      if (value.object !== "notes" && value.object !== "events") {
        return reject("wrongFieldType", `${path}/object`, "a move targets notes or events");
      }
      return first(
        checkExpression(value.id, `${path}/id`),
        value.lineId === undefined ? OK : checkExpression(value.lineId, `${path}/lineId`),
        value.lineIndex === undefined ? OK : checkExpression(value.lineIndex, `${path}/lineIndex`),
        value.eventType === undefined ? OK : checkExpression(value.eventType, `${path}/eventType`),
        value.layer === undefined ? OK : checkExpression(value.layer, `${path}/layer`),
        value.fields === undefined ? OK : checkFields(value.fields, `${path}/fields`),
      );
    case "clone":
      if (value.object !== "notes" && value.object !== "events") {
        return reject("wrongFieldType", `${path}/object`, "a clone targets notes or events");
      }
      if (value.as !== undefined && typeof value.as !== "string") {
        return reject("wrongFieldType", `${path}/as`, "clone binding name must be a string");
      }
      return first(
        checkExpression(value.id, `${path}/id`),
        value.lineId === undefined ? OK : checkExpression(value.lineId, `${path}/lineId`),
        value.lineIndex === undefined ? OK : checkExpression(value.lineIndex, `${path}/lineIndex`),
        value.eventType === undefined ? OK : checkExpression(value.eventType, `${path}/eventType`),
        value.layer === undefined ? OK : checkExpression(value.layer, `${path}/layer`),
        value.fields === undefined ? OK : checkFields(value.fields, `${path}/fields`),
      );
    case "setSelection":
      if (
        value.mode !== "set" &&
        value.mode !== "add" &&
        value.mode !== "remove" &&
        value.mode !== "clear"
      ) {
        return reject(
          "wrongFieldType",
          `${path}/mode`,
          "setSelection mode must be set, add, remove, or clear",
        );
      }
      if (
        value.object !== undefined &&
        value.object !== "lines" &&
        value.object !== "notes" &&
        value.object !== "events"
      ) {
        return reject(
          "wrongFieldType",
          `${path}/object`,
          "setSelection object must be lines, notes, or events",
        );
      }
      return value.target === undefined ? OK : checkExpression(value.target, `${path}/target`);
    case "switchLine":
      return checkExpression(value.target, `${path}/target`);
    case "setBpm":
      if (
        value.action !== undefined &&
        value.action !== "set" &&
        value.action !== "add" &&
        value.action !== "update" &&
        value.action !== "remove"
      ) {
        return reject(
          "wrongFieldType",
          `${path}/action`,
          "setBpm action must be set, add, update, or remove",
        );
      }
      return first(
        checkExpression(value.startTime, `${path}/startTime`),
        value.bpm === undefined ? OK : checkExpression(value.bpm, `${path}/bpm`),
      );
    case "lineGroup":
      if (
        value.action !== "create" &&
        value.action !== "assign" &&
        value.action !== "createAndAssign"
      ) {
        return reject(
          "wrongFieldType",
          `${path}/action`,
          "lineGroup action must be create, assign, or createAndAssign",
        );
      }
      return first(
        checkExpression(value.group, `${path}/group`),
        value.lines === undefined ? OK : checkExpression(value.lines, `${path}/lines`),
      );
    case "marker":
      if (value.action !== "create" && value.action !== "update" && value.action !== "delete") {
        return reject(
          "wrongFieldType",
          `${path}/action`,
          "marker action must be create, update, or delete",
        );
      }
      if (value.as !== undefined && typeof value.as !== "string") {
        return reject("wrongFieldType", `${path}/as`, "marker binding name must be a string");
      }
      return first(
        value.id === undefined ? OK : checkExpression(value.id, `${path}/id`),
        value.beat === undefined ? OK : checkExpression(value.beat, `${path}/beat`),
        value.name === undefined ? OK : checkExpression(value.name, `${path}/name`),
        value.color === undefined ? OK : checkExpression(value.color, `${path}/color`),
      );
    case "batchEdit":
      return first(
        checkExpression(value.target, `${path}/target`),
        isRecord(value.recipe) && value.recipe.mode === "edit"
          ? OK
          : reject("wrongFieldType", `${path}/recipe`, "batch edit recipe must be an edit record"),
      );
    case "cloneEvents":
      return first(
        checkExpression(value.target, `${path}/target`),
        isRecord(value.recipe) &&
          value.recipe.mode === "clone" &&
          typeof value.recipe.division === "number" &&
          Number.isFinite(value.recipe.division)
          ? OK
          : reject("wrongFieldType", `${path}/recipe`, "clone events recipe is invalid"),
      );
    case "shaderEvent":
    case "effect":
      if (value.action !== "create" && value.action !== "update" && value.action !== "delete") {
        return reject(
          "wrongFieldType",
          `${path}/action`,
          `${value.op} action must be create, update, or delete`,
        );
      }
      if (value.as !== undefined && typeof value.as !== "string") {
        return reject("wrongFieldType", `${path}/as`, `${value.op} binding name must be a string`);
      }
      return first(
        value.id === undefined ? OK : checkExpression(value.id, `${path}/id`),
        value.shader === undefined ? OK : checkExpression(value.shader, `${path}/shader`),
        value.line === undefined ? OK : checkExpression(value.line, `${path}/line`),
        value.startTime === undefined ? OK : checkExpression(value.startTime, `${path}/startTime`),
        value.endTime === undefined ? OK : checkExpression(value.endTime, `${path}/endTime`),
        value.global === undefined ? OK : checkExpression(value.global, `${path}/global`),
        value.order === undefined ? OK : checkExpression(value.order, `${path}/order`),
        value.vars === undefined ? OK : checkFields(value.vars, `${path}/vars`),
      );
    case "blockArea":
      if (
        value.action !== "create" &&
        value.action !== "update" &&
        value.action !== "delete" &&
        value.action !== "addInterval" &&
        value.action !== "setEvents"
      ) {
        return reject(
          "wrongFieldType",
          `${path}/action`,
          "blockArea action must be create, update, delete, addInterval, or setEvents",
        );
      }
      if (value.as !== undefined && typeof value.as !== "string") {
        return reject("wrongFieldType", `${path}/as`, "blockArea binding name must be a string");
      }
      return first(
        value.target === undefined ? OK : checkExpression(value.target, `${path}/target`),
        value.fields === undefined ? OK : checkFields(value.fields, `${path}/fields`),
        value.startTime === undefined ? OK : checkExpression(value.startTime, `${path}/startTime`),
        value.endTime === undefined ? OK : checkExpression(value.endTime, `${path}/endTime`),
        value.readyFlash === undefined
          ? OK
          : checkExpression(value.readyFlash, `${path}/readyFlash`),
        value.readyFlashBeats === undefined
          ? OK
          : checkExpression(value.readyFlashBeats, `${path}/readyFlashBeats`),
        value.replace === undefined ? OK : checkExpression(value.replace, `${path}/replace`),
        value.track === undefined ? OK : checkExpression(value.track, `${path}/track`),
        value.mode === undefined ? OK : checkExpression(value.mode, `${path}/mode`),
        value.startValue === undefined
          ? OK
          : checkExpression(value.startValue, `${path}/startValue`),
        value.endValue === undefined ? OK : checkExpression(value.endValue, `${path}/endValue`),
        value.easingType === undefined
          ? OK
          : checkExpression(value.easingType, `${path}/easingType`),
      );
    default:
      return reject("unknownKind", path, `the unknown statement op "${String(value.op)}"`);
  }
}

/** Check the record a create or update fills: a list of named values. */
function checkFields(value: unknown, path: string): ShapeResult {
  if (!Array.isArray(value)) {
    return reject("missingField", path, "a create or update needs its fields");
  }
  for (const [index, entry] of value.entries()) {
    if (!isRecord(entry) || typeof entry.field !== "string") {
      return reject("missingField", `${path}/${index}/field`, "a field entry needs its name");
    }
    if (isUnsafePropertyKey(entry.field)) {
      return reject(
        "wrongFieldType",
        `${path}/${index}/field`,
        `unsafe field name "${entry.field}" is not allowed`,
      );
    }
    const result = checkExpression(entry.value, `${path}/${index}/value`, 0);
    if (!result.ok) {
      return result;
    }
  }
  return OK;
}

/** A statement body must be an array; anything else is a shape error, not an empty body. */
function checkBody(value: unknown, path: string, depth: number): ShapeResult {
  if (!Array.isArray(value)) {
    return reject("wrongFieldType", path, "a statement body must be a statement list");
  }
  return checkStatements(value, path, depth);
}

/** Check an assignment target, then its value. */
function checkTargetThenValue(target: unknown, value: unknown, path: string): ShapeResult {
  if (!isRecord(target) || (target.kind !== "member" && target.kind !== "index")) {
    return reject("missingField", `${path}/target`, "an assignment target is a member or index");
  }
  return first(checkExpression(target, `${path}/target`), checkExpression(value, `${path}/value`));
}

/** Return the first failed guard, or OK when all pass. */
function first(...results: readonly ShapeResult[]): ShapeResult {
  return results.find((result) => !result.ok) ?? OK;
}

/** Check one expression. */
export function checkExpression(value: unknown, path: string, depth = 0): ShapeResult {
  if (depth > MAX_EXPRESSION_DEPTH) {
    return reject(
      "depthExceeded",
      path,
      `expression nesting exceeds maximum depth of ${MAX_EXPRESSION_DEPTH}`,
    );
  }
  if (!isRecord(value)) {
    return reject("notAnObject", path, "an expression is an object");
  }
  if (typeof value.kind !== "string") {
    return reject("missingField", `${path}/kind`, "an expression needs a kind");
  }
  switch (value.kind) {
    case "literal":
      if (!("value" in value)) {
        return reject("missingField", `${path}/value`, "a literal needs a value");
      }
      if (
        value.literalKind === "numberList" &&
        (!Array.isArray(value.value) ||
          value.value.length > 256 ||
          !value.value.every((item) => typeof item === "number" && Number.isFinite(item)))
      ) {
        return reject(
          "missingField",
          `${path}/value`,
          "a number list needs at most 256 finite numbers",
        );
      }
      return "range" in value
        ? OK
        : reject("missingField", `${path}/range`, "a literal needs a range");
    case "target":
      return checkTargetExpression(value, path);
    case "parameter":
      return typeof value.name === "string"
        ? OK
        : reject("missingField", `${path}/name`, "a parameter reference needs a name");
    case "identifier":
      return typeof value.name === "string"
        ? OK
        : reject("missingField", `${path}/name`, "an identifier needs a name");
    case "member":
      if (typeof value.name !== "string") {
        return reject("missingField", `${path}/name`, "a member needs a name");
      }
      if (isUnsafePropertyKey(value.name)) {
        return reject(
          "wrongFieldType",
          `${path}/name`,
          `unsafe member name "${value.name}" is not allowed`,
        );
      }
      return checkExpression(value.receiver, `${path}/receiver`, depth + 1);
    case "index":
      return first(
        checkExpression(value.receiver, `${path}/receiver`, depth + 1),
        checkExpression(value.index, `${path}/index`, depth + 1),
      );
    case "binary":
      return first(
        checkExpression(value.left, `${path}/left`, depth + 1),
        checkExpression(value.right, `${path}/right`, depth + 1),
      );
    case "unary":
      return checkExpression(value.operand, `${path}/operand`, depth + 1);
    case "method":
      if (!Array.isArray(value.args)) {
        return reject("missingField", `${path}/args`, "a method call needs an argument list");
      }
      return first(
        checkExpression(value.receiver, `${path}/receiver`, depth + 1),
        checkExpressions(value.args, `${path}/args`, depth + 1),
      );
    case "conditional":
      return first(
        checkExpression(value.condition, `${path}/condition`, depth + 1),
        checkExpression(value.whenTrue, `${path}/whenTrue`, depth + 1),
        checkExpression(value.whenFalse, `${path}/whenFalse`, depth + 1),
      );
    default:
      return reject("unknownKind", path, `the unknown expression kind "${String(value.kind)}"`);
  }
}

/** Check a list of expressions. */
export function checkExpressions(value: readonly unknown[], base: string, depth = 0): ShapeResult {
  for (const [index, item] of value.entries()) {
    const result = checkExpression(item, `${base}/${index}`, depth);
    if (!result.ok) {
      return result;
    }
  }
  return OK;
}

/** Check a semantic entity target expression. */
function checkTargetExpression(value: Record<string, unknown>, path: string): ShapeResult {
  const entity = value.entity;
  if (entity !== "line" && entity !== "note" && entity !== "event") {
    return reject("wrongFieldType", `${path}/entity`, "a target must name line, note, or event");
  }
  if (!isRecord(value.target) || typeof value.target.mode !== "string") {
    return reject("missingField", `${path}/target`, "a target needs a semantic reference");
  }
  const ref = value.target;
  switch (ref.mode) {
    case "binding":
    case "param":
    case "lineByName":
      if (typeof ref.name !== "string" || !ref.name.trim()) {
        return reject("missingField", `${path}/target/name`, `target ${ref.mode} needs a name`);
      }
      break;
    case "lineByIndex":
      if (typeof ref.index !== "number" || !Number.isInteger(ref.index) || ref.index < 0) {
        return reject(
          "wrongFieldType",
          `${path}/target/index`,
          "lineByIndex requires a non-negative integer index",
        );
      }
      break;
    case "selection":
      if (ref.entity !== "line" && ref.entity !== "note" && ref.entity !== "event") {
        return reject(
          "wrongFieldType",
          `${path}/target/entity`,
          "selection target must name line, note, or event",
        );
      }
      if (
        ref.index !== undefined &&
        (typeof ref.index !== "number" || !Number.isInteger(ref.index) || ref.index < 0)
      ) {
        return reject(
          "wrongFieldType",
          `${path}/target/index`,
          "selection target index must be a non-negative integer",
        );
      }
      break;
    default:
      return reject(
        "unknownKind",
        `${path}/target/mode`,
        `the unknown semantic target mode "${String(ref.mode)}"`,
      );
  }
  return "range" in value ? OK : reject("missingField", `${path}/range`, "a target needs a range");
}

/** Build one rejection. */
function reject(reason: ShapeRejection["reason"], path: string, detail: string): ShapeResult {
  return Object.freeze({ ok: false, rejection: Object.freeze({ reason, path, detail }) });
}

/** Return whether a value is a canonical statement, for callers holding `unknown`. */
export function asStatement(value: unknown): Statement | undefined {
  return checkStatement(value, "").ok ? (value as Statement) : undefined;
}

/** Return whether a value is a canonical expression, for callers holding `unknown`. */
export function asExpression(value: unknown): Expression | undefined {
  return checkExpression(value, "").ok ? (value as Expression) : undefined;
}
