/**
 * Script value semantics: arithmetic, comparison, and the method calls a script
 * can make on the strings and arrays its programs produce.
 *
 * These are pure functions over plain values. Beat arithmetic keeps exact
 * fractions; every other operator works on numbers, and a string operand on
 * `add` concatenates. Nothing here reads a chart or a type, so the EOF and the
 * runtime's member reads cannot disagree about what a value does.
 */

import {
  addBeats,
  compareBeats,
  divideBeats,
  isBeat,
  multiplyBeats,
  subtractBeats,
  toBeat,
} from "../../global/chart/timing/beat.ts";
import type { ChartObjectName } from "./types.ts";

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

/** Evaluate one binary operator over two script values. */
export function binaryValue(operator: BinaryOperatorName, left: unknown, right: unknown): unknown {
  return isBeat(left) || isBeat(right)
    ? beatBinary(operator, left, right)
    : primitiveBinary(operator, left, right);
}

/** Beat arithmetic keeps exact fractions. */
export function beatBinary(operator: BinaryOperatorName, left: unknown, right: unknown): unknown {
  const leftBeat = arithmeticBeat(left);
  const rightBeat = arithmeticBeat(right);
  if (!leftBeat || !rightBeat) {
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
      return divideBeats(leftBeat, rightBeat);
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
    case "add":
      if (typeof left === "string" || typeof right === "string") {
        return String(left ?? "") + String(right ?? "");
      }
      return Number(left) + Number(right);
    case "subtract":
      return Number(left) - Number(right);
    case "multiply":
      return Number(left) * Number(right);
    case "divide": {
      const divisor = Number(right);
      if (divisor === 0) {
        throw new ValueError("Division by zero in a script expression");
      }
      return Number(left) / divisor;
    }
    case "modulo": {
      const divisor = Number(right);
      if (divisor === 0) {
        throw new ValueError("Modulo by zero in a script expression");
      }
      return Number(left) % divisor;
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

/** Convert one operand to a Beat for arithmetic, or null when it cannot be. */
function arithmeticBeat(value: unknown): [number, number, number] | null {
  if (isBeat(value)) {
    return value;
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
    case "concat":
      return text.concat(...strings);
    case "toUpperCase":
      return text.toUpperCase();
    case "toLowerCase":
      return text.toLowerCase();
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
    case "replace":
      return text.replace(strings[0] ?? "", strings[1] ?? "");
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
    return values.reduce((total, entry) => total + entry, 0);
  }
  return method === "min" ? Math.min(...values) : Math.max(...values);
}

/**
 * Coerce one written value into a field's stored representation.
 *
 * The chart stores a note colour as four channels and a time as a Beat triple.
 * The compiler already accepted the written type, so this converts the accepted
 * spellings — a colour string, a number as a beat — instead of refusing them.
 */
export function coerceField(
  object: ChartObjectName,
  field: string,
  previous: unknown,
  value: unknown,
): unknown {
  if (object === "notes" && field === "color" && typeof value === "string") {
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
  if (field === "startTime" || field === "endTime" || field === "start" || field === "end") {
    return isBeat(value) ? value : toBeat(Number.isFinite(Number(value)) ? Number(value) : 0);
  }
  if (typeof previous === "string" && typeof value === "string") {
    return value;
  }
  if (typeof previous === "number" || typeof value === "number" || typeof value === "boolean") {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }
  return value;
}
