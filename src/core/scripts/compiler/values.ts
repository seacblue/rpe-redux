/** Core script compiler module.
 * Script value semantics: arithmetic, comparison, polymorphic event coercion,
 * and method calls on strings and arrays.
 *
 * These are pure functions over plain values. Beat arithmetic keeps exact
 * fractions (including unary negation and modulo); string `+` concatenates;
 * event value coercion preserves numeric, RGB color, and text payloads instead
 * of forcing event values through Beat conversion.
 */

import {
  addBeats,
  beatValue,
  compareBeats,
  divideBeats,
  formatBeat,
  isBeat,
  moduloBeats,
  multiplyBeats,
  negateBeat,
  parseBeat,
  subtractBeats,
  toBeat,
} from "../../global/chart/timing/beat.ts";
import type { ChartObjectName } from "./types.ts";

/** Upper bound on any string produced by script concatenation or string methods. */
export const MAX_SCRIPT_STRING_LENGTH = 262_144;

/** Ensure a string stays within the script string memory budget. */
function assertBoundedString(text: string): string {
  if (text.length > MAX_SCRIPT_STRING_LENGTH) {
    throw new ValueError(
      `String length exceeds the limit of ${MAX_SCRIPT_STRING_LENGTH} characters`,
    );
  }
  return text;
}

/** Concatenate two strings while checking their combined length before allocating. */
function concatBoundedStrings(left: string, right: string): string {
  if (left.length + right.length > MAX_SCRIPT_STRING_LENGTH) {
    throw new ValueError(
      `String length exceeds the limit of ${MAX_SCRIPT_STRING_LENGTH} characters`,
    );
  }
  return left + right;
}

/** Require a finite numeric operand or result so `NaN`/`Infinity` never leak silently. */
function requireFiniteNumber(value: unknown, message: string): number {
  if (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "") ||
    (typeof value === "object" && !Array.isArray(value)) ||
    Array.isArray(value)
  ) {
    throw new ValueError(message);
  }
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new ValueError(message);
  }
  return number;
}

/**
 * A value operation the script language refuses, such as a division by zero.
 *
 * It is its own error so the runtime can wrap it in the statement that raised it:
 * a value operation never knows where in a program it was called.
 */
export class ValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValueError";
  }
}

/** The binary operators the runtime implements. */
export type BinaryOperatorName =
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

