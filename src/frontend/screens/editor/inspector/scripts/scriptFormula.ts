/** Parses editable formula text into the same bounded expressions as the visual editor. */
import { binaryExpression, unaryExpression } from "../../../../../core/extensions/scriptBlocks.ts";
import type {
  StepAssignmentValue,
  StepBinaryOperator,
} from "../../../../../core/extensions/steps.ts";
import type { EquationToken, EquationTokenKind } from "../../curveEvents/equationSyntax.ts";
import { formulaMathArity, isFormulaMath } from "../../../../../core/extensions/formulaMath.ts";

const operators: Readonly<Record<string, readonly [number, StepBinaryOperator]>> = {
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
const tokenPattern =
  /\s+|"[^"\\]*(?:\\.[^"\\]*)*"|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_]\w*|===|!==|==|!=|<=|>=|&&|\|\||[()[\],.?:+*/%!<>-]|[^]/gu;
const numericPattern = /^(?:\d|\.\d)/u;
const namePattern = /^[A-Za-z_]\w*$/u;

/** Color formula tokens without interpreting unresolved names. */
export function tokenizeScriptFormula(source: string): EquationToken[] {
  return [...source.matchAll(tokenPattern)].map(([text]) => {
    let kind: EquationTokenKind = "invalid";
    if (/^\s/u.test(text)) {
      kind = "space";
    } else if (numericPattern.test(text)) {
      kind = "number";
    } else if (text.startsWith('"') || text === "true" || text === "false") {
      kind = "constant";
    } else if (isFormulaMath(text)) {
      kind = "function";
    } else if (namePattern.test(text)) {
      kind = "variable";
    } else if (Object.hasOwn(operators, text) || text === "!") {
      kind = "operator";
    } else if ("()[].,?:".includes(text)) {
      kind = "punctuation";
    }
    return { kind, text };
  });
}

/** Read a bounded formula, or return null for an incomplete or unsupported draft. */
export function parseScriptFormula(source: string): StepAssignmentValue | null {
  if (source.length > 4096) {
    return null;
  }
  const tokens = tokenizeScriptFormula(source).filter((token) => token.kind !== "space");
  if (tokens.length > 512 || tokens.some((token) => token.kind === "invalid")) {
    return null;
  }
  let offset = 0;
  const peek = () => tokens[offset]?.text ?? "";
  const take = () => tokens[offset++]?.text ?? "";
  const match = (text: string) => peek() === text && Boolean(take());
  const requireToken = (text: string) => {
    if (!match(text)) {
      throw new Error("Incomplete expression");
    }
  };
  const atom = (depth: number): StepAssignmentValue => {
    if (depth > 32) {
      throw new Error("Expression nesting limit exceeded");
    }
    if (match("(")) {
      const value = expression(1, depth + 1);
      requireToken(")");
      return value;
    }
    if (match("[")) {
      const items: number[] = [];
      if (peek() !== "]") {
        do {
          const sign = match("-") ? -1 : 1;
          const text = take();
          const item = Number(text) * sign;
          if (!numericPattern.test(text) || !Number.isFinite(item)) {
            throw new Error("Invalid list item");
          }
          items.push(item);
        } while (match(","));
      }
      requireToken("]");
      return { kind: "numberList", items };
    }
    const token = take();
    if (token === "-" || token === "!") {
      return unaryExpression(token === "-" ? "negate" : "not", expression(7, depth + 1));
    }
    if (numericPattern.test(token) && Number.isFinite(Number(token))) {
      return Number(token);
    }
    if (token.startsWith('"')) {
      return JSON.parse(token) as string;
    }
    if (token === "true" || token === "false") {
      return token === "true";
    }
    if (token === "chart" || token === "selection" || token === "metadata") {
      return { kind: token };
    }
    if (isFormulaMath(token) && match("(")) {
      const receiver = expression(1, depth + 1);
      const args: StepAssignmentValue[] = [];
      for (let index = 0; index < formulaMathArity[token]; index += 1) {
        requireToken(",");
        args.push(expression(1, depth + 1));
      }
      requireToken(")");
      return { kind: "method", receiver, method: token, args };
    }
    if (namePattern.test(token)) {
      return { kind: "identifier", name: token };
    }
    throw new Error("Invalid expression");
  };
  const expression = (minimum: number, depth: number): StepAssignmentValue => {
    let value = atom(depth);
    while (peek()) {
      if (match(".")) {
        const name = take();
        if (!namePattern.test(name)) {
          throw new Error("Invalid member name");
        }
        if (match("(")) {
          const args: StepAssignmentValue[] = [];
          if (peek() !== ")") {
            do {
              args.push(expression(1, depth + 1));
            } while (match(","));
          }
          requireToken(")");
          value = { kind: "method", receiver: value, method: name, args };
        } else if (typeof value === "object" && "name" in value && value.name === "params") {
          value = { parameter: name };
        } else {
          value = { kind: "member", receiver: value, name };
        }
      } else if (match("[")) {
        const index = expression(1, depth + 1);
        requireToken("]");
        value = { kind: "index", receiver: value, index };
      } else {
        const operator = Object.hasOwn(operators, peek()) ? operators[peek()] : undefined;
        if (!operator || operator[0] < minimum) {
          break;
        }
        take();
        value = binaryExpression(operator[1], value, expression(operator[0] + 1, depth + 1));
      }
    }
    if (minimum === 1 && match("?")) {
      const whenTrue = expression(1, depth + 1);
      requireToken(":");
      value = {
        kind: "conditional",
        condition: value,
        whenTrue,
        whenFalse: expression(1, depth + 1),
      };
    }
    return value;
  };
  try {
    const value = expression(1, 0);
    return offset === tokens.length ? value : null;
  } catch {
    return null;
  }
}

/** Convert the localized member wording shown in the editor back to formula syntax. */
export function normalizeScriptFormulaText(
  source: string,
  memberJoinLabel: string,
  propertySuffixLabel: string,
): string {
  let normalized = source.trim();
  if (memberJoinLabel) {
    normalized = normalized.split(memberJoinLabel).join(".");
  }
  if (propertySuffixLabel) {
    normalized = normalized.split(propertySuffixLabel).join("");
  }
  return normalized
    .replaceAll("×", "*")
    .replaceAll("÷", "/")
    .replaceAll("−", "-")
    .replaceAll("≤", "<=")
    .replaceAll("≥", ">=")
    .replace(/'s\s+/gu, ".")
    .replace(/\s+field\b/gu, "")
    .trim();
}

/** Parse either formula syntax or the localized member wording used by the text editor. */
export function parseEditableScriptFormula(
  source: string,
  memberJoinLabel: string,
  propertySuffixLabel: string,
): StepAssignmentValue | null {
  return parseScriptFormula(
    normalizeScriptFormulaText(source, memberJoinLabel, propertySuffixLabel),
  );
}
