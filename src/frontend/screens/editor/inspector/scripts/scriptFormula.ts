/**
 * Strict lexical tokenizer and lossless bidirectional formula parser for the script
 * expression editor.
 *
 * Converts human-authored formula text into the same canonical `StepAssignmentValue`
 * AST produced by the visual expression controls, without mutating characters inside
 * quoted string literals. Supports Beat tuples, `addBeat`, all `formulaMath` numeric
 * functions, `random`, `**` exponentiation, array/string methods, semantic targets,
 * and `params.*` references.
 */
/* eslint-disable max-lines -- strict lexical state machine and Pratt formula parser live together as one lossless module. */

import { binaryExpression, unaryExpression } from "../../../../../core/scripts/scriptBlocks.ts";
import { formulaMathArity, isFormulaMath } from "../../../../../core/scripts/formulaMath.ts";
import type { StepAssignmentValue, StepBinaryOperator } from "../../../../../core/scripts/steps.ts";
import type { EquationToken, EquationTokenKind } from "../../curveEvents/equationSyntax.ts";

/** Slot type hint used to disambiguate `[a, b, c]` between a Beat tuple and a number list. */
export type ExpectedFormulaType =
  "number" | "string" | "boolean" | "beat" | "color" | "array" | "any";

/** Alias for `ExpectedFormulaType` used by step and CRUD field editors. */
export type ExpressionExpectedType = ExpectedFormulaType;

/** Options controlling formula parsing disambiguation. */
export interface ParseFormulaOptions {
  readonly expectedType?: ExpectedFormulaType;
}

/** Structured formula parse outcome with diagnostic error details for UI validation. */
export type FormulaParseResult =
  | { readonly ok: true; readonly value: StepAssignmentValue }
  | { readonly ok: false; readonly error: string; readonly position?: number };

interface LexedToken extends EquationToken {
  readonly start: number;
}

class FormulaSyntaxError extends Error {
  readonly position: number;

  constructor(message: string, position: number) {
    super(message);
    this.name = "FormulaSyntaxError";
    this.position = position;
  }
}

const BINARY_OPERATORS: Readonly<Record<string, readonly [number, StepBinaryOperator]>> = {
  "||": [1, "or"],
  "&&": [2, "and"],
  "==": [3, "equal"],
  "===": [3, "equal"],
  "!=": [3, "notEqual"],
  "!==": [3, "notEqual"],
  "<": [4, "less"],
  "<=": [4, "lessOrEqual"],
  ">": [4, "greater"],
  ">=": [4, "greaterOrEqual"],
  "+": [5, "add"],
  "-": [5, "subtract"],
  "*": [6, "multiply"],
  "/": [6, "divide"],
  "%": [6, "modulo"],
};

/** Arity bounds `[minAfterReceiver, maxAfterReceiver]` for prefix-callable methods (`-1` allows 0-arg calls). */
const PREFIX_METHOD_ARITY: Readonly<Record<string, readonly [number, number]>> = {
  count: [0, 0],
  isNumber: [0, 0],
  sum: [0, 1],
  filter: [2, 3],
  map: [1, 1],
  concat: [1, 1],
  toUpperCase: [0, 0],
  toLowerCase: [0, 0],
  trim: [0, 0],
  includes: [1, 1],
  startsWith: [1, 1],
  endsWith: [1, 1],
  slice: [1, 2],
  replace: [2, 2],
  random: [-1, 2],
};

const SPECIAL_PREFIX_FUNCTIONS: ReadonlySet<string> = new Set([
  "addBeat",
  "beat",
  "line",
  "target",
  "lineId",
  "noteId",
  "eventId",
]);

const MAX_SOURCE_LENGTH = 4096;
const MAX_TOKEN_COUNT = 512;
const MAX_NESTING_DEPTH = 32;

function isDigit(char: string | undefined): boolean {
  return char !== undefined && char >= "0" && char <= "9";
}

function isIdentStart(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z_]/u.test(char);
}

function isIdentContinue(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z0-9_]/u.test(char);
}

