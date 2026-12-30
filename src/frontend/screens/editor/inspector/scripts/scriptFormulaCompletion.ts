/**
 * Caret-relative completion for script formula text.
 *
 * It parses the receiver before a dot or a bare identifier prefix, infers the
 * Step value type, and returns methods, object fields, variables, parameters,
 * loop bindings, constants, and callable helpers with stable descriptors. The
 * UI owns filtering, icons, details, keyboard selection, and edit application.
 */
import { METHOD_TABLE, OBJECT_PROPERTIES } from "../../../../../core/scripts/compiler/catalog.ts";
import {
  describeType,
  NUMBER,
  STRING,
  type Type,
} from "../../../../../core/scripts/compiler/types.ts";
import {
  inferStepValueType,
  type StepScopeBinding,
  type StepValueType,
} from "../../../../../core/scripts/steps.ts";
import { EXPRESSION_METHOD_GROUPS } from "./expressionMethodCatalog.ts";
import {
  parseScriptFormulaWithError,
  tokenizeScriptFormulaWithSpans,
  type ScriptFormulaTokenSpan,
} from "./scriptFormula.ts";

/** The role of one completion candidate, used for its icon and detail label. */
export type ScriptCompletionKind =
  "method" | "function" | "field" | "variable" | "parameter" | "binding" | "constant";

/** One completion row plus the metadata needed by its detail pane. */
export interface ScriptCompletionCandidate {
  readonly id: string;
  readonly kind: ScriptCompletionKind;
  /** Identifier text without call parentheses. */
  readonly name: string;
  readonly callable: boolean;
  readonly detailKey: string;
  readonly detailParams?: Readonly<Record<string, string | number>>;
  readonly signature?: string;
}

/** One caret-relative completion request and its candidates in display order. */
export interface ScriptFormulaCompletion {
  readonly key: string;
  readonly replaceStart: number;
  readonly replaceEnd: number;
  readonly candidates: readonly ScriptCompletionCandidate[];
}

/** Ambient context needed to infer receivers and suggest in-scope values. */
export interface ScriptFormulaCompletionContext {
  readonly variableTypes: ReadonlyMap<string, StepValueType>;
  readonly bindings: readonly StepScopeBinding[];
  readonly variables?: readonly string[];
  readonly parameterNames?: readonly string[];
  readonly registeredFields?: Partial<
    Record<"lines" | "notes" | "events", readonly { name: string; type: "number" | "string" }[]>
  >;
}

const ORDERED_METHOD_NAMES: readonly string[] = Object.freeze(
  [
    ...new Set([
      ...EXPRESSION_METHOD_GROUPS.flatMap((group) => group.names),
      ...METHOD_TABLE.keys(),
    ]),
  ].filter((name) => METHOD_TABLE.has(name)),
);

const CONSTANT_NAMES = ["selection", "chart", "metadata", "trigger"] as const;
const TRIGGER_FIELDS = ["kind", "text", "number", "tokens", "key", "phase"] as const;

function previousSignificant(
  tokens: readonly ScriptFormulaTokenSpan[],
  fromIndex: number,
): number | undefined {
  for (let index = fromIndex; index >= 0; index -= 1) {
    if (tokens[index]?.kind !== "space") {
      return index;
    }
  }
  return undefined;
}

function matchingOpenToken(
  tokens: readonly ScriptFormulaTokenSpan[],
  closeIndex: number,
): number | undefined {
  const openText = tokens[closeIndex]?.text === ")" ? "(" : "[";
  const closeText = openText === "(" ? ")" : "]";
  let depth = 0;
  for (let index = closeIndex; index >= 0; index -= 1) {
    const text = tokens[index]?.text;
    if (text === closeText) {
      depth += 1;
    } else if (text === openText) {
      depth -= 1;
    }
    if (depth === 0) {
      return index;
    }
  }
  return undefined;
}

