/**
 * Expression editing operations, the field catalogs they edit, and the field picker.
 *
 * A block editor changes one expression at a time: apply an operator at a path,
 * replace a leaf, default a new assignment. These are the pure transitions, kept
 * beside the field metadata they consult rather than inside the component.
 */
/* eslint-disable max-lines -- one cluster of related editors, kept in one place on purpose. */

import { useSyncExternalStore } from "react";
import { binaryExpression, unaryExpression } from "../../../../../core/extensions/scriptBlocks.ts";

import { isChartObjectId, type ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { type NoteType } from "../../../../../core/global/chart/chart.ts";

import {
  ASSIGNABLE_STEP_FIELDS,
  inferStepValueType,
  isArrayStepValueType,
  stepArrayElement,
} from "../../../../../core/extensions/steps.ts";
import {
  expressionRegistry,
  type ExpressionRegistrationRef,
} from "../../../../../core/extensions/expressionRegistry.ts";
import type { EditorCompileResult } from "../../../../../core/extensions/editorProgram.ts";
import type {
  AssignStep,
  ExtensionScriptStep,
  StepAssignmentValue,
  StepAssignableExpression,
  StepBinaryOperator,
  StepScopeInfo,
  StepUnaryOperator,
} from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";

import { useTranslation } from "../../../../../i18n/react.ts";

import {
  fieldPathIndex,
  fieldPathPart,
  type ExpressionOperation as ExpressionOperationModel,
} from "./scriptExpressionEditorModel.ts";
import { type InsertionTarget } from "./scriptEditorModel.ts";

import type {
  BindingInfo,
  DropAnchor,
  ExpressionPath,
  FieldObject,
  StepPath,
  StepPathPart,
  Variable,
} from "./scriptEditorTypes.ts";
export type ExpressionOperation = ExpressionOperationModel;
export function applyExpressionOperation(
  value: StepAssignmentValue,
  operation: ExpressionOperation,
  variable: Variable,
  variables: readonly string[],
  bindings: readonly BindingInfo[],
  mode: "value" | "target" = "value",
): StepAssignmentValue {
  if (operation === "literal-number") {
    return 0;
  }
  if (operation === "literal-beat") {
    return [0, 0, 1];
  }
  if (operation === "literal-boolean") {
    return false;
  }
  if (operation === "literal-string") {
    return "";
  }
  if (operation === "parameter") {
    return { parameter: "value" };
  }
  if (operation.startsWith("binding:")) {
    const [, name] = operation.split(":");
    return { kind: "identifier", name: name ?? "" };
  }
  if (operation.startsWith("variable:")) {
    return { kind: "variable", name: operation.slice("variable:".length) };
  }
  if (operation === "constant:selection") {
    return { kind: "selection" };
  }
  if (operation === "constant:chart") {
    return { kind: "chart" };
  }
  if (operation === "constant:trigger") {
    return { kind: "trigger" };
  }
  if (operation === "property") {
    const currentReceiver =
      mode === "target" && isRecord(value) && value.kind === "member"
        ? (value.receiver as StepAssignmentValue)
        : value;
    const receiver =
      isRecord(currentReceiver) && currentReceiver.kind !== "empty"
        ? currentReceiver
        : { kind: "selection" as const };
    const object =
      isRecord(receiver) &&
      (receiver.object === "lines" || receiver.object === "notes" || receiver.object === "events")
        ? receiver.object
        : variable === "note"
          ? "notes"
          : "events";
    if (mode === "target" && isRecord(value) && value.kind === "empty") {
      const collection = {
        kind: "member" as const,
        receiver: { kind: "selection" as const },
        name: object,
      };
      const field =
        object === "notes" ? noteFields[0] : object === "events" ? eventFields[0] : lineFields[0];
      return { kind: "member", receiver: collection, name: field };
    }
    if (isRecord(receiver) && (receiver.kind === "selection" || receiver.kind === "chart")) {
      return {
        kind: "member",
        receiver,
        name: object,
      };
    }
    if (isRecord(receiver) && receiver.kind === "trigger") {
      return {
        kind: "member",
        receiver,
        name: "number",
      };
    }
    const field =
      object === "notes" ? noteFields[0] : object === "events" ? eventFields[0] : lineFields[0];
    return {
      kind: "member",
      receiver,
      name: field,
    };
  }
  if (operation.startsWith("extension-property:")) {
    const [, owner, id] = operation.split(":");
    const field = expressionRegistry
      .snapshot()
      .fields.find((candidate) => candidate.ref.owner === owner && candidate.ref.id === id);
    const currentReceiver =
      mode === "target" && isRecord(value) && value.kind === "member"
        ? (value.receiver as StepAssignmentValue)
        : value;
    const object = field?.object ?? (variable === "note" ? "notes" : "events");
    const receiver =
      isRecord(currentReceiver) && currentReceiver.kind !== "empty"
        ? currentReceiver
        : {
            kind: "member" as const,
            receiver: { kind: "selection" as const },
            name: object,
          };
    return {
      kind: "member",
      receiver,
      name: field?.name ?? "",
      extension: field?.ref,
    };
  }
  if (operation === "index") {
    const receiver =
      mode === "target" && isRecord(value) && value.kind === "index"
        ? (value.receiver as StepAssignmentValue)
        : value;
    return { kind: "index", receiver, index: 0 };
  }
  if (operation.startsWith("unary:")) {
    return unaryExpression(operation.slice("unary:".length) as StepUnaryOperator, 0);
  }
  if (operation.startsWith("binary:")) {
    return binaryExpression(operation.slice("binary:".length) as StepBinaryOperator, 0, 0);
  }
  if (operation === "method") {
    const currentReceiver =
      isRecord(value) && value.kind !== "empty"
        ? value
        : {
            kind: "member" as const,
            receiver: { kind: "selection" as const },
            name: variable === "note" ? "notes" : "events",
          };
    return {
      kind: "method",
      method: "count",
      receiver: currentReceiver,
    };
  }
  if (operation.startsWith("extension-method:")) {
    const [, owner, id] = operation.split(":");
    const method = expressionRegistry
      .snapshot()
      .methods.find((candidate) => candidate.ref.owner === owner && candidate.ref.id === id);
    const currentReceiver =
      isRecord(value) && value.kind !== "empty"
        ? value
        : {
            kind: "member" as const,
            receiver: { kind: "selection" as const },
            name: variable === "note" ? "notes" : "events",
          };
    return {
      kind: "method",
      method: method?.name ?? "",
      extension: method?.ref,
      receiver: currentReceiver,
    };
  }
  if (operation.startsWith("inline:")) {
    const [, owner, id] = operation.split(":");
    const variableDefinition = expressionRegistry
      .snapshot()
      .inlineVariables.find(
        (candidate) => candidate.ref.owner === owner && candidate.ref.id === id,
      );
    return {
      kind: "inlineVariable",
      name: variableDefinition?.name ?? "",
      extension: variableDefinition?.ref ?? { owner: owner ?? "", id: id ?? "" },
    };
  }
  return { kind: "variable", name: variables[0] ?? "" };
}

export function updateExpressionValueAtPath(
  value: StepAssignmentValue,
  path: ExpressionPath,
  update: (value: StepAssignmentValue) => StepAssignmentValue,
): StepAssignmentValue {
  const [part, ...rest] = path;
  if (!part) {
    return update(value);
  }
  if (!isRecord(value)) {
    return value;
  }
  if (part === "operand" && "value" in value) {
    return {
      ...value,
      value: updateExpressionValueAtPath(value.value as StepAssignmentValue, rest, update),
    } as StepAssignmentValue;
  }
  if (part === "left" && "left" in value) {
    return {
      ...value,
      left: updateExpressionValueAtPath(value.left as StepAssignmentValue, rest, update),
    } as StepAssignmentValue;
  }
  if (part === "right" && "right" in value) {
    return {
      ...value,
      right: updateExpressionValueAtPath(value.right as StepAssignmentValue, rest, update),
    } as StepAssignmentValue;
  }
  if (part === "condition" && "condition" in value) {
    return {
      ...value,
      condition: updateExpressionValueAtPath(value.condition as StepAssignmentValue, rest, update),
    } as StepAssignmentValue;
  }
  if (part === "whenTrue" && "whenTrue" in value) {
    return {
      ...value,
      whenTrue: updateExpressionValueAtPath(value.whenTrue as StepAssignmentValue, rest, update),
    } as StepAssignmentValue;
  }
  if (part === "whenFalse" && "whenFalse" in value) {
    return {
      ...value,
      whenFalse: updateExpressionValueAtPath(value.whenFalse as StepAssignmentValue, rest, update),
    } as StepAssignmentValue;
  }
  if (part === "receiver" && "receiver" in value) {
    return {
      ...value,
      receiver: updateExpressionValueAtPath(value.receiver as StepAssignmentValue, rest, update),
    } as StepAssignmentValue;
  }
  if (part === "index" && "index" in value) {
    return {
      ...value,
      index: updateExpressionValueAtPath(value.index as StepAssignmentValue, rest, update),
    } as StepAssignmentValue;
  }
  if (part === "beatValue" && "value" in value) {
    return {
      ...value,
      value: updateExpressionValueAtPath(value.value as StepAssignmentValue, rest, update),
    } as StepAssignmentValue;
  }
  if (part === "numerator" && "numerator" in value) {
    return {
      ...value,
      numerator: updateExpressionValueAtPath(value.numerator as StepAssignmentValue, rest, update),
    } as StepAssignmentValue;
  }
  if (part === "denominator" && "denominator" in value) {
    return {
      ...value,
      denominator: updateExpressionValueAtPath(
        value.denominator as StepAssignmentValue,
        rest,
        update,
      ),
    } as StepAssignmentValue;
  }
  return value;
}

export function updateStepExpressionAtPath(
  step: ExtensionScriptStep,
  path: ExpressionPath,
  update: (value: StepAssignmentValue) => StepAssignmentValue,
): ExtensionScriptStep {
  const [root, ...rest] = path;
  if (!root) {
    return step;
  }
  const updateField = (value: StepAssignmentValue) =>
    updateExpressionValueAtPath(value, rest, update);
  if (step.op === "assign" || step.op === "define" || step.op === "set") {
    if (step.op === "assign" && root === "target") {
      return {
        ...step,
        target: updateField(
          (step.target ?? { kind: "empty" }) as unknown as StepAssignmentValue,
        ) as unknown as StepAssignableExpression,
      };
    }
    if (root === "value") {
      return { ...step, value: updateField(step.value) } as ExtensionScriptStep;
    }
  }
  if (step.op === "create" || step.op === "update") {
    const index = fieldPathIndex(root);
    if (index !== undefined) {
      const entry = step.fields[index];
      if (!entry) {
        return step;
      }
      const fieldRest = rest[0] === "value" ? rest.slice(1) : rest;
      const fields = [...step.fields];
      fields[index] = {
        ...entry,
        value: updateExpressionValueAtPath(entry.value, fieldRest, update),
      };
      return { ...step, fields };
    }
    if (step.op === "update" && root === "id") {
      return { ...step, id: updateField(step.id) };
    }
  }
  if (step.op === "delete" && root === "id") {
    return { ...step, id: updateField(step.id) };
  }
  if (step.op === "if" && root === "when") {
    return { ...step, when: updateField(step.when ?? false) };
  }
  if (step.op === "repeat" && root === "count") {
    const currentCount =
      typeof step.count === "number" ? step.count : (step.count as StepAssignmentValue);
    return { ...step, count: updateField(currentCount) as typeof step.count };
  }
  if (step.op === "for") {
    if (root === "from") {
      return { ...step, from: updateField(step.from) };
    }
    if (root === "to") {
      return { ...step, to: updateField(step.to) };
    }
    if (root === "step") {
      return { ...step, step: updateField(step.step ?? 1) };
    }
  }
  if (step.op === "while" && root === "condition") {
    return { ...step, condition: updateField(step.condition) };
  }
  if (step.op === "forEach" && root === "source") {
    return { ...step, source: updateField(step.source) };
  }
  return step;
}

export const noteFields = [...ASSIGNABLE_STEP_FIELDS.notes];
export const eventFields = [...ASSIGNABLE_STEP_FIELDS.events];
export const lineFields = [
  "Name",
  "Group",
  "Texture",
  "bpmfactor",
  "parentId",
  "father",
  "rotateWithFather",
  "isCover",
  "zOrder",
  "anchor",
  "isGif",
  "attachUI",
] as const;
export const metadataFields = [
  "name",
  "composer",
  "charter",
  "illustration",
  "level",
  "song",
  "background",
  "id",
  "ReduxVersion",
  "offset",
  "RPEVersion",
] as const;
export const noteTypeOrder: readonly NoteType[] = [1, 4, 3, 2];

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reject incomplete explicit object references before a node can be applied. */
export function hasInvalidFieldReference(
  value: unknown,
  validObjectIds?: ReadonlySet<ChartObjectId>,
): boolean {
  if (Array.isArray(value)) {
    return value.some((entry) => hasInvalidFieldReference(entry, validObjectIds));
  }
  if (!isRecord(value)) {
    return false;
  }
  if (value.kind === "member" && isRecord(value.receiver) && value.receiver.kind === "object") {
    if (
      !isChartObjectId(value.receiver.id) ||
      (validObjectIds !== undefined && !validObjectIds.has(value.receiver.id))
    ) {
      return true;
    }
  }
  return Object.values(value).some((entry) => hasInvalidFieldReference(entry, validObjectIds));
}

export function isParameterReference(value: StepAssignmentValue): boolean {
  return (
    isRecord(value) && (typeof value.parameter === "string" || typeof value.expression === "string")
  );
}

export function valueKind(value: StepAssignmentValue): string {
  if (Array.isArray(value)) {
    return "array";
  }
  if (typeof value === "number") {
    return "literal-number";
  }
  if (typeof value === "string") {
    return "literal-string";
  }
  if (typeof value === "boolean") {
    return "literal-boolean";
  }
  if (isParameterReference(value)) {
    return "parameter";
  }
  return isRecord(value) && typeof value.kind === "string" ? value.kind : "unknown";
}

export function defaultAssignment(
  kind: "notes" | "events",
  bindings: readonly BindingInfo[] = [],
): AssignStep {
  const field = kind === "notes" ? "positionX" : "startTime";
  return {
    op: "assign",
    target: {
      kind: "member",
      receiver: {
        kind: "member",
        receiver: { kind: "selection" },
        name: kind,
      },
      name: field,
    },
    value: 0,
  };
}

/** Return the first expression slot shown by a newly opened non-assignment editor. */
export function initialExpressionPath(step: ExtensionScriptStep): ExpressionPath | null {
  if (step.op === "assign") {
    return ["target"];
  }
  if (step.op === "define" || step.op === "set") {
    return ["value"];
  }
  if (step.op === "create" || step.op === "update") {
    if (step.fields.length > 0) {
      return [fieldPathPart(0), "value"];
    }
    return step.op === "update" ? ["id"] : null;
  }
  if (step.op === "delete") {
    return ["id"];
  }
  if (step.op === "if") {
    return step.when !== undefined ? ["when"] : null;
  }
  if (step.op === "repeat") {
    return ["count"];
  }
  if (step.op === "for") {
    return ["from"];
  }
  if (step.op === "while") {
    return ["condition"];
  }
  if (step.op === "forEach") {
    return ["source"];
  }
  return null;
}

/** Return the canonical writable target currently shown by an assignment editor. */
export function assignmentTarget(step: AssignStep): StepAssignableExpression {
  return step.target;
}

/** Infer the display domain for a target or expression without introducing a second selector. */
export function assignmentVariable(step: AssignStep): Variable {
  const target = assignmentTarget(step);
  const receiver = target?.receiver;
  if (isRecord(receiver)) {
    if (receiver.object === "lines") {
      return "line";
    }
    if (receiver.object === "events") {
      return "event";
    }
    if (receiver.object === "notes") {
      return "note";
    }
    if (
      receiver.kind === "identifier" ||
      receiver.kind === "variable" ||
      receiver.kind === "binding"
    ) {
      const binding = String(receiver.name ?? "");
      if (binding === "line") {
        return "line";
      }
      if (binding === "event") {
        return "event";
      }
      if (binding === "note") {
        return "note";
      }
    }
  }
  const receiverType = inferStepValueType(receiver);
  if (isArrayStepValueType(receiverType) && stepArrayElement(receiverType) === "events") {
    return "event";
  }
  return "note";
}

export type EditableAssignmentField = {
  readonly name: string;
  readonly extension?: ExpressionRegistrationRef;
};

/** One safe receiver choice exposed by the compact assignment target editor. */
export type AssignmentTargetSource = {
  readonly key: string;
  readonly object: FieldObject;
  readonly receiver: StepAssignmentValue;
};

export function fieldObjectFromValue(value: unknown): FieldObject | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value.kind === "metadata") {
    return "metadata";
  }
  const object = value.object;
  if (object === "lines" || object === "notes" || object === "events") {
    return object;
  }
  const inferred = inferStepValueType(value);
  return isArrayStepValueType(inferred) ? (stepArrayElement(inferred) ?? null) : null;
}