function isWhitespace(char: string | undefined): boolean {
  return char !== undefined && /\s/u.test(char);
}

function isPossessiveApostrophe(source: string, index: number, memberJoinLabel: string): boolean {
  if (source[index] !== "'") {
    return false;
  }
  const previous = index > 0 ? source[index - 1] : undefined;
  if (!previous || !/[A-Za-z0-9_)\]]/u.test(previous)) {
    return false;
  }
  if (memberJoinLabel.startsWith("'") && source.startsWith(memberJoinLabel, index)) {
    return true;
  }
  return /^'s\s+/u.test(source.slice(index));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function normalizeNonStringSegment(
  segment: string,
  memberJoinLabel: string,
  propertySuffixLabel: string,
): string {
  let normalized = segment;
  const memberJoinRegex = memberJoinLabel
    ? new RegExp(
        `([A-Za-z0-9_)\\]])${/^[A-Za-z0-9_]/u.test(memberJoinLabel) ? "\\s+" : ""}${escapeRegExp(memberJoinLabel)}${/[A-Za-z0-9_]$/u.test(memberJoinLabel) ? "\\s+" : ""}(?=[A-Za-z_])`,
        "gu",
      )
    : null;
  const propertySuffixRegex = propertySuffixLabel
    ? new RegExp(
        `(\\.[A-Za-z_][A-Za-z0-9_]*)${escapeRegExp(propertySuffixLabel)}(?![A-Za-z0-9_])`,
        "gu",
      )
    : null;

  // Iterate to a fixed point so multi-segment localized chains (e.g. "a 的 b 字段 的 c 字段")
  // normalize cleanly without touching standalone identifiers like `field`.
  for (let pass = 0; pass < 8; pass += 1) {
    let next = normalized;
    if (memberJoinRegex) {
      next = next.replace(memberJoinRegex, "$1.");
    }
    next = next.replace(/([A-Za-z0-9_)\]])'s\s+(?=[A-Za-z_])/gu, "$1.");
    if (propertySuffixRegex) {
      next = next.replace(propertySuffixRegex, "$1");
    }
    if (next === normalized) {
      break;
    }
    normalized = next;
  }

  return normalized
    .replaceAll("×", "*")
    .replaceAll("÷", "/")
    .replaceAll("−", "-")
    .replaceAll("≤", "<=")
    .replaceAll("≥", ">=")
    .replaceAll("≠", "!=");
}

/**
 * Convert localized member wording and typographic math symbols back to canonical
 * formula syntax using a strict string-aware lexical scanner.
 *
 * Characters inside single-quoted or double-quoted string literals (including
 * escaped quotes and backslashes) are preserved verbatim.
 */
export function normalizeScriptFormulaText(
  source: string,
  memberJoinLabel = "",
  propertySuffixLabel = "",
): string {
  const parts: string[] = [];
  let plainStart = 0;
  let cursor = 0;

  while (cursor < source.length) {
    const ch = source[cursor];
    if (ch === '"' || (ch === "'" && !isPossessiveApostrophe(source, cursor, memberJoinLabel))) {
      if (cursor > plainStart) {
        parts.push(
          normalizeNonStringSegment(
            source.slice(plainStart, cursor),
            memberJoinLabel,
            propertySuffixLabel,
          ),
        );
      }
      const quote = ch;
      const literalStart = cursor;
      cursor += 1;
      while (cursor < source.length) {
        const current = source[cursor];
        if (current === "\\" && cursor + 1 < source.length) {
          cursor += 2;
          continue;
        }
        cursor += 1;
        if (current === quote) {
          break;
        }
      }
      parts.push(source.slice(literalStart, cursor));
      plainStart = cursor;
      continue;
    }
    cursor += 1;
  }

  if (plainStart < source.length) {
    parts.push(
      normalizeNonStringSegment(source.slice(plainStart), memberJoinLabel, propertySuffixLabel),
    );
  }
  return parts.join("").trim();
}