/** Return the first token index of the postfix expression ending at `endIndex`. */
function receiverStartToken(
  tokens: readonly ScriptFormulaTokenSpan[],
  endIndex: number,
): number | undefined {
  const foundIndex = previousSignificant(tokens, endIndex);
  if (foundIndex === undefined) {
    return undefined;
  }
  const index: number = foundIndex;
  const token = tokens[index];
  if (!token) {
    return undefined;
  }
  let startIndex: number = index;
  if (token.text === ")" || token.text === "]") {
    const openIndex = matchingOpenToken(tokens, index);
    if (openIndex === undefined) {
      return undefined;
    }
    startIndex = openIndex;
    const beforeOpen = previousSignificant(tokens, openIndex - 1);
    if (
      beforeOpen !== undefined &&
      (tokens[beforeOpen]?.kind === "variable" || tokens[beforeOpen]?.kind === "function") &&
      tokens[beforeOpen]?.end === tokens[openIndex]?.start
    ) {
      startIndex = beforeOpen;
    }
  } else if (!["variable", "function", "constant", "number"].includes(token.kind)) {
    return undefined;
  }

  const dotIndex = previousSignificant(tokens, startIndex - 1);
  if (dotIndex !== undefined && tokens[dotIndex]?.text === ".") {
    const receiverEnd = previousSignificant(tokens, dotIndex - 1);
    if (receiverEnd === undefined) {
      return undefined;
    }
    return receiverStartToken(tokens, receiverEnd);
  }
  return startIndex;
}

function receiverKeysForType(type: StepValueType): readonly string[] | null {
  if (type.kind === "unknown" || type.kind === "any") {
    return null;
  }
  if (type.kind === "array") {
    return ["array"];
  }
  if (type.kind === "object") {
    return type.name === "value" ? null : [type.name];
  }
  switch (type.name) {
    case "number":
    case "string":
    case "boolean":
    case "beat":
    case "color":
      return [type.name];
    case "enum":
      return ["string", "number"];
    default:
      return null;
  }
}

function methodNamesForType(type: StepValueType): readonly string[] {
  const keys = receiverKeysForType(type);
  if (keys === null) {
    return ORDERED_METHOD_NAMES;
  }
  return ORDERED_METHOD_NAMES.filter((name) =>
    keys.some((key) => METHOD_TABLE.get(name)?.has(key)),
  );
}

function methodSignature(name: string, type: StepValueType): string | undefined {
  const methods = METHOD_TABLE.get(name);
  if (!methods) {
    return undefined;
  }
  const keys = receiverKeysForType(type);
  const overloads =
    keys === null
      ? [...methods.values()].flat()
      : keys.flatMap((key) =>
          (methods.get(key) ?? []).map((overload) => ({
            params: overload.params,
            returns: overload.returns,
          })),
        );
  const signatures = [
    ...new Set(
      overloads.map(
        (overload) =>
          `${name}(${overload.params.map((param) => describeType(param)).join(", ")}): ${describeType(overload.returns)}`,
      ),
    ),
  ];
  if (signatures.length === 0) {
    return undefined;
  }
  return `${signatures.slice(0, 3).join(" | ")}${signatures.length > 3 ? " | …" : ""}`;
}

function formatStepType(type: StepValueType | undefined): string | undefined {
  if (!type) {
    return undefined;
  }
  if (type.kind === "primitive") {
    return type.name;
  }
  if (type.kind === "array") {
    if (type.numeric) {
      return "number[]";
    }
    return type.element ? `${type.element}[]` : "array";
  }
  if (type.kind === "object") {
    return type.name;
  }
  return undefined;
}

function fieldCandidates(
  type: StepValueType,
  query: string,
  context: ScriptFormulaCompletionContext,
): ScriptCompletionCandidate[] {
  if (type.kind !== "object") {
    return [];
  }
  const entries: { name: string; type?: Type }[] =
    type.name === "trigger"
      ? TRIGGER_FIELDS.map((name) => ({ name, type: undefined }))
      : (OBJECT_PROPERTIES.get(type.name) ?? []).map((entry) => ({
          name: entry.name,
          type: entry.type,
        }));
  if (type.name === "lines" || type.name === "notes" || type.name === "events") {
    const existing = new Set(entries.map((entry) => entry.name));
    for (const registered of context.registeredFields?.[type.name] ?? []) {
      if (!existing.has(registered.name)) {
        entries.push({
          name: registered.name,
          type: registered.type === "number" ? NUMBER : STRING,
        });
      }
    }
  }
  return entries
    .filter((entry) => entry.name.toLowerCase().startsWith(query))
    .map((entry) => {
      const typeText = entry.type ? describeType(entry.type) : "value";
      return {
        id: `field:${entry.name}`,
        kind: "field" as const,
        name: entry.name,
        callable: false,
        detailKey: "workspace.scripts.studio.expression.completion.fieldDescription",
        detailParams: { name: entry.name, type: typeText },
        signature: `${entry.name}: ${typeText}`,
      };
    });
}