/** Resolve the chart object family used by the current assignment receiver. */
export function assignmentFieldObject(step: AssignStep): FieldObject {
  const target = assignmentTarget(step);
  const receiver = target?.receiver;
  const variable = assignmentVariable(step);
  return (
    fieldObjectFromValue(receiver) ??
    (variable === "line" ? "lines" : variable === "event" ? "events" : "notes")
  );
}

/** Choose the receiver that should be preserved when a first-level field is selected. */
export function assignmentReceiver(step: AssignStep, object: FieldObject): StepAssignmentValue {
  const target = assignmentTarget(step);
  if (target) {
    return target.receiver;
  }
  if (object === "metadata") {
    return { kind: "metadata" };
  }
  return {
    kind: "member",
    receiver: { kind: "selection" },
    name: object,
  };
}

/** Return every scope-available writable receiver choice for the compact target selector. */
export function assignmentTargetSources(
  step: AssignStep,
  bindings: readonly BindingInfo[],
): readonly AssignmentTargetSource[] {
  const receiver = assignmentTarget(step).receiver;
  const object = assignmentFieldObject(step);
  if (object === "metadata" && isRecord(receiver) && receiver.kind === "metadata") {
    return [{ key: "metadata", object: "metadata", receiver }];
  }
  const byKey = new Map<string, AssignmentTargetSource>();
  const addSource = (source: AssignmentTargetSource): void => {
    if (!byKey.has(source.key)) {
      byKey.set(source.key, source);
    }
  };
  for (const binding of bindings) {
    addSource({
      key: `binding:${binding.name}:${binding.object}`,
      object: binding.object,
      receiver: { kind: "identifier" as const, name: binding.name },
    });
  }
  if (
    isRecord(receiver) &&
    (receiver.kind === "identifier" || receiver.kind === "variable" || receiver.kind === "binding")
  ) {
    const name = String(receiver.name ?? "");
    const receiverObject =
      bindings.find((binding) => binding.name === name)?.object ??
      (receiver.object === "lines" || receiver.object === "notes" || receiver.object === "events"
        ? receiver.object
        : object === "metadata"
          ? "notes"
          : object);
    const key = `binding:${name}:${receiverObject}`;
    if (!byKey.has(key)) {
      const preserved =
        receiver.kind === "variable"
          ? { kind: "variable" as const, name }
          : receiver.kind === "binding"
            ? { kind: "binding" as const, name, object: receiverObject }
            : { kind: "identifier" as const, name };
      byKey.set(key, { key, object: receiverObject, receiver: preserved });
    }
  }
  const collectionFamilies = ["lines", "notes", "events"] as const;
  for (const candidate of collectionFamilies) {
    addSource({
      key: `selection:${candidate}`,
      object: candidate,
      receiver: {
        kind: "member",
        receiver: { kind: "selection" },
        name: candidate,
      },
    });
  }
  for (const candidate of collectionFamilies) {
    addSource({
      key: `chart:${candidate}`,
      object: candidate,
      receiver: {
        kind: "member",
        receiver: { kind: "chart" },
        name: candidate,
      },
    });
  }
  const isKnownCollection =
    isRecord(receiver) &&
    receiver.kind === "member" &&
    isRecord(receiver.receiver) &&
    (receiver.receiver.kind === "selection" || receiver.receiver.kind === "chart") &&
    (receiver.name === "lines" || receiver.name === "notes" || receiver.name === "events");
  const isKnownBinding =
    isRecord(receiver) &&
    (receiver.kind === "identifier" || receiver.kind === "variable" || receiver.kind === "binding");
  if (!isKnownCollection && !isKnownBinding) {
    return [{ key: object, object, receiver }, ...byKey.values()];
  }
  return [...byKey.values()];
}

