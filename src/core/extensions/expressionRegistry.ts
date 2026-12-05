/** Owns Extension-provided script expression fields, methods, and inline values. */

import type { Chart } from "../global/chart/chart.ts";
import type { StepAssignmentValue } from "./steps.ts";
import type { ExtensionText } from "./i18n.ts";

/** The chart object family a registered expression contribution can target. */
export type ExpressionObject = "lines" | "notes" | "events";

/** The value families understood by the script editor and validator. */
export type ExpressionValueType =
  | "number"
  | "string"
  | "boolean"
  | "beat"
  | "color"
  | "enum"
  | "value"
  | "array"
  /** Legacy spelling accepted for persisted Extension registrations. */
  | "collection";

/** A stable owner-local identity carried by persisted expression references. */
export interface ExpressionRegistrationRef {
  readonly owner: string;
  readonly id: string;
}

/** One option for an Extension-owned enum field. */
export interface ExpressionEnumOption {
  readonly value: string | number;
  readonly label: ExtensionText;
}

/** Shared metadata for one registered expression item. */
interface ExpressionItemDefinition {
  readonly id: string;
  readonly name: string;
  readonly label?: ExtensionText;
  readonly valueType: ExpressionValueType;
  /** Required for collection-valued contributions so loop bindings stay statically typed. */
  readonly collectionObject?: ExpressionObject;
  readonly enumOptions?: readonly ExpressionEnumOption[];
}

/** A field contributed to one chart object type. The chart property is read directly. */
export interface ExpressionFieldDefinition extends ExpressionItemDefinition {
  readonly object: ExpressionObject;
  readonly writable?: boolean;
  /** Optional setter used when the member appears in an assignment target. */
  write?(
    context: ExpressionEvaluationContext,
    receiver: unknown,
    value: unknown,
  ): unknown | Promise<void>;
}

/** Evaluation input supplied to registered methods and inline variables. */
export interface ExpressionEvaluationContext {
  readonly chart: Chart;
  readonly signal: AbortSignal;
  readonly params: Readonly<Record<string, unknown>>;
  readonly selectedObjects: readonly Record<string, unknown>[];
  readonly selectedLines: readonly Record<string, unknown>[];
  readonly bindings: ReadonlyMap<string, Record<string, unknown>>;
  readonly variables: ReadonlyMap<string, unknown>;
}

/** A method called with the selected receiver and optional arguments. */
export interface ExpressionMethodDefinition extends ExpressionItemDefinition {
  readonly receiver: ExpressionObject | "collection";
  evaluate(
    context: ExpressionEvaluationContext,
    receiver: unknown,
    args: readonly StepAssignmentValue[],
  ): unknown | Promise<unknown>;
}

/** A value that can be inserted without an explicit receiver. */
export interface ExpressionInlineVariableDefinition extends ExpressionItemDefinition {
  evaluate(context: ExpressionEvaluationContext): unknown | Promise<unknown>;
}

/** One owner registration. Empty arrays are accepted so callers can build it incrementally. */
export interface ExpressionRegistration {
  readonly fields?: readonly ExpressionFieldDefinition[];
  readonly methods?: readonly ExpressionMethodDefinition[];
  readonly inlineVariables?: readonly ExpressionInlineVariableDefinition[];
}

/** A field snapshot annotated with its Extension source for the editor. */
export interface ExpressionFieldSnapshot extends ExpressionFieldDefinition {
  readonly ref: ExpressionRegistrationRef;
  readonly source: string;
}

/** A method snapshot annotated with its Extension source for the editor. */
export interface ExpressionMethodSnapshot extends ExpressionMethodDefinition {
  readonly ref: ExpressionRegistrationRef;
  readonly source: string;
}

/** An inline variable snapshot annotated with its Extension source for the editor. */
export interface ExpressionInlineVariableSnapshot extends ExpressionInlineVariableDefinition {
  readonly ref: ExpressionRegistrationRef;
  readonly source: string;
}

/** The immutable registry view consumed by validators and React surfaces. */
export interface ExpressionRegistrySnapshot {
  readonly fields: readonly ExpressionFieldSnapshot[];
  readonly methods: readonly ExpressionMethodSnapshot[];
  readonly inlineVariables: readonly ExpressionInlineVariableSnapshot[];
}

const EMPTY_SNAPSHOT: ExpressionRegistrySnapshot = Object.freeze({
  fields: Object.freeze([]),
  methods: Object.freeze([]),
  inlineVariables: Object.freeze([]),
});

function key(owner: string, id: string): string {
  return `${owner}:${id}`;
}

function checkId(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9._-]{0,63}$/u.test(value)) {
    throw new Error(`${label} id must match /^[a-z][a-z0-9._-]{0,63}$/`);
  }
  return value;
}

function checkName(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(value)) {
    throw new Error(`${label} name must be a safe identifier`);
  }
  return value;
}

