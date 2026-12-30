/**
 * Pure script-parameter authoring rules: declarations, names, persistence
 * normalization, reference counting, and parameter-reference renaming.
 */
import {
  parameterKeys,
  type ExtensionBlockAreaParameter,
  type ExtensionExpressionParameter,
  type ExtensionJudgeLineMode,
  type ExtensionJudgeLineParameter,
  type ExtensionNumberParameter,
  type ExtensionParameter,
  type ExtensionParameterSchema,
  type ExtensionSelectOption,
  type ExtensionSelectParameter,
} from "../../../../../core/scripts/parameters.ts";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import type { ExtensionText } from "../../../../../core/scripts/i18n.ts";
import { isRecord } from "../../../../../core/utils/guards.ts";

/** Parameter kinds in authoring-menu order. */
export const SCRIPT_PARAMETER_KINDS = [
  "number",
  "boolean",
  "text",
  "select",
  "color",
  "beat",
  "judgeLine",
  "blockArea",
  "expression",
] as const;

/** One authorable extension parameter kind. */
export type ScriptParameterKind = (typeof SCRIPT_PARAMETER_KINDS)[number];

/** Why a proposed parameter key cannot be used in the current schema. */
export type ScriptParameterNameIssue = "empty" | "invalid" | "reserved" | "duplicate";

const PARAMETER_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const RESERVED_PARAMETER_NAMES: ReadonlySet<string> = new Set([
  "self",
  "selection",
  "metadata",
  "params",
  "chart",
  "trigger",
  "true",
  "false",
  "null",
]);
const JUDGE_LINE_MODES: readonly ExtensionJudgeLineMode[] = ["exact", "range", "global"];

function orderedEntries(
  schema: ExtensionParameterSchema | undefined,
): [string, ExtensionParameter][] {
  if (!schema) {
    return [];
  }
  return parameterKeys(schema).map((key) => [key, schema.parameters[key]]);
}

function schemaFromEntries(
  entries: readonly (readonly [string, ExtensionParameter])[],
): ExtensionParameterSchema | undefined {
  if (entries.length === 0) {
    return undefined;
  }
  return { parameters: Object.fromEntries(entries) };
}

/** Create a declaration containing only the kind and the fields that kind requires. */
export function createScriptParameter(kind: ScriptParameterKind): ExtensionParameter {
  switch (kind) {
    case "number":
      return { kind: "number" };
    case "boolean":
      return { kind: "boolean" };
    case "text":
      return { kind: "text" };
    case "select":
      return {
        kind: "select",
        options: [
          { value: "option1", label: "option1" },
          { value: "option2", label: "option2" },
        ],
      };
    case "color":
      return { kind: "color" };
    case "beat":
      return { kind: "beat" };
    case "judgeLine":
      return { kind: "judgeLine" };
    case "blockArea":
      return { kind: "blockArea" };
    case "expression":
      return { kind: "expression", vocabulary: "notes" };
  }
}

/** Pick the first free generated key (`param1`, `param2`, ...). */
export function nextScriptParameterName(schema: ExtensionParameterSchema | undefined): string {
  const names = new Set(Object.keys(schema?.parameters ?? {}));
  for (let suffix = 1; ; suffix += 1) {
    const candidate = `param${suffix}`;
    if (!names.has(candidate)) {
      return candidate;
    }
  }
}

/** Return the first reason a parameter key is unusable in this schema. */
export function scriptParameterNameIssue(
  raw: string,
  schema: ExtensionParameterSchema | undefined,
  currentName?: string,
): ScriptParameterNameIssue | null {
  const candidate = raw.trim();
  if (!candidate) {
    return "empty";
  }
  if (!PARAMETER_NAME_PATTERN.test(candidate)) {
    return "invalid";
  }
  if (RESERVED_PARAMETER_NAMES.has(candidate)) {
    return "reserved";
  }
  if (candidate !== currentName && Object.hasOwn(schema?.parameters ?? {}, candidate)) {
    return "duplicate";
  }
  return null;
}

/** Append one parameter declaration after the existing definitions. */
export function addScriptParameter(
  schema: ExtensionParameterSchema | undefined,
  name: string,
  parameter: ExtensionParameter,
): ExtensionParameterSchema {
  return schemaFromEntries([
    ...orderedEntries(schema),
    [name, parameter],
  ]) as ExtensionParameterSchema;
}