/** Return built-in and registered writable fields for one assignment object family. */
export function editableAssignmentFields(
  step: AssignStep,
  object: FieldObject = assignmentFieldObject(step),
): readonly EditableAssignmentField[] {
  const registered = expressionRegistry.snapshot().fields;
  const builtInFields =
    object === "metadata"
      ? metadataFields
      : object === "notes"
        ? noteFields
        : object === "events"
          ? eventFields
          : lineFields;
  return [
    ...builtInFields.map((name) => ({ name })),
    ...registered
      .filter(
        (field) =>
          object !== "metadata" &&
          field.object === object &&
          (field.writable !== false || field.write !== undefined) &&
          !builtInFields.includes(field.name as never),
      )
      .map((field) => ({ name: field.name, extension: field.ref })),
  ];
}

export function AssignmentFieldPicker({
  step,
  onChoose,
}: {
  step: AssignStep;
  onChoose(field: EditableAssignmentField): void;
}) {
  const { t, tRaw } = useTranslation();
  const object = assignmentFieldObject(step);
  useSyncExternalStore(
    expressionRegistry.subscribe,
    expressionRegistry.snapshot,
    expressionRegistry.snapshot,
  );
  const fields = editableAssignmentFields(step, object);
  const entityKey =
    object === "metadata"
      ? "workspace.scripts.studio.expression.metadata"
      : object === "lines"
        ? "workspace.scripts.studio.entity.lines"
        : object === "events"
          ? "workspace.scripts.studio.entity.events"
          : "workspace.scripts.studio.entity.notes";
  return (
    <div className="redux-script-assignment-field-picker">
      <div className="redux-script-assignment-field-picker-heading">
        <strong>{t("workspace.scripts.studio.assign.chooseField" as never)}</strong>
        <span>{tRaw(entityKey)}</span>
      </div>
      <div
        className="redux-script-assignment-field-picker-options"
        role="list"
        aria-label={t("workspace.scripts.studio.assign.editableFields" as never)}
      >
        {fields.map((field) => (
          <Button
            key={`${field.extension?.owner ?? "builtin"}:${field.extension?.id ?? field.name}`}
            variant="plain"
            className="redux-script-assignment-field-option"
            onClick={() => onChoose(field)}
          >
            <code translate="no">{field.name}</code>
          </Button>
        ))}
      </div>
    </div>
  );
}