/** Lex a formula string with a deterministic character state machine. */
function lexScriptFormula(source: string): LexedToken[] {
  const tokens: LexedToken[] = [];
  let cursor = 0;

  while (cursor < source.length) {
    const start = cursor;
    const ch = source[cursor];

    if (isWhitespace(ch)) {
      cursor += 1;
      while (cursor < source.length && isWhitespace(source[cursor])) {
        cursor += 1;
      }
      tokens.push({ kind: "space", text: source.slice(start, cursor), start });
      continue;
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      cursor += 1;
      let closed = false;
      while (cursor < source.length) {
        const current = source[cursor];
        if (current === "\\") {
          if (cursor + 1 >= source.length) {
            cursor += 1;
            break;
          }
          cursor += 2;
          continue;
        }
        if (current === quote) {
          cursor += 1;
          closed = true;
          break;
        }
        cursor += 1;
      }
      tokens.push({
        kind: closed ? "constant" : "invalid",
        text: source.slice(start, cursor),
        start,
      });
      continue;
    }

    if (isDigit(ch) || (ch === "." && isDigit(source[cursor + 1]))) {
      let hasDot = ch === ".";
      cursor += 1;
      while (cursor < source.length) {
        const next = source[cursor];
        if (isDigit(next)) {
          cursor += 1;
          continue;
        }
        if (next === "." && !hasDot) {
          hasDot = true;
          cursor += 1;
          continue;
        }
        break;
      }
      if (source[cursor] === "e" || source[cursor] === "E") {
        let expCursor = cursor + 1;
        if (source[expCursor] === "+" || source[expCursor] === "-") {
          expCursor += 1;
        }
        if (isDigit(source[expCursor])) {
          cursor = expCursor + 1;
          while (cursor < source.length && isDigit(source[cursor])) {
            cursor += 1;
          }
        }
      }
      tokens.push({ kind: "number", text: source.slice(start, cursor), start });
      continue;
    }

    if (isIdentStart(ch)) {
      cursor += 1;
      while (cursor < source.length && isIdentContinue(source[cursor])) {
        cursor += 1;
      }
      const text = source.slice(start, cursor);
      let kind: EquationTokenKind = "variable";
      if (text === "true" || text === "false") {
        kind = "constant";
      } else if (
        isFormulaMath(text) ||
        Object.hasOwn(PREFIX_METHOD_ARITY, text) ||
        SPECIAL_PREFIX_FUNCTIONS.has(text)
      ) {
        kind = "function";
      }
      tokens.push({ kind, text, start });
      continue;
    }

    const three = source.slice(cursor, cursor + 3);
    if (three === "===" || three === "!==") {
      cursor += 3;
      tokens.push({ kind: "operator", text: three, start });
      continue;
    }

    const two = source.slice(cursor, cursor + 2);
    if (
      two === "==" ||
      two === "!=" ||
      two === "<=" ||
      two === ">=" ||
      two === "&&" ||
      two === "||" ||
      two === "**"
    ) {
      cursor += 2;
      tokens.push({ kind: "operator", text: two, start });
      continue;
    }

    if ("+-*/%!<>".includes(ch)) {
      cursor += 1;
      tokens.push({ kind: "operator", text: ch, start });
      continue;
    }

    if ("()[].,?:".includes(ch)) {
      cursor += 1;
      tokens.push({ kind: "punctuation", text: ch, start });
      continue;
    }

    cursor += 1;
    tokens.push({ kind: "invalid", text: ch, start });
  }

  return tokens;
}