/** Replace one parameter declaration without changing its position. */
export function updateScriptParameter(
  schema: ExtensionParameterSchema,
  name: string,
  parameter: ExtensionParameter,
): ExtensionParameterSchema {
  return schemaFromEntries(
    orderedEntries(schema).map(([key, current]) => [key, key === name ? parameter : current]),
  ) as ExtensionParameterSchema;
}

/** Rename one parameter while preserving key order, or return null on a collision. */
export function renameScriptParameter(
  schema: ExtensionParameterSchema,
  oldName: string,
  newName: string,
): ExtensionParameterSchema | null {
  if (oldName === newName || !Object.hasOwn(schema.parameters, oldName)) {
    return schema;
  }
  if (Object.hasOwn(schema.parameters, newName)) {
    return null;
  }
  return schemaFromEntries(
    orderedEntries(schema).map(([key, parameter]) => [key === oldName ? newName : key, parameter]),
  ) as ExtensionParameterSchema;
}

/** Remove one parameter; the last removal produces an absent schema. */
export function removeScriptParameter(
  schema: ExtensionParameterSchema,
  name: string,
): ExtensionParameterSchema | undefined {
  return schemaFromEntries(orderedEntries(schema).filter(([key]) => key !== name));
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function normalizeExtensionText(value: unknown): ExtensionText | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (!isRecord(value) || typeof value.key !== "string") {
    return undefined;
  }
  if (value.params === undefined) {
    return { key: value.key };
  }
  if (!isRecord(value.params)) {
    return undefined;
  }
  const params: Record<string, string | number> = {};
  for (const [key, param] of Object.entries(value.params)) {
    if (typeof param !== "string" && typeof param !== "number") {
      return undefined;
    }
    params[key] = param;
  }
  return { key: value.key, params };
}

function normalizeSelectOption(value: unknown): ExtensionSelectOption | null {
  if (!isRecord(value) || typeof value.value !== "string" || !value.value) {
    return null;
  }
  return {
    value: value.value,
    label: normalizeExtensionText(value.label) ?? value.value,
  };
}

function normalizeParameter(value: unknown): ExtensionParameter | null {
  if (!isRecord(value) || typeof value.kind !== "string") {
    return null;
  }
  switch (value.kind) {
    case "number": {
      const parameter: ExtensionNumberParameter = {
        kind: "number",
        ...(typeof value.min === "number" && Number.isFinite(value.min) ? { min: value.min } : {}),
        ...(typeof value.max === "number" && Number.isFinite(value.max) ? { max: value.max } : {}),
        ...(typeof value.step === "number" && Number.isFinite(value.step) && value.step > 0
          ? { step: value.step }
          : {}),
      };
      return parameter;
    }
    case "boolean":
      return { kind: "boolean" };
    case "text":
      return { kind: "text" };
    case "select": {
      if (!Array.isArray(value.options)) {
        return null;
      }
      const options: ExtensionSelectOption[] = [];
      const seen = new Set<string>();
      for (const option of value.options) {
        const normalized = normalizeSelectOption(option);
        if (!normalized || seen.has(normalized.value)) {
          return null;
        }
        seen.add(normalized.value);
        options.push(normalized);
      }
      if (options.length === 0) {
        return null;
      }
      const parameter: ExtensionSelectParameter = { kind: "select", options };
      return parameter;
    }
    case "color":
      return { kind: "color" };
    case "beat":
      return { kind: "beat" };
    case "judgeLine": {
      const rawModes: readonly unknown[] = Array.isArray(value.modes) ? value.modes : [];
      const modes = JUDGE_LINE_MODES.filter((mode) => rawModes.includes(mode));
      const parameter: ExtensionJudgeLineParameter = {
        kind: "judgeLine",
        ...(isPositiveInteger(value.count) ? { count: value.count } : {}),
        ...(value.multiple === true ? { multiple: true } : {}),
        ...(modes.length ? { modes } : {}),
      };
      return parameter;
    }
    case "blockArea": {
      const parameter: ExtensionBlockAreaParameter = {
        kind: "blockArea",
        ...(value.multiple === true ? { multiple: true } : {}),
        ...(typeof value.allowAuto === "boolean" ? { allowAuto: value.allowAuto } : {}),
      };
      return parameter;
    }
    case "expression": {
      if (value.vocabulary !== "notes" && value.vocabulary !== "events") {
        return null;
      }
      const parameter: ExtensionExpressionParameter = {
        kind: "expression",
        vocabulary: value.vocabulary,
      };
      return parameter;
    }
    default:
      return null;
  }
}