function blockAreaFieldCandidates(query: string): ScriptCompletionCandidate[] {
  return (OBJECT_PROPERTIES.get("blockArea") ?? [])
    .filter((entry) => entry.name.toLowerCase().startsWith(query))
    .map((entry) => {
      const typeText = describeType(entry.type);
      return {
        id: `field:${entry.name}`,
        kind: "field" as const,
        name: entry.name,
        callable: false,
        detailKey: "workspace.scripts.studio.expression.completion.fieldDescription",
        detailParams: { name: entry.name, type: typeText },
        signature: `${entry.name}: ${typeText}`,
      };
    });
}

function isBlockAreaReceiverSource(receiverSource: string): boolean {
  const normalized = receiverSource.replace(/\s+/gu, "");
  return normalized === "blockArea" || /^chart\.blockAreas\[[^\]]+\]$/u.test(normalized);
}

function memberCandidates(
  type: StepValueType,
  query: string,
  context: ScriptFormulaCompletionContext,
): ScriptCompletionCandidate[] {
  const fields = fieldCandidates(type, query, context);
  const methods = methodNamesForType(type)
    .filter((name) => name.toLowerCase().startsWith(query))
    .map((name): ScriptCompletionCandidate => ({
      id: `method:${name}`,
      kind: "method",
      name,
      callable: true,
      detailKey: `workspace.scripts.studio.expression.help.${name}`,
      signature: methodSignature(name, type),
    }));
  return [...fields, ...methods];
}

function parameterCandidates(
  context: ScriptFormulaCompletionContext,
  query: string,
  dotted: boolean,
): ScriptCompletionCandidate[] {
  return (context.parameterNames ?? [])
    .filter((name) => {
      const lower = name.toLowerCase();
      return dotted
        ? lower.startsWith(query)
        : lower.startsWith(query) || `params.${lower}`.startsWith(query);
    })
    .map((name) => ({
      id: `parameter:${name}`,
      kind: "parameter" as const,
      name: dotted ? name : `params.${name}`,
      callable: false,
      detailKey: "workspace.scripts.studio.expression.help.parameter",
    }));
}

function bareValueCandidates(
  context: ScriptFormulaCompletionContext,
  query: string,
): ScriptCompletionCandidate[] {
  const candidates: ScriptCompletionCandidate[] = [];
  const seenValues = new Set<string>();
  const pushValue = (candidate: ScriptCompletionCandidate) => {
    if (seenValues.has(candidate.name)) {
      return;
    }
    seenValues.add(candidate.name);
    candidates.push(candidate);
  };

  for (const binding of context.bindings) {
    if (binding.name.toLowerCase().startsWith(query)) {
      pushValue({
        id: `binding:${binding.name}:${binding.object}`,
        kind: "binding",
        name: binding.name,
        callable: false,
        detailKey: "workspace.scripts.studio.expression.help.binding",
        signature: formatStepType({ kind: "object", name: binding.object }),
      });
    }
  }
  const variableNames = context.variables ?? [...context.variableTypes.keys()];
  for (const name of variableNames) {
    if (name.toLowerCase().startsWith(query)) {
      pushValue({
        id: `variable:${name}`,
        kind: "variable",
        name,
        callable: false,
        detailKey: "workspace.scripts.studio.expression.help.variable",
        signature: formatStepType(context.variableTypes.get(name)),
      });
    }
  }
  for (const parameter of parameterCandidates(context, query, false)) {
    pushValue(parameter);
  }
  for (const name of CONSTANT_NAMES) {
    if (name.toLowerCase().startsWith(query)) {
      pushValue({
        id: `constant:${name}`,
        kind: "constant",
        name,
        callable: false,
        detailKey: `workspace.scripts.studio.expression.help.${name}`,
      });
    }
  }
  for (const name of ORDERED_METHOD_NAMES) {
    if (name.toLowerCase().startsWith(query)) {
      candidates.push({
        id: `function:${name}`,
        kind: "function",
        name,
        callable: true,
        detailKey: `workspace.scripts.studio.expression.help.${name}`,
      });
    }
  }
  return candidates;
}