/** Decode a single-quoted or double-quoted string token without evaluating code. */
function decodeStringLiteral(raw: string, position: number): string {
  const quote = raw[0];
  if (quote === '"') {
    try {
      return JSON.parse(raw) as string;
    } catch {
      throw new FormulaSyntaxError("Invalid escape sequence in string literal", position);
    }
  }
  let result = "";
  let index = 1;
  const end = raw.length - 1;
  while (index < end) {
    const ch = raw[index];
    if (ch !== "\\") {
      result += ch;
      index += 1;
      continue;
    }
    const next = raw[index + 1];
    if (next === undefined) {
      throw new FormulaSyntaxError("Unterminated escape sequence in string literal", position);
    }
    switch (next) {
      case "n":
        result += "\n";
        index += 2;
        break;
      case "r":
        result += "\r";
        index += 2;
        break;
      case "t":
        result += "\t";
        index += 2;
        break;
      case "b":
        result += "\b";
        index += 2;
        break;
      case "f":
        result += "\f";
        index += 2;
        break;
      case "0":
        result += "\0";
        index += 2;
        break;
      case "'":
      case '"':
      case "\\":
        result += next;
        index += 2;
        break;
      case "u": {
        const hex = raw.slice(index + 2, index + 6);
        if (!/^[0-9a-fA-F]{4}$/u.test(hex)) {
          throw new FormulaSyntaxError("Invalid unicode escape sequence", position + index);
        }
        result += String.fromCharCode(Number.parseInt(hex, 16));
        index += 6;
        break;
      }
      default:
        result += next;
        index += 2;
        break;
    }
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Extract a signed finite numeric literal, folding simple unary negation. */
function extractNumericLiteral(value: StepAssignmentValue): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (
    isRecord(value) &&
    value.kind === "unary" &&
    value.operator === "negate" &&
    typeof value.value === "number" &&
    Number.isFinite(value.value)
  ) {
    return -value.value;
  }
  return null;
}

function isIntegerBeatTuple(value: unknown): value is readonly [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((entry) => typeof entry === "number" && Number.isInteger(entry)) &&
    (value[2] as number) > 0
  );
}

/** Color formula tokens without interpreting unresolved names. */
export function tokenizeScriptFormula(source: string): EquationToken[] {
  return lexScriptFormula(source).map(({ kind, text }) => ({ kind, text }));
}

/** One formula token with its source span, used by caret-relative completion. */
export interface ScriptFormulaTokenSpan extends EquationToken {
  readonly start: number;
  readonly end: number;
}

/** Tokenize formula source while retaining each token's character offsets. */
export function tokenizeScriptFormulaWithSpans(source: string): readonly ScriptFormulaTokenSpan[] {
  return lexScriptFormula(source).map(({ kind, text, start }) => ({
    kind,
    text,
    start,
    end: start + text.length,
  }));
}

/**
 * Parse a formula into a canonical `StepAssignmentValue`, returning a detailed
 * error message and character offset when the draft is incomplete or invalid.
 */