/**
 * Normalize persisted local parameter declarations to the authorable subset.
 *
 * Older or hand-edited rows may carry defaults, constraints, display labels, or
 * other extension-only options; those are not part of local parameter authoring
 * and are discarded. Invalid entries are dropped.
 */
export function normalizeScriptParameterSchema(
  value: unknown,
): ExtensionParameterSchema | undefined {
  if (!isRecord(value) || !isRecord(value.parameters)) {
    return undefined;
  }
  const raw = value.parameters;
  const providedOrder = Array.isArray(value.order)
    ? value.order.filter((key): key is string => typeof key === "string")
    : [];
  const orderedKeys = [
    ...new Set([...providedOrder, ...Object.keys(raw)].filter((key) => Object.hasOwn(raw, key))),
  ];
  const entries: [string, ExtensionParameter][] = [];
  for (const key of orderedKeys) {
    if (scriptParameterNameIssue(key, undefined) !== null) {
      continue;
    }
    const parameter = normalizeParameter(raw[key]);
    if (parameter) {
      entries.push([key, parameter]);
    }
  }
  return schemaFromEntries(entries);
}

/**
 * Count parameter references in authored steps by parameter name.
 *
 * Recognizes the step forms lowered by `stepProgram`: `{ parameter }`,
 * `{ expression }`, semantic targets (`mode: "param"`), and compiler-shaped
 * `kind: "parameter"` nodes.
 */
export function countScriptParameterReferences(
  steps: readonly ExtensionScriptStep[],
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  const add = (name: string) => counts.set(name, (counts.get(name) ?? 0) + 1);
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item);
      }
      return;
    }
    if (!isRecord(value)) {
      return;
    }
    if (typeof value.expression === "string") {
      add(value.expression);
    } else if (typeof value.parameter === "string") {
      add(value.parameter);
    } else if (value.mode === "param" && typeof value.name === "string") {
      add(value.name);
    } else if (value.kind === "parameter" && typeof value.name === "string") {
      add(value.name);
    }
    for (const child of Object.values(value)) {
      if (child !== null && typeof child === "object") {
        visit(child);
      }
    }
  };
  visit(steps);
  return counts;
}

function renameInValue(value: unknown, oldName: string, newName: string): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const renamed = renameInValue(item, oldName, newName);
      changed ||= renamed !== item;
      return renamed;
    });
    return changed ? next : value;
  }
  if (!isRecord(value)) {
    return value;
  }
  let changed = false;
  let next: Record<string, unknown> | null = null;
  const writable = () => {
    if (!next) {
      next = { ...value };
    }
    return next;
  };
  if (typeof value.expression === "string" && value.expression === oldName) {
    writable().expression = newName;
    changed = true;
  } else if (typeof value.parameter === "string" && value.parameter === oldName) {
    writable().parameter = newName;
    changed = true;
  } else if (value.mode === "param" && typeof value.name === "string" && value.name === oldName) {
    writable().name = newName;
    changed = true;
  } else if (
    value.kind === "parameter" &&
    typeof value.name === "string" &&
    value.name === oldName
  ) {
    writable().name = newName;
    changed = true;
  }
  for (const [key, child] of Object.entries(value)) {
    if (child === null || typeof child !== "object") {
      continue;
    }
    const renamed = renameInValue(child, oldName, newName);
    if (renamed !== child) {
      writable()[key] = renamed;
      changed = true;
    }
  }
  return changed && next ? next : value;
}

/** Rename every parameter reference in steps, preserving unchanged branches by identity. */
export function renameScriptParameterReferences(
  steps: readonly ExtensionScriptStep[],
  oldName: string,
  newName: string,
): readonly ExtensionScriptStep[] {
  if (oldName === newName) {
    return steps;
  }
  return renameInValue(steps, oldName, newName) as readonly ExtensionScriptStep[];
}