/**
 * Return completion candidates for a member access after `.` or a bare word of
 * at least three characters. A null result means no suggestion surface is due.
 */
export function scriptFormulaCompletionAt(
  value: string,
  caret: number,
  context: ScriptFormulaCompletionContext,
): ScriptFormulaCompletion | null {
  const safeCaret = Math.max(0, Math.min(caret, value.length));
  const beforeCaret = value.slice(0, safeCaret);
  const partialMatch = /([A-Za-z_][A-Za-z0-9_]*)?$/u.exec(beforeCaret);
  const partial = partialMatch?.[1] ?? "";
  const wordStart = safeCaret - partial.length;
  let replaceEnd = safeCaret;
  while (replaceEnd < value.length && /[A-Za-z0-9_]/u.test(value[replaceEnd] ?? "")) {
    replaceEnd += 1;
  }
  const query = partial.toLowerCase();
  const dotIndex = wordStart - 1;
  const isMemberAccess = dotIndex >= 0 && value[dotIndex] === ".";

  if (!isMemberAccess) {
    if (partial.length < 3) {
      return null;
    }
    const candidates = bareValueCandidates(context, query);
    if (candidates.length === 0) {
      return null;
    }
    return {
      key: `${safeCaret}:${replaceEnd}:${value}`,
      replaceStart: wordStart,
      replaceEnd,
      candidates,
    };
  }

  const receiverEnd = dotIndex;
  let tokens: readonly ScriptFormulaTokenSpan[];
  try {
    tokens = tokenizeScriptFormulaWithSpans(value.slice(0, receiverEnd));
  } catch {
    return null;
  }
  const lastToken = previousSignificant(tokens, tokens.length - 1);
  if (lastToken === undefined) {
    return null;
  }
  const receiverStart = receiverStartToken(tokens, lastToken);
  if (receiverStart === undefined) {
    return null;
  }
  const receiverSource = value.slice(tokens[receiverStart]?.start ?? 0, receiverEnd).trimEnd();
  if (!receiverSource) {
    return null;
  }

  let candidates: ScriptCompletionCandidate[];
  if (receiverSource === "params") {
    candidates = parameterCandidates(context, query, true);
  } else if (isBlockAreaReceiverSource(receiverSource)) {
    const fields = blockAreaFieldCandidates(query);
    const methods = methodNamesForType({ kind: "unknown" })
      .filter((name) => name === "isNumber" && name.toLowerCase().startsWith(query))
      .map((name): ScriptCompletionCandidate => ({
        id: `method:${name}`,
        kind: "method",
        name,
        callable: true,
        detailKey: `workspace.scripts.studio.expression.help.${name}`,
        signature: methodSignature(name, { kind: "unknown" }),
      }));
    candidates = [...fields, ...methods];
  } else {
    const receiver = parseScriptFormulaWithError(receiverSource);
    if (!receiver.ok) {
      return null;
    }
    const bindingTypes = new Map(
      context.bindings.map((binding) => [binding.name, binding.object] as const),
    );
    const receiverType = inferStepValueType(receiver.value, context.variableTypes, bindingTypes);
    candidates = memberCandidates(receiverType, query, context);
  }
  if (candidates.length === 0) {
    return null;
  }
  return {
    key: `${safeCaret}:${replaceEnd}:${value}`,
    replaceStart: wordStart,
    replaceEnd,
    candidates,
  };
}