/** Format a script value for string concatenation or notice interpolation. */
export function formatScriptValue(value: unknown): string {
  if (isBeat(value)) {
    return value[1] === 0 ? String(value[0]) : formatBeat(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => formatScriptValue(item)).join(", ")}]`;
  }
  return String(value ?? "");
}

/** Negate a numeric or beat value cleanly without collapsing beats to zero. */
export function negateValue(operand: unknown): number | [number, number, number] {
  if (isBeat(operand)) {
    return negateBeat(operand);
  }
  const parsed = beatFromText(operand);
  if (parsed) {
    return negateBeat(parsed);
  }
  const number = requireFiniteNumber(operand, "Numeric negation requires a finite number");
  return number === 0 ? 0 : -number;
}

/** Evaluate one binary operator over two script values. */
export function binaryValue(operator: BinaryOperatorName, left: unknown, right: unknown): unknown {
  if (operator === "add" && (typeof left === "string" || typeof right === "string")) {
    const leftBeat = isBeat(left) ? left : null;
    const rightBeat = isBeat(right) ? right : null;
    // Allow adding a formatted beat parameter ("1:1/4") to a Beat triple as exact beat arithmetic.
    if (leftBeat && typeof right === "string" && beatFromText(right)) {
      return beatBinary("add", leftBeat, beatFromText(right));
    }
    if (rightBeat && typeof left === "string" && beatFromText(left)) {
      return beatBinary("add", beatFromText(left), rightBeat);
    }
    return concatBoundedStrings(formatScriptValue(left), formatScriptValue(right));
  }
  const leftIsBeat = isBeat(left);
  const rightIsBeat = isBeat(right);
  if (leftIsBeat || rightIsBeat) {
    // Match `infer.ts` (`beatAwareResult`): scaling a Beat by a scalar number yields
    // a finite number, while same-unit Beat operations and additive/modular Beat
    // offsets stay exact Beat triples.
    if (
      (operator === "multiply" || operator === "divide") &&
      leftIsBeat !== rightIsBeat &&
      !(typeof left === "string" && beatFromText(left)) &&
      !(typeof right === "string" && beatFromText(right))
    ) {
      const leftNum = leftIsBeat
        ? beatValue(left)
        : requireFiniteNumber(left, "Numeric expression requires finite operands");
      const rightNum = rightIsBeat
        ? beatValue(right)
        : requireFiniteNumber(right, "Numeric expression requires finite operands");
      if (operator === "divide") {
        if (rightNum === 0) {
          throw new ValueError("Division by zero in a script expression");
        }
        const quotient = leftNum / rightNum;
        if (!Number.isFinite(quotient)) {
          throw new ValueError("Numeric expression produced a non-finite number");
        }
        return quotient;
      }
      const product = leftNum * rightNum;
      if (!Number.isFinite(product)) {
        throw new ValueError("Numeric expression produced a non-finite number");
      }
      return product;
    }
    return beatBinary(operator, left, right);
  }
  return primitiveBinary(operator, left, right);
}

/** Beat arithmetic keeps exact fractions. */
export function beatBinary(operator: BinaryOperatorName, left: unknown, right: unknown): unknown {
  const leftBeat = arithmeticBeat(left);
  const rightBeat = arithmeticBeat(right);
  if (!leftBeat || !rightBeat) {
    if (operator === "equal") {
      return false;
    }
    if (operator === "notEqual") {
      return true;
    }
    throw new ValueError("Beat arithmetic needs numeric or Beat operands");
  }
  switch (operator) {
    case "add":
      return addBeats(leftBeat, rightBeat);
    case "subtract":
      return subtractBeats(leftBeat, rightBeat);
    case "multiply":
      return multiplyBeats(leftBeat, rightBeat);
    case "divide":
      try {
        return divideBeats(leftBeat, rightBeat);
      } catch {
        throw new ValueError("Division by zero in a script expression");
      }
    case "modulo":
      try {
        return moduloBeats(leftBeat, rightBeat);
      } catch {
        throw new ValueError("Modulo by zero in a script expression");
      }
    case "equal":
      return compareBeats(leftBeat, rightBeat) === 0;
    case "notEqual":
      return compareBeats(leftBeat, rightBeat) !== 0;
    case "less":
      return compareBeats(leftBeat, rightBeat) < 0;
    case "lessOrEqual":
      return compareBeats(leftBeat, rightBeat) <= 0;
    case "greater":
      return compareBeats(leftBeat, rightBeat) > 0;
    case "greaterOrEqual":
      return compareBeats(leftBeat, rightBeat) >= 0;
    default:
      throw new ValueError(`Unsupported Beat operator: ${operator}`);
  }
}

/** Primitive arithmetic, comparison, and logic. */
export function primitiveBinary(
  operator: BinaryOperatorName,
  left: unknown,
  right: unknown,
): unknown {
  switch (operator) {
    case "add": {
      if (typeof left === "string" || typeof right === "string") {
        return concatBoundedStrings(formatScriptValue(left), formatScriptValue(right));
      }
      const sum =
        requireFiniteNumber(left, "Numeric expression requires finite operands") +
        requireFiniteNumber(right, "Numeric expression requires finite operands");
      if (!Number.isFinite(sum)) {
        throw new ValueError("Numeric expression produced a non-finite number");
      }
      return sum;
    }
    case "subtract": {
      const difference =
        requireFiniteNumber(left, "Numeric expression requires finite operands") -
        requireFiniteNumber(right, "Numeric expression requires finite operands");
      if (!Number.isFinite(difference)) {
        throw new ValueError("Numeric expression produced a non-finite number");
      }
      return difference;
    }
    case "multiply": {
      const product =
        requireFiniteNumber(left, "Numeric expression requires finite operands") *
        requireFiniteNumber(right, "Numeric expression requires finite operands");
      if (!Number.isFinite(product)) {
        throw new ValueError("Numeric expression produced a non-finite number");
      }
      return product;
    }
    case "divide": {
      const dividend = requireFiniteNumber(left, "Numeric expression requires finite operands");
      const divisor = requireFiniteNumber(right, "Numeric expression requires finite operands");
      if (divisor === 0) {
        throw new ValueError("Division by zero in a script expression");
      }
      const quotient = dividend / divisor;
      if (!Number.isFinite(quotient)) {
        throw new ValueError("Numeric expression produced a non-finite number");
      }
      return quotient;
    }
    case "modulo": {
      const dividend = requireFiniteNumber(left, "Numeric expression requires finite operands");
      const divisor = requireFiniteNumber(right, "Numeric expression requires finite operands");
      if (divisor === 0) {
        throw new ValueError("Modulo by zero in a script expression");
      }
      const remainder = ((dividend % divisor) + divisor) % divisor;
      if (!Number.isFinite(remainder)) {
        throw new ValueError("Numeric expression produced a non-finite number");
      }
      return remainder === 0 ? 0 : remainder;
    }
    case "equal":
      return left === right;
    case "notEqual":
      return left !== right;
    case "less":
      return Number(left) < Number(right);
    case "lessOrEqual":
      return Number(left) <= Number(right);
    case "greater":
      return Number(left) > Number(right);
    case "greaterOrEqual":
      return Number(left) >= Number(right);
    case "and":
      return Boolean(left) && Boolean(right);
    case "or":
      return Boolean(left) || Boolean(right);
  }
}

const BEAT_TEXT_PATTERN = /^-?\d+\s*:\s*-?\d+\s*\/\s*\d+$/u;

/** Parse an explicit `whole:num/den` beat string, or return null for ordinary strings. */
export function beatFromText(value: unknown): [number, number, number] | null {
  if (typeof value !== "string" || !BEAT_TEXT_PATTERN.test(value.trim())) {
    return null;
  }
  try {
    return parseBeat(value);
  } catch {
    return null;
  }
}

/** Convert one operand to a Beat for arithmetic, or null when it cannot be. */
function arithmeticBeat(value: unknown): [number, number, number] | null {
  if (isBeat(value)) {
    return value;
  }
  const fromText = beatFromText(value);
  if (fromText) {
    return fromText;
  }
  return typeof value === "number" && Number.isFinite(value) ? toBeat(value) : null;
}

/** The string methods the runtime implements. */
export function isStringMethod(method: string): boolean {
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
  ].includes(method);
}

/** Apply one string method. */
export function stringMethod(method: string, text: string, args: readonly unknown[]): unknown {
  const strings = args.map((argument) => String(argument ?? ""));
  switch (method) {
    case "concat": {
      let totalLength = text.length;
      for (const piece of strings) {
        totalLength += piece.length;
        if (totalLength > MAX_SCRIPT_STRING_LENGTH) {
          throw new ValueError(
            `String length exceeds the limit of ${MAX_SCRIPT_STRING_LENGTH} characters`,
          );
        }
      }
      return text.concat(...strings);
    }
    case "toUpperCase":
      return assertBoundedString(text.toUpperCase());
    case "toLowerCase":
      return assertBoundedString(text.toLowerCase());
    case "trim":
      return text.trim();
    case "includes":
      return text.includes(strings[0] ?? "");
    case "startsWith":
      return text.startsWith(strings[0] ?? "");
    case "endsWith":
      return text.endsWith(strings[0] ?? "");
    case "slice":
      return text.slice(
        Number(strings[0] ?? 0),
        strings[1] === undefined ? undefined : Number(strings[1]),
      );
    case "replace": {
      const search = strings[0] ?? "";
      const replacement = strings[1] ?? "";
      return assertBoundedString(text.replace(search, replacement));
    }
    default:
      throw new ValueError(`Unsupported string method: ${method}`);
  }
}

/** Apply one aggregation to the field values of an array of records. */
export function aggregate(method: string, raw: readonly unknown[]): unknown {
  if (raw.length > 0 && raw.every(isBeat)) {
    const beats = raw as readonly [number, number, number][];
    if (method === "sum") {
      return beats.slice(1).reduce((total, entry) => addBeats(total, entry), beats[0]);
    }
    return beats
      .slice(1)
      .reduce(
        (current, entry) =>
          method === "min"
            ? compareBeats(current, entry) <= 0
              ? current
              : entry
            : compareBeats(current, entry) >= 0
              ? current
              : entry,
        beats[0],
      );
  }
  const values = raw.map((entry) => Number(entry)).filter(Number.isFinite);
  if (values.length === 0) {
    return 0;
  }
  if (method === "sum") {
    const total = values.reduce((acc, entry) => acc + entry, 0);
    if (!Number.isFinite(total)) {
      throw new ValueError("Numeric aggregation produced a non-finite number");
    }
    return total;
  }
  return method === "min" ? Math.min(...values) : Math.max(...values);
}

/** Parse a `#RRGGBB` string or 3-element numeric array into an `[r, g, b]` event colour triple. */
export function coerceEventColor(value: unknown): [number, number, number] {
  if (typeof value === "string") {
    const match = value.trim().match(/^#([\da-f]{6})$/iu);
    if (match) {
      return [
        parseInt(match[1].slice(0, 2), 16),
        parseInt(match[1].slice(2, 4), 16),
        parseInt(match[1].slice(4, 6), 16),
      ];
    }
    throw new ValueError("Color event values must use #RRGGBB");
  }
  if (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((channel) => typeof channel === "number" && Number.isFinite(channel))
  ) {
    return [
      Math.max(0, Math.min(255, Math.round(value[0]))),
      Math.max(0, Math.min(255, Math.round(value[1]))),
      Math.max(0, Math.min(255, Math.round(value[2]))),
    ];
  }
  throw new ValueError("Color event values must be #RRGGBB or [r, g, b]");
}

/** Coerce a polymorphic event `start`/`end` value according to its track kind. */
export function coerceEventValue(
  eventType: string | undefined,
  previous: unknown,
  value: unknown,
): number | [number, number, number] | string {
  if (eventType === "colorEvents" || (eventType === undefined && Array.isArray(previous))) {
    return coerceEventColor(value);
  }
  if (eventType === "textEvents" || (eventType === undefined && typeof previous === "string")) {
    return typeof value === "string" ? value : formatScriptValue(value);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  throw new ValueError("Numeric event values must be finite numbers");
}

/**
 * Coerce one written value into a field's stored representation.
 *
 * The chart stores a note colour as four channels, beat times as reduced triples,
 * and event `start`/`end` payloads polymorphically by event track.
 */
export function coerceField(
  object: ChartObjectName,
  field: string,
  previous: unknown,
  value: unknown,
  eventType?: string,
): unknown {
  if (object === "notes" && field === "color") {
    if (typeof value === "string") {
      const match = value.trim().match(/^#([\da-f]{6})([\da-f]{2})?$/iu);
      if (match) {
        const channels = match[1].match(/[\da-f]{2}/giu)?.map((channel) => parseInt(channel, 16));
        if (channels?.length === 3) {
          channels.push(match[2] ? parseInt(match[2], 16) : 255);
        }
        if (channels?.length === 4) {
          return channels;
        }
      }
    }
    if (
      Array.isArray(value) &&
      (value.length === 3 || value.length === 4) &&
      value.every((channel) => typeof channel === "number" && Number.isFinite(channel))
    ) {
      const clamped = value.map((channel) => Math.max(0, Math.min(255, Math.round(channel))));
      return clamped.length === 3 ? [...clamped, 255] : clamped;
    }
    throw new ValueError("Note color must be #RRGGBB, #RRGGBBAA, or [r, g, b, a?]");
  }
  if (field === "startTime" || field === "endTime") {
    if (isBeat(value)) {
      return value;
    }
    const fromText = beatFromText(value);
    if (fromText) {
      return fromText;
    }
    const numeric = requireFiniteNumber(value, `${field} must be a Beat triple or a finite number`);
    return toBeat(numeric);
  }
  if (
    object === "events" &&
    (field === "start" || field === "end" || field === "startValue" || field === "endValue")
  ) {
    return coerceEventValue(eventType, previous, value);
  }
  if (object === "events" && field === "bezier") {
    if (typeof value === "boolean") {
      return value ? 1 : 0;
    }
    const number = requireFiniteNumber(
      value,
      "Event bezier flag must be a boolean or finite number",
    );
    return number ? 1 : 0;
  }
  if (object === "events" && field === "bezierPoints") {
    if (!Array.isArray(value) || value.length !== 4) {
      throw new ValueError("Event bezierPoints must be an array of four finite numbers");
    }
    return value.map((item) =>
      requireFiniteNumber(item, "Event bezierPoints must contain only finite numbers"),
    );
  }
  if (typeof previous === "string" && typeof value === "string") {
    return assertBoundedString(value);
  }
  if (typeof previous === "number" || typeof value === "number" || typeof value === "boolean") {
    if (value === undefined && typeof previous === "number") {
      return 0;
    }
    return requireFiniteNumber(value, `Field ${field} requires a finite number`);
  }
  return value;
}