export function stepCollection(
  step: ExtensionScriptStep,
  branch: StepPathPart["branch"],
): readonly ExtensionScriptStep[] | undefined {
  if (step.op === "if" && (branch === "then" || branch === "else")) {
    return branch === "then" ? step.then : (step.else ?? []);
  }
  if (
    (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") &&
    branch === "steps"
  ) {
    return step.steps;
  }
  return undefined;
}

export function stepAtPath(
  steps: readonly ExtensionScriptStep[],
  path: StepPath,
): ExtensionScriptStep | undefined {
  const [head, ...tail] = path;
  if (!head || head.branch !== "root") {
    return undefined;
  }
  const step = steps[head.index];
  if (!step || tail.length === 0) {
    return step;
  }
  const children = stepCollection(step, tail[0].branch);
  return children
    ? stepAtPath(
        children,
        tail.map((part, index) => (index === 0 ? { ...part, branch: "root" } : part)),
      )
    : undefined;
}

export function replaceStepAtPath(
  steps: readonly ExtensionScriptStep[],
  path: StepPath,
  replacement: ExtensionScriptStep,
): readonly ExtensionScriptStep[] {
  const [head, ...tail] = path;
  if (!head || head.branch !== "root") {
    return steps;
  }
  const next = [...steps];
  if (tail.length === 0) {
    next[head.index] = replacement;
    return next;
  }
  const current = next[head.index];
  const branch = tail[0].branch;
  const children = stepCollection(current, branch);
  if (!children) {
    return steps;
  }
  const childPath = tail.map((part, index) =>
    index === 0 ? { ...part, branch: "root" as const } : part,
  );
  const replaced = replaceStepAtPath(children, childPath, replacement);
  if (current.op === "if" && (branch === "then" || branch === "else")) {
    next[head.index] =
      branch === "then" ? { ...current, then: replaced } : { ...current, else: replaced };
  } else if (
    current.op === "repeat" ||
    current.op === "forEach" ||
    current.op === "for" ||
    current.op === "while"
  ) {
    next[head.index] = { ...current, steps: replaced };
  }
  return next;
}

export function removeStepAtPath(
  steps: readonly ExtensionScriptStep[],
  path: StepPath,
): readonly ExtensionScriptStep[] {
  const [head, ...tail] = path;
  if (!head || head.branch !== "root") {
    return steps;
  }
  if (tail.length === 0) {
    return steps.filter((unused, index) => index !== head.index);
  }
  const current = steps[head.index];
  const branch = tail[0].branch;
  const children = stepCollection(current, branch);
  if (!children) {
    return steps;
  }
  const childPath = tail.map((part, index) =>
    index === 0 ? { ...part, branch: "root" as const } : part,
  );
  const next = [...steps];
  const removed = removeStepAtPath(children, childPath);
  if (current.op === "if" && (branch === "then" || branch === "else")) {
    next[head.index] =
      branch === "then" ? { ...current, then: removed } : { ...current, else: removed };
  } else if (
    current.op === "repeat" ||
    current.op === "forEach" ||
    current.op === "for" ||
    current.op === "while"
  ) {
    next[head.index] = { ...current, steps: removed };
  }
  return next;
}

export function pathKey(path: StepPath | null): string {
  return path?.map((part) => `${part.branch}:${part.index}`).join("/") ?? "";
}

export function listKey(pathPrefix: StepPath, branch: StepPathPart["branch"]): string {
  return `${pathKey(pathPrefix)}|${branch}`;
}

export function listKeyForStep(path: StepPath): string {
  const last = path[path.length - 1];
  return last ? listKey(path.slice(0, -1), last.branch) : listKey([], "root");
}

export function pathFromKey(value: string): StepPath {
  if (!value) {
    return [];
  }
  return value.split("/").flatMap((part) => {
    const separator = part.lastIndexOf(":");
    const branch = part.slice(0, separator) as StepPathPart["branch"];
    const index = Number(part.slice(separator + 1));
    return separator > 0 && Number.isInteger(index)
      ? [{ branch, index } satisfies StepPathPart]
      : [];
  });
}

export function replaceChildren(
  step: ExtensionScriptStep,
  branch: StepPathPart["branch"],
  children: readonly ExtensionScriptStep[],
): ExtensionScriptStep {
  if (step.op === "if" && (branch === "then" || branch === "else")) {
    return branch === "then" ? { ...step, then: children } : { ...step, else: children };
  }
  if (
    (step.op === "repeat" || step.op === "forEach" || step.op === "for" || step.op === "while") &&
    branch === "steps"
  ) {
    return { ...step, steps: children };
  }
  return step;
}

export function updateListAtPath(
  steps: readonly ExtensionScriptStep[],
  pathPrefix: StepPath,
  branch: StepPathPart["branch"],
  update: (list: readonly ExtensionScriptStep[]) => readonly ExtensionScriptStep[],
): readonly ExtensionScriptStep[] {
  if (pathPrefix.length === 0) {
    return branch === "root" ? update(steps) : steps;
  }
  const [head, ...tail] = pathPrefix;
  if (!head || head.index < 0 || head.index >= steps.length) {
    return steps;
  }
  const current = steps[head.index];
  if (tail.length === 0) {
    const children = stepCollection(current, branch);
    if (!children) {
      return steps;
    }
    const next = [...steps];
    next[head.index] = replaceChildren(current, branch, update(children));
    return next;
  }
  const childBranch = tail[0]?.branch;
  if (!childBranch) {
    return steps;
  }
  const children = stepCollection(current, childBranch);
  if (!children) {
    return steps;
  }
  const next = [...steps];
  next[head.index] = replaceChildren(
    current,
    childBranch,
    updateListAtPath(children, tail, branch, update),
  );
  return next;
}

export function listAtPath(
  steps: readonly ExtensionScriptStep[],
  pathPrefix: StepPath,
  branch: StepPathPart["branch"],
): readonly ExtensionScriptStep[] {
  if (pathPrefix.length === 0) {
    return branch === "root" ? steps : [];
  }
  const [head, ...tail] = pathPrefix;
  const current = steps[head?.index ?? -1];
  if (!current) {
    return [];
  }
  if (tail.length === 0) {
    return stepCollection(current, branch) ?? [];
  }
  const childBranch = tail[0]?.branch;
  return childBranch ? listAtPath(stepCollection(current, childBranch) ?? [], tail, branch) : [];
}

/** Return true when `candidate` is `prefix` or a strict descendant path inside `prefix`. */
function isSameOrDescendantPath(candidate: StepPath, prefix: StepPath): boolean {
  if (candidate.length < prefix.length) {
    return false;
  }
  return prefix.every(
    (part, index) =>
      candidate[index]?.branch === part.branch && candidate[index]?.index === part.index,
  );
}

/** Return true when `targetStepId` is `step` itself or any nested descendant inside `step`. */
function containsStepId(
  step: ExtensionScriptStep,
  targetStepId: string,
  idForStep: (candidate: ExtensionScriptStep) => string,
): boolean {
  if (idForStep(step) === targetStepId) {
    return true;
  }
  for (const childBranch of ["then", "else", "steps"] as const) {
    const children = stepCollection(step, childBranch);
    if (children?.some((child) => containsStepId(child, targetStepId, idForStep))) {
      return true;
    }
  }
  return false;
}

/**
 * Move one or more steps (including cross-list multi-selections) against the
 * original pre-drag step tree using stable step-ID anchors, avoiding index
 * drift from live drag previews.
 */
export function moveStepsByIds(
  baseSteps: readonly ExtensionScriptStep[],
  draggedIds: ReadonlySet<string>,
  anchor: DropAnchor,
  idForStep: (step: ExtensionScriptStep) => string,
): readonly ExtensionScriptStep[] {
  if (draggedIds.size === 0) {
    return baseSteps;
  }
  const extracted: ExtensionScriptStep[] = [];
  const clonedIds = new WeakMap<ExtensionScriptStep, string>();
  const resolvedId = (step: ExtensionScriptStep): string => clonedIds.get(step) ?? idForStep(step);
  const stripDragged = (list: readonly ExtensionScriptStep[]): readonly ExtensionScriptStep[] => {
    let changed = false;
    const kept: ExtensionScriptStep[] = [];
    for (const step of list) {
      const id = resolvedId(step);
      if (draggedIds.has(id)) {
        extracted.push(step);
        changed = true;
        continue;
      }
      let nextStep = step;
      if (step.op === "if") {
        const nextThen = stripDragged(step.then);
        const nextElse = step.else ? stripDragged(step.else) : undefined;
        if (nextThen !== step.then || nextElse !== step.else) {
          nextStep = {
            ...step,
            then: nextThen,
            ...(nextElse !== undefined ? { else: nextElse } : {}),
          };
          clonedIds.set(nextStep, id);
          changed = true;
        }
      } else if (
        step.op === "repeat" ||
        step.op === "forEach" ||
        step.op === "for" ||
        step.op === "while"
      ) {
        const nextBody = stripDragged(step.steps);
        if (nextBody !== step.steps) {
          nextStep = { ...step, steps: nextBody };
          clonedIds.set(nextStep, id);
          changed = true;
        }
      }
      kept.push(nextStep);
    }
    return changed ? kept : list;
  };

  const remaining = stripDragged(baseSteps);
  if (extracted.length === 0) {
    return baseSteps;
  }
  if (
    anchor.listOwnerId !== null &&
    extracted.some((step) => containsStepId(step, anchor.listOwnerId as string, resolvedId))
  ) {
    return baseSteps;
  }

  const targetOwnerPath =
    anchor.listOwnerId === null ? [] : findPathByStepId(remaining, anchor.listOwnerId, resolvedId);
  if (anchor.listOwnerId !== null && targetOwnerPath === null) {
    return baseSteps;
  }
  const resolvedPrefix = targetOwnerPath ?? [];
  const targetBranch = anchor.listOwnerId === null ? "root" : anchor.branch;

  return updateListAtPath(remaining, resolvedPrefix, targetBranch, (list) => {
    let insertAt = list.length;
    if (anchor.anchorStepId !== null) {
      const anchorIndex = list.findIndex(
        (candidate) => resolvedId(candidate) === anchor.anchorStepId,
      );
      if (anchorIndex >= 0) {
        insertAt = anchor.position === "after" ? anchorIndex + 1 : anchorIndex;
      } else if (anchor.position === "start") {
        insertAt = 0;
      } else if (anchor.fallbackIndex !== undefined) {
        insertAt = anchor.fallbackIndex;
      }
    } else if (anchor.position === "start") {
      insertAt = 0;
    } else if (anchor.position === "end") {
      insertAt = list.length;
    } else if (anchor.fallbackIndex !== undefined) {
      insertAt = anchor.fallbackIndex;
    }
    const clamped = Math.max(0, Math.min(insertAt, list.length));
    const result = [...list];
    result.splice(clamped, 0, ...extracted);
    return result;
  });
}

export function moveStepsBetweenLists(
  steps: readonly ExtensionScriptStep[],
  sourcePath: StepPath,
  targetPathPrefix: StepPath,
  targetBranch: StepPathPart["branch"],
  targetIndex: number,
  selectedPaths: readonly StepPath[] = [sourcePath],
): readonly ExtensionScriptStep[] {
  const uniquePaths = selectedPaths.filter((path) => path.length > 0 && stepAtPath(steps, path));
  if (uniquePaths.length === 0) {
    return steps;
  }
  // Drop selected descendants whose ancestor is already selected so nothing is duplicated.
  const topSelected = uniquePaths.filter(
    (candidate) =>
      !uniquePaths.some((other) => other !== candidate && isSameOrDescendantPath(candidate, other)),
  );
  // Refuse drops into any selected step or its descendants.
  if (topSelected.some((selected) => isSameOrDescendantPath(targetPathPrefix, selected))) {
    return steps;
  }
  const targetOwnerStep =
    targetPathPrefix.length > 0 ? stepAtPath(steps, targetPathPrefix) : undefined;
  if (
    targetPathPrefix.length > 0 &&
    (!targetOwnerStep || !stepCollection(targetOwnerStep, targetBranch))
  ) {
    return steps;
  }
  const targetListBefore = listAtPath(steps, targetPathPrefix, targetBranch);
  const idMap = new WeakMap<ExtensionScriptStep, string>();
  let counter = 0;
  const idFor = (step: ExtensionScriptStep): string => {
    const existing = idMap.get(step);
    if (existing) {
      return existing;
    }
    counter += 1;
    const created = `move-${counter}`;
    idMap.set(step, created);
    return created;
  };
  const draggedIds = new Set(
    topSelected
      .map((path) => stepAtPath(steps, path))
      .filter((step): step is ExtensionScriptStep => Boolean(step))
      .map(idFor),
  );
  // Find the nearest non-dragged anchor in the destination list so index shifts stay exact.
  let anchorStepId: string | null = null;
  let position: DropAnchor["position"] = "end";
  for (let index = Math.max(0, targetIndex); index < targetListBefore.length; index += 1) {
    const candidate = targetListBefore[index];
    if (candidate && !draggedIds.has(idFor(candidate))) {
      anchorStepId = idFor(candidate);
      position = "before";
      break;
    }
  }
  if (anchorStepId === null && targetIndex === 0) {
    position = "start";
  }
  const anchor: DropAnchor = {
    listOwnerId: targetOwnerStep ? idFor(targetOwnerStep) : null,
    branch: targetBranch,
    anchorStepId,
    position,
    fallbackIndex: targetIndex,
  };
  return moveStepsByIds(steps, draggedIds, anchor, idFor);
}

export function findPathByStepId(
  steps: readonly ExtensionScriptStep[],
  stepId: string,
  idForStep: (step: ExtensionScriptStep) => string,
  pathPrefix: StepPath = [],
  branch: StepPathPart["branch"] = "root",
): StepPath | null {
  for (const [index, step] of steps.entries()) {
    const path = [...pathPrefix, { branch, index }] as const;
    if (idForStep(step) === stepId) {
      return path;
    }
    for (const childBranch of ["then", "else", "steps"] as const) {
      const children = stepCollection(step, childBranch);
      if (children) {
        const found = findPathByStepId(children, stepId, idForStep, path, childBranch);
        if (found) {
          return found;
        }
      }
    }
  }
  return null;
}

/** Resolve the lexical scope at a node-palette insertion point. */
export function scopeAtInsertionTarget(
  steps: readonly ExtensionScriptStep[],
  target: InsertionTarget,
  scopeInfo: ReadonlyMap<ExtensionScriptStep, StepScopeInfo>,
  idForStep: (step: ExtensionScriptStep) => string,
  compilerResult?: EditorCompileResult,
): Pick<StepScopeInfo, "variables" | "variableTypes" | "bindings"> {
  const ownerPath = target.listOwner ? findPathByStepId(steps, target.listOwner, idForStep) : null;
  const owner = ownerPath ? stepAtPath(steps, ownerPath) : undefined;
  const ownerScope = owner ? scopeInfo.get(owner) : undefined;
  const compilerRecord = owner ? compilerResult?.statements.get(owner) : undefined;
  const variables = new Set(ownerScope?.variables ?? []);
  const variableTypes = new Map(ownerScope?.variableTypes ?? new Map());
  const bindings = new Map<string, BindingInfo>(
    (ownerScope?.bindings ?? []).map((binding) => [binding.name, binding]),
  );
  if (compilerRecord) {
    for (const binding of compilerRecord.bindings) {
      if (
        binding.type.kind === "object" &&
        (binding.type.name === "lines" ||
          binding.type.name === "notes" ||
          binding.type.name === "events")
      ) {
        bindings.set(binding.name, { name: binding.name, object: binding.type.name });
      } else if (binding.bindTo === "variable") {
        variables.add(binding.name);
        variableTypes.set(binding.name, { kind: "unknown" });
      }
    }
  }
  const list = owner ? stepCollection(owner, target.branch) : target.branch === "root" ? steps : [];
  if (owner && target.branch === "steps") {
    if (owner.op === "forEach") {
      const sourceType = inferStepValueType(
        owner.source,
        ownerScope?.variableTypes ?? new Map(),
        new Map([...bindings].map(([name, binding]) => [name, binding.object] as const)),
      );
      const object = isArrayStepValueType(sourceType) ? stepArrayElement(sourceType) : undefined;
      // A loop declaration owns its binding even while its source is an
      // incomplete draft. Source validity must not erase the body's lexical scope.
      if (isArrayStepValueType(sourceType) && sourceType.numeric) {
        bindings.delete(owner.binding);
        variables.add(owner.binding);
        variableTypes.set(owner.binding, { kind: "primitive", name: "number" });
      } else {
        variables.delete(owner.binding);
        variableTypes.delete(owner.binding);
        bindings.set(owner.binding, {
          name: owner.binding,
          object: object ?? (owner.binding === "event" ? "events" : "notes"),
        });
      }
    } else if (owner.op === "for") {
      bindings.delete(owner.variable);
      variables.add(owner.variable);
      variableTypes.set(owner.variable, { kind: "primitive", name: "number" });
    }
  }
  for (const step of (list ?? []).slice(0, Math.max(0, target.index))) {
    if (step.op === "define") {
      bindings.delete(step.name);
      variables.add(step.name);
      variableTypes.set(
        step.name,
        inferStepValueType(
          step.value,
          variableTypes,
          new Map([...bindings].map(([name, binding]) => [name, binding.object] as const)),
        ),
      );
    } else if (step.op === "set") {
      bindings.delete(step.name);
      variables.add(step.name);
      variableTypes.set(
        step.name,
        inferStepValueType(
          step.value,
          variableTypes,
          new Map([...bindings].map(([name, binding]) => [name, binding.object] as const)),
        ),
      );
    } else if (step.op === "create") {
      bindings.delete(step.binding);
      variables.add(step.binding);
      variableTypes.set(step.binding, { kind: "object", name: step.object });
    }
  }
  return {
    variables: [...variables],
    variableTypes,
    bindings: [...bindings.values()],
  };
}

export function updateRecord(
  value: StepAssignmentValue,
  patch: Record<string, unknown>,
): StepAssignmentValue {
  return { ...(isRecord(value) ? value : {}), ...patch } as StepAssignmentValue;
}

export const binaryOperators: readonly { value: StepBinaryOperator; symbol: string }[] = [
  { value: "add", symbol: "+" },
  { value: "subtract", symbol: "−" },
  { value: "multiply", symbol: "×" },
  { value: "divide", symbol: "÷" },
  { value: "modulo", symbol: "%" },
  { value: "equal", symbol: "===" },
  { value: "notEqual", symbol: "!==" },
  { value: "less", symbol: "<" },
  { value: "lessOrEqual", symbol: "≤" },
  { value: "greater", symbol: ">" },
  { value: "greaterOrEqual", symbol: "≥" },
  { value: "and", symbol: "&&" },
  { value: "or", symbol: "||" },
];

export const unaryOperators: readonly { value: StepUnaryOperator; label: string }[] = [
  { value: "negate", label: "−" },
  { value: "not", label: "!" },
];