function checkDefinition(definition: ExpressionRegistration): void {
  const checkValueType = (item: ExpressionItemDefinition, label: string): void => {
    const isArray = item.valueType === "array" || item.valueType === "collection";
    if (isArray && item.collectionObject === undefined) {
      throw new Error(`${label} collectionObject is required: ${item.name}`);
    }
    if (!isArray && item.collectionObject !== undefined) {
      throw new Error(`${label} collectionObject is only valid for arrays: ${item.name}`);
    }
  };
  for (const field of definition.fields ?? []) {
    checkId(field.id, "Expression field");
    checkName(field.name, "Expression field");
    checkValueType(field, "Expression field");
    if (!(["lines", "notes", "events"] as readonly string[]).includes(field.object)) {
      throw new Error(`Expression field object is invalid: ${field.name}`);
    }
  }
  for (const method of definition.methods ?? []) {
    checkId(method.id, "Expression method");
    checkName(method.name, "Expression method");
    checkValueType(method, "Expression method");
    if (
      method.receiver !== "collection" &&
      !(["lines", "notes", "events"] as readonly string[]).includes(method.receiver)
    ) {
      throw new Error(`Expression method receiver is invalid: ${method.name}`);
    }
    if (typeof method.evaluate !== "function") {
      throw new Error(`Expression method evaluator is missing: ${method.name}`);
    }
  }
  for (const variable of definition.inlineVariables ?? []) {
    checkId(variable.id, "Expression inline variable");
    checkName(variable.name, "Expression inline variable");
    checkValueType(variable, "Expression inline variable");
    if (typeof variable.evaluate !== "function") {
      throw new Error(`Expression inline variable evaluator is missing: ${variable.name}`);
    }
  }
}

const fields = new Map<string, ExpressionFieldSnapshot>();
const methods = new Map<string, ExpressionMethodSnapshot>();
const inlineVariables = new Map<string, ExpressionInlineVariableSnapshot>();
const listeners = new Set<() => void>();
let currentSnapshot: ExpressionRegistrySnapshot = EMPTY_SNAPSHOT;

function refresh(): void {
  currentSnapshot = Object.freeze({
    fields: Object.freeze([...fields.values()]),
    methods: Object.freeze([...methods.values()]),
    inlineVariables: Object.freeze([...inlineVariables.values()]),
  });
  for (const listener of [...listeners]) {
    listener();
  }
}

/** The process-wide registry used by scripts and the editor. */
export const expressionRegistry = {
  /** Register a contribution under one Extension owner and return its disposer. */
  register(owner: string, definition: ExpressionRegistration): () => void {
    if (!owner || typeof owner !== "string") {
      throw new Error("Expression registration owner is required");
    }
    checkDefinition(definition);
    const incoming = [
      ...(definition.fields ?? []).map((item) => [fields, item.id] as const),
      ...(definition.methods ?? []).map((item) => [methods, item.id] as const),
      ...(definition.inlineVariables ?? []).map((item) => [inlineVariables, item.id] as const),
    ];
    for (const [map, id] of incoming) {
      if (map.has(key(owner, id))) {
        throw new Error(`Expression item is already registered: ${owner}:${id}`);
      }
    }
    const added: string[] = [];
    for (const item of definition.fields ?? []) {
      const itemKey = key(owner, item.id);
      fields.set(itemKey, Object.freeze({ ...item, ref: { owner, id: item.id }, source: owner }));
      added.push(`field:${itemKey}`);
    }
    for (const item of definition.methods ?? []) {
      const itemKey = key(owner, item.id);
      methods.set(itemKey, Object.freeze({ ...item, ref: { owner, id: item.id }, source: owner }));
      added.push(`method:${itemKey}`);
    }
    for (const item of definition.inlineVariables ?? []) {
      const itemKey = key(owner, item.id);
      inlineVariables.set(
        itemKey,
        Object.freeze({ ...item, ref: { owner, id: item.id }, source: owner }),
      );
      added.push(`inline:${itemKey}`);
    }
    refresh();
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      for (const entry of added) {
        const separator = entry.indexOf(":");
        const kind = entry.slice(0, separator);
        const itemKey = entry.slice(separator + 1);
        if (kind === "field") {
          fields.delete(itemKey);
        }
        if (kind === "method") {
          methods.delete(itemKey);
        }
        if (kind === "inline") {
          inlineVariables.delete(itemKey);
        }
      }
      refresh();
    };
  },
  /** Remove every contribution owned by one Extension. */
  removeOwner(owner: string): number {
    let removed = 0;
    for (const map of [fields, methods, inlineVariables]) {
      for (const [itemKey] of map) {
        if (itemKey.startsWith(`${owner}:`)) {
          map.delete(itemKey);
          removed += 1;
        }
      }
    }
    if (removed) {
      refresh();
    }
    return removed;
  },
  /** Read the immutable view used by React and the step validator. */
  snapshot(): ExpressionRegistrySnapshot {
    return currentSnapshot;
  },
  /** Alias used by host surfaces that follow the external-store convention. */
  getSnapshot(): ExpressionRegistrySnapshot {
    return currentSnapshot;
  },
  /** Subscribe to registration and unload changes. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Resolve one registered field by its persisted owner/id reference. */
  field(ref: ExpressionRegistrationRef): ExpressionFieldSnapshot | undefined {
    return fields.get(key(ref.owner, ref.id));
  },
  /** Resolve one registered method by its persisted owner/id reference. */
  method(ref: ExpressionRegistrationRef): ExpressionMethodSnapshot | undefined {
    return methods.get(key(ref.owner, ref.id));
  },
  /** Resolve one registered inline variable by its persisted owner/id reference. */
  inlineVariable(ref: ExpressionRegistrationRef): ExpressionInlineVariableSnapshot | undefined {
    return inlineVariables.get(key(ref.owner, ref.id));
  },
};