export function parseScriptFormulaWithError(
  source: string,
  options?: ParseFormulaOptions,
): FormulaParseResult {
  if (source.length > MAX_SOURCE_LENGTH) {
    return {
      ok: false,
      error: `Expression exceeds maximum length (${MAX_SOURCE_LENGTH} characters)`,
      position: MAX_SOURCE_LENGTH,
    };
  }

  const tokens = lexScriptFormula(source).filter((token) => token.kind !== "space");
  if (tokens.length === 0) {
    return { ok: false, error: "Expression cannot be empty", position: 0 };
  }
  if (tokens.length > MAX_TOKEN_COUNT) {
    return {
      ok: false,
      error: `Expression exceeds maximum token limit (${MAX_TOKEN_COUNT})`,
      position: tokens[MAX_TOKEN_COUNT]?.start ?? 0,
    };
  }
  const invalidToken = tokens.find((token) => token.kind === "invalid");
  if (invalidToken) {
    const message =
      invalidToken.text.startsWith('"') || invalidToken.text.startsWith("'")
        ? "Unterminated string literal"
        : `Unexpected token "${invalidToken.text}"`;
    return { ok: false, error: message, position: invalidToken.start };
  }

  let offset = 0;
  const peekToken = (): LexedToken | undefined => tokens[offset];
  const peek = (): string => tokens[offset]?.text ?? "";
  const takeToken = (): LexedToken | undefined => tokens[offset++];
  const take = (): string => tokens[offset++]?.text ?? "";
  const match = (text: string): boolean => {
    if (peek() !== text) {
      return false;
    }
    offset += 1;
    return true;
  };
  const requireToken = (text: string): void => {
    if (!match(text)) {
      const current = peekToken();
      throw new FormulaSyntaxError(
        current
          ? `Expected "${text}", found "${current.text}"`
          : `Expected "${text}" before end of expression`,
        current?.start ?? source.length,
      );
    }
  };

  const parseArgList = (depth: number): StepAssignmentValue[] => {
    const args: StepAssignmentValue[] = [];
    if (peek() !== ")") {
      do {
        args.push(expression(1, depth + 1, false));
      } while (match(","));
    }
    requireToken(")");
    return args;
  };

  const parsePrefixCall = (
    name: string,
    namePosition: number,
    depth: number,
  ): StepAssignmentValue => {
    const args = parseArgList(depth);

    if (name === "beat") {
      if (args.length !== 3) {
        throw new FormulaSyntaxError(
          "beat() requires 3 integer arguments: beat(whole, numerator, denominator)",
          namePosition,
        );
      }
      const numbers = args.map(extractNumericLiteral);
      if (
        numbers.some((entry) => entry === null || !Number.isInteger(entry)) ||
        (numbers[2] as number) <= 0
      ) {
        throw new FormulaSyntaxError(
          "beat() arguments must be integers with a positive denominator",
          namePosition,
        );
      }
      return [numbers[0] as number, numbers[1] as number, numbers[2] as number];
    }

    if (name === "addBeat") {
      if (args.length !== 2 && args.length !== 3) {
        throw new FormulaSyntaxError(
          "addBeat() requires 2 arguments (base, [w, n, d]) or 3 arguments (base, numerator, denominator)",
          namePosition,
        );
      }
      const rawBase = args[0];
      const base: StepAssignmentValue =
        isRecord(rawBase) && rawBase.kind === "numberList" && isIntegerBeatTuple(rawBase.items)
          ? ([rawBase.items[0], rawBase.items[1], rawBase.items[2]] as StepAssignmentValue)
          : rawBase;
      if (args.length === 2) {
        const tupleArg = args[1];
        const tuple = isIntegerBeatTuple(tupleArg)
          ? tupleArg
          : isRecord(tupleArg) &&
              tupleArg.kind === "numberList" &&
              isIntegerBeatTuple(tupleArg.items)
            ? tupleArg.items
            : null;
        if (!tuple) {
          throw new FormulaSyntaxError(
            "addBeat(base, offset) expects a Beat tuple [whole, numerator, denominator]",
            namePosition,
          );
        }
        const [whole, numerator, denominator] = tuple;
        return {
          kind: "beatOffset",
          value: base,
          numerator: whole * denominator + numerator,
          denominator,
        };
      }
      const numerator = extractNumericLiteral(args[1]);
      if (numerator === null) {
        throw new FormulaSyntaxError("addBeat() numerator must be a finite number", namePosition);
      }
      const denominatorArg = args[2];
      let denominator: number | "division" | "lineCount";
      if (
        denominatorArg === "division" ||
        (isRecord(denominatorArg) &&
          denominatorArg.kind === "identifier" &&
          denominatorArg.name === "division")
      ) {
        denominator = "division";
      } else if (
        denominatorArg === "lineCount" ||
        (isRecord(denominatorArg) &&
          denominatorArg.kind === "identifier" &&
          denominatorArg.name === "lineCount")
      ) {
        denominator = "lineCount";
      } else {
        const numericDenominator = extractNumericLiteral(denominatorArg);
        if (numericDenominator === null || numericDenominator <= 0) {
          throw new FormulaSyntaxError(
            'addBeat() denominator must be a positive number, "division", or "lineCount"',
            namePosition,
          );
        }
        denominator = numericDenominator;
      }
      return {
        kind: "beatOffset",
        value: base,
        numerator,
        denominator,
      };
    }

    if (name === "line") {
      if (args.length === 1 && typeof args[0] === "string" && args[0].trim()) {
        return {
          kind: "target",
          entity: "line",
          target: { mode: "lineByName", name: args[0] },
        };
      }
      const numericIndex = args.length === 1 ? extractNumericLiteral(args[0]) : null;
      if (numericIndex !== null && Number.isInteger(numericIndex) && numericIndex >= 0) {
        return {
          kind: "target",
          entity: "line",
          target: { mode: "lineByIndex", index: numericIndex },
        };
      }
      throw new FormulaSyntaxError(
        'line() requires a non-empty judge-line name or non-negative integer index, e.g. line("Main") or line(0)',
        namePosition,
      );
    }

    if (name === "target") {
      if (args.length !== 2 || (args[0] !== "line" && args[0] !== "note" && args[0] !== "event")) {
        throw new FormulaSyntaxError(
          'target() requires ("line" | "note" | "event", binding | params.name)',
          namePosition,
        );
      }
      const entity = args[0];
      const refArg = args[1];
      if (isRecord(refArg) && refArg.kind === "identifier" && typeof refArg.name === "string") {
        return {
          kind: "target",
          entity,
          target: { mode: "binding", name: refArg.name },
        };
      }
      if (isRecord(refArg) && typeof refArg.parameter === "string") {
        return {
          kind: "target",
          entity,
          target: { mode: "param", name: refArg.parameter },
        };
      }
      if (entity === "line" && typeof refArg === "string" && refArg.trim()) {
        return {
          kind: "target",
          entity: "line",
          target: { mode: "lineByName", name: refArg },
        };
      }
      const numericIndex = entity === "line" ? extractNumericLiteral(refArg) : null;
      if (
        entity === "line" &&
        numericIndex !== null &&
        Number.isInteger(numericIndex) &&
        numericIndex >= 0
      ) {
        return {
          kind: "target",
          entity: "line",
          target: { mode: "lineByIndex", index: numericIndex },
        };
      }
      throw new FormulaSyntaxError(
        "target() second argument must be a binding identifier or params.<name>",
        namePosition,
      );
    }

    if (name === "lineId" || name === "noteId" || name === "eventId") {
      if (args.length !== 1 || typeof args[0] !== "string" || !args[0].trim()) {
        throw new FormulaSyntaxError(`${name}() requires a string entity ID`, namePosition);
      }
      const entity = name === "lineId" ? "lines" : name === "noteId" ? "notes" : "events";
      return {
        kind: "entityId",
        entity,
        value: args[0],
      };
    }

    if (isFormulaMath(name)) {
      if (name === "min" || name === "max") {
        if (args.length !== 1 && args.length !== 2) {
          throw new FormulaSyntaxError(`${name}() expects 1 or 2 arguments`, namePosition);
        }
        return {
          kind: "method",
          receiver: args[0],
          method: name,
          args: args.slice(1),
        };
      }
      const expectedTotal = 1 + formulaMathArity[name];
      if (args.length !== expectedTotal) {
        throw new FormulaSyntaxError(
          `${name}() expects ${expectedTotal} argument${expectedTotal === 1 ? "" : "s"}`,
          namePosition,
        );
      }
      return {
        kind: "method",
        receiver: args[0],
        method: name,
        args: args.slice(1),
      };
    }

    if (Object.hasOwn(PREFIX_METHOD_ARITY, name)) {
      const [minAfter, maxAfter] = PREFIX_METHOD_ARITY[name];
      const minTotal = Math.max(0, 1 + minAfter);
      const maxTotal = 1 + maxAfter;
      if (args.length < minTotal || args.length > maxTotal) {
        const expectedText = minTotal === maxTotal ? `${minTotal}` : `${minTotal} to ${maxTotal}`;
        throw new FormulaSyntaxError(`${name}() expects ${expectedText} arguments`, namePosition);
      }
      if (name === "random" && args.length === 0) {
        return {
          kind: "method",
          receiver: 0,
          method: "random",
          args: [],
        };
      }
      return {
        kind: "method",
        receiver: args[0],
        method: name,
        args: args.slice(1),
      };
    }

    throw new FormulaSyntaxError(`Unknown function "${name}()"`, namePosition);
  };

  const atom = (depth: number, expectBeat: boolean): StepAssignmentValue => {
    if (depth > MAX_NESTING_DEPTH) {
      throw new FormulaSyntaxError("Expression nesting limit exceeded", peekToken()?.start ?? 0);
    }

    const startToken = peekToken();
    if (!startToken) {
      throw new FormulaSyntaxError("Unexpected end of expression", source.length);
    }

    if (match("(")) {
      const value = expression(1, depth + 1, expectBeat);
      requireToken(")");
      return value;
    }

    if (match("[")) {
      const bracketPosition = startToken.start;
      const items: StepAssignmentValue[] = [];
      if (peek() !== "]") {
        do {
          items.push(expression(1, depth + 1, false));
        } while (match(","));
      }
      requireToken("]");

      const numericItems = items.map(extractNumericLiteral);
      const allNumeric = numericItems.every((entry): entry is number => entry !== null);
      const nextToken = peek();
      const hasPostfix = nextToken === "." || nextToken === "[";
      const directBeatSlot =
        expectBeat && !hasPostfix && (nextToken === "" || nextToken === ")" || nextToken === ":");

      if (allNumeric) {
        const numbers = numericItems as number[];
        const isBeatTuple =
          numbers.length === 3 &&
          numbers.every((entry) => Number.isInteger(entry)) &&
          numbers[2] > 0;
        if (directBeatSlot) {
          if (!isBeatTuple) {
            throw new FormulaSyntaxError(
              "Beat literal requires 3 integers with a positive denominator: [whole, numerator, denominator]",
              bracketPosition,
            );
          }
          return [numbers[0], numbers[1], numbers[2]];
        }
        return { kind: "numberList", items: numbers };
      }

      if (directBeatSlot) {
        throw new FormulaSyntaxError(
          "Beat literal requires 3 integer numbers: [whole, numerator, denominator]",
          bracketPosition,
        );
      }
      throw new FormulaSyntaxError(
        "Array literals only support finite numeric items",
        bracketPosition,
      );
    }

    const current = takeToken();
    if (!current) {
      throw new FormulaSyntaxError("Unexpected end of expression", source.length);
    }

    if (current.text === "-" || current.text === "!") {
      const operand = expression(7, depth + 1, false);
      if (current.text === "-" && typeof operand === "number" && Number.isFinite(operand)) {
        return operand === 0 ? 0 : -operand;
      }
      return unaryExpression(current.text === "-" ? "negate" : "not", operand);
    }

    if (current.kind === "number") {
      const parsed = Number(current.text);
      if (!Number.isFinite(parsed)) {
        throw new FormulaSyntaxError(`Invalid number "${current.text}"`, current.start);
      }
      return parsed;
    }

    if (current.text.startsWith('"') || current.text.startsWith("'")) {
      return decodeStringLiteral(current.text, current.start);
    }

    if (current.text === "true" || current.text === "false") {
      return current.text === "true";
    }

    if (
      current.text === "chart" ||
      current.text === "selection" ||
      current.text === "metadata" ||
      current.text === "trigger"
    ) {
      return { kind: current.text };
    }

    if (current.kind === "function" || current.kind === "variable") {
      if (match("(")) {
        return parsePrefixCall(current.text, current.start, depth);
      }
      return { kind: "identifier", name: current.text };
    }

    throw new FormulaSyntaxError(`Unexpected token "${current.text}"`, current.start);
  };

  const expression = (minimum: number, depth: number, expectBeat: boolean): StepAssignmentValue => {
    let value = atom(depth, expectBeat);

    while (peek()) {
      if (match(".")) {
        const nameToken = takeToken();
        if (!nameToken || (nameToken.kind !== "variable" && nameToken.kind !== "function")) {
          throw new FormulaSyntaxError(
            nameToken
              ? `Expected property or method name, found "${nameToken.text}"`
              : "Expected property or method name after '.'",
            nameToken?.start ?? source.length,
          );
        }
        const name = nameToken.text;
        if (match("(")) {
          const args = parseArgList(depth);
          value = { kind: "method", receiver: value, method: name, args };
        } else if (isRecord(value) && value.kind === "identifier" && value.name === "params") {
          value = { parameter: name };
        } else {
          value = { kind: "member", receiver: value, name };
        }
      } else if (match("[")) {
        const indexValue = expression(1, depth + 1, false);
        requireToken("]");
        if (
          isRecord(value) &&
          value.kind === "member" &&
          isRecord(value.receiver) &&
          value.receiver.kind === "selection" &&
          (value.name === "line" || value.name === "note" || value.name === "event")
        ) {
          const numericIndex = extractNumericLiteral(indexValue);
          if (numericIndex !== null && Number.isInteger(numericIndex) && numericIndex >= 0) {
            value = {
              kind: "target",
              entity: value.name,
              target: { mode: "selection", entity: value.name, index: numericIndex },
            };
            continue;
          }
        }
        value = { kind: "index", receiver: value, index: indexValue };
      } else if (peek() === "**") {
        if (8 < minimum) {
          break;
        }
        take();
        const right = expression(8, depth + 1, false);
        value = { kind: "method", receiver: value, method: "pow", args: [right] };
      } else {
        const operator = Object.hasOwn(BINARY_OPERATORS, peek())
          ? BINARY_OPERATORS[peek()]
          : undefined;
        if (!operator || operator[0] < minimum) {
          break;
        }
        take();
        const right = expression(operator[0] + 1, depth + 1, false);
        const promotesBeat =
          operator[1] === "add" ||
          operator[1] === "subtract" ||
          operator[1] === "equal" ||
          operator[1] === "notEqual" ||
          operator[1] === "less" ||
          operator[1] === "lessOrEqual" ||
          operator[1] === "greater" ||
          operator[1] === "greaterOrEqual";
        const asBeatIfTuple = (operand: StepAssignmentValue): StepAssignmentValue =>
          isRecord(operand) && operand.kind === "numberList" && isIntegerBeatTuple(operand.items)
            ? ([operand.items[0], operand.items[1], operand.items[2]] as StepAssignmentValue)
            : operand;
        const leftOperand = promotesBeat ? asBeatIfTuple(value) : value;
        const rightOperand = promotesBeat ? asBeatIfTuple(right) : right;
        value = binaryExpression(operator[1], leftOperand, rightOperand);
      }
    }

    if (minimum === 1 && match("?")) {
      const whenTrue = expression(1, depth + 1, expectBeat);
      requireToken(":");
      value = {
        kind: "conditional",
        condition: value,
        whenTrue,
        whenFalse: expression(1, depth + 1, expectBeat),
      };
    }

    return value;
  };

  try {
    const value = expression(1, 0, options?.expectedType === "beat");
    if (offset !== tokens.length) {
      const unexpected = tokens[offset];
      return {
        ok: false,
        error: `Unexpected token "${unexpected?.text ?? ""}"`,
        position: unexpected?.start ?? source.length,
      };
    }
    return { ok: true, value };
  } catch (error) {
    if (error instanceof FormulaSyntaxError) {
      return { ok: false, error: error.message, position: error.position };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Invalid expression",
    };
  }
}

/** Read a bounded formula, or return null for an incomplete or unsupported draft. */
export function parseScriptFormula(
  source: string,
  options?: ParseFormulaOptions,
): StepAssignmentValue | null {
  const result = parseScriptFormulaWithError(source, options);
  return result.ok ? result.value : null;
}

/** Parse either formula syntax or localized member wording, returning detailed errors on failure. */
export function parseEditableScriptFormulaWithError(
  source: string,
  memberJoinLabel: string,
  propertySuffixLabel: string,
  options?: ParseFormulaOptions,
): FormulaParseResult {
  return parseScriptFormulaWithError(
    normalizeScriptFormulaText(source, memberJoinLabel, propertySuffixLabel),
    options,
  );
}

/** Parse either formula syntax or the localized member wording used by the text editor. */
export function parseEditableScriptFormula(
  source: string,
  memberJoinLabel: string,
  propertySuffixLabel: string,
  options?: ParseFormulaOptions,
): StepAssignmentValue | null {
  const result = parseEditableScriptFormulaWithError(
    source,
    memberJoinLabel,
    propertySuffixLabel,
    options,
  );
  return result.ok ? result.value : null;
}
