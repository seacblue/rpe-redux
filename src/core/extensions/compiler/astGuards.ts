/**
 * Runtime guards for untrusted input.
 *
 * Everything the compiler accepts arrives as `unknown`: a persisted script, an
 * Extension contribution, an IPC payload. These guards decide whether a value has
 * the canonical shape. There is one language, so a value that does not match it is
 * malformed input rather than an older dialect to translate.
 */

import type { Expression, Statement } from "./ast.ts";

/** The reason a value did not have a canonical shape. */
export interface ShapeRejection {
  readonly reason: "notAnObject" | "unknownKind" | "missingField" | "wrongFieldType";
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
  return checkStatements(value.statements, "");
}

/** Check a statement list at `base`. */
export function checkStatements(value: readonly unknown[], base: string): ShapeResult {
  for (const [index, statement] of value.entries()) {
    const result = checkStatement(statement, `${base}/${index}`);
    if (!result.ok) {
      return result;
    }
  }
  return OK;
}

/** Check one statement. */
export function checkStatement(value: unknown, path: string): ShapeResult {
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
    case "if":
      return first(
        checkExpression(value.condition, `${path}/condition`),
        checkStatements(asArray(value.then), `${path}/then`),
        value.otherwise === undefined
          ? OK
          : checkStatements(asArray(value.otherwise), `${path}/otherwise`),
      );
    case "forEach":
      if (typeof value.binding !== "string") {
        return reject("missingField", `${path}/binding`, "a for-each needs a binding name");
      }
      return first(
        checkExpression(value.source, `${path}/source`),
        checkStatements(asArray(value.body), `${path}/body`),
      );
    case "repeat":
      return first(
        checkExpression(value.count, `${path}/count`),
        checkStatements(asArray(value.body), `${path}/body`),
      );
    case "for":
      if (typeof value.variable !== "string") {
        return reject("missingField", `${path}/variable`, "a for loop needs an index name");
      }
      return first(
        checkExpression(value.from, `${path}/from`),
        checkExpression(value.to, `${path}/to`),
        value.step === undefined ? OK : checkExpression(value.step, `${path}/step`),
        checkStatements(asArray(value.body), `${path}/body`),
      );
    case "while":
      return first(
        checkExpression(value.condition, `${path}/condition`),
        checkStatements(asArray(value.body), `${path}/body`),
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
    const result = checkExpression(entry.value, `${path}/${index}/value`);
    if (!result.ok) {
      return result;
    }
  }
  return OK;
}

/** A statement body is an array; anything else is a shape error, not an empty body. */
function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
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
export function checkExpression(value: unknown, path: string): ShapeResult {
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
    case "parameter":
      return typeof value.name === "string"
        ? OK
        : reject("missingField", `${path}/name`, "a parameter reference needs a name");
    case "identifier":
      return typeof value.name === "string"
        ? OK
        : reject("missingField", `${path}/name`, "an identifier needs a name");
    case "member":
      return typeof value.name === "string"
        ? checkExpression(value.receiver, `${path}/receiver`)
        : reject("missingField", `${path}/name`, "a member needs a name");
    case "index":
      return first(
        checkExpression(value.receiver, `${path}/receiver`),
        checkExpression(value.index, `${path}/index`),
      );
    case "binary":
      return first(
        checkExpression(value.left, `${path}/left`),
        checkExpression(value.right, `${path}/right`),
      );
    case "unary":
      return checkExpression(value.operand, `${path}/operand`);
    case "method":
      if (!Array.isArray(value.args)) {
        return reject("missingField", `${path}/args`, "a method call needs an argument list");
      }
      return first(
        checkExpression(value.receiver, `${path}/receiver`),
        checkExpressions(value.args, `${path}/args`),
      );
    case "conditional":
      return first(
        checkExpression(value.condition, `${path}/condition`),
        checkExpression(value.whenTrue, `${path}/whenTrue`),
        checkExpression(value.whenFalse, `${path}/whenFalse`),
      );
    default:
      return reject("unknownKind", path, `the unknown expression kind "${String(value.kind)}"`);
  }
}

/** Check a list of expressions. */
export function checkExpressions(value: readonly unknown[], base: string): ShapeResult {
  return first(...value.map((item, index) => checkExpression(item, `${base}/${index}`)));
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
