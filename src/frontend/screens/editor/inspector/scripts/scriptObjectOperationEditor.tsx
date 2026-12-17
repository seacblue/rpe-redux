/* eslint-disable max-lines -- schema field defaults, semantic target selectors, and Plan-A fx controls share one CRUD editor module. */
/**
 * Editors for create, update, and delete operations on chart objects.
 *
 * This module owns object schemas, semantic entity target selection,
 * schema-backed native controls, and progressive Plan-A `fx` expression toggles
 * for create/update fields. Surrounding step orchestration remains in
 * `scriptNodeEditors.tsx`.
 */

import { useState } from "react";
import type { SemanticTargetRef } from "../../../../../core/extensions/compiler/ast.ts";
import {
  entityNameForObject,
  type EntityTargetCandidate,
} from "../../../../../core/extensions/compiler/entityTargets.ts";
import {
  createField,
  createSchema,
  updateSchema,
  type SchemaField,
} from "../../../../../core/extensions/compiler/schema.ts";
import type {
  ExtensionScriptStep,
  StepAssignmentValue,
  StepValueType,
} from "../../../../../core/extensions/steps.ts";
import { EVENT_TRACKS } from "../../../../../core/global/chart/chart.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { isBeat, type Beat } from "../../../../../core/global/chart/timing/beat.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { ColorField } from "../../../../../design/components/input/ColorField.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { BeatField } from "../beat/BeatField.tsx";
import { ExpressionEditor as ExpressionComposer } from "./ExpressionEditor.tsx";
import { NumberListEditor } from "./NumberListEditor.tsx";
import { isRecord } from "./scriptEditorOperations.tsx";
import type {
  BindingInfo,
  EntityTargetCandidatesByEntity,
  ExpressionPath,
  Variable,
} from "./scriptEditorTypes.ts";
import type { FormattedScriptDiagnostic } from "../../../../../core/extensions/compiler/diagnosticMessages.ts";
import type { ExpressionExpectedType } from "./scriptFormula.ts";
import { fieldPathPart } from "./scriptExpressionEditorModel.ts";
import { NoteTypeSelect } from "./scriptNodeEditorFields.tsx";

/** Return whether a step adds, patches, or removes one chart object. */
export function isObjectOperation(
  step: ExtensionScriptStep,
): step is Extract<ExtensionScriptStep, { op: "create" | "update" | "delete" }> {
  return step.op === "create" || step.op === "update" || step.op === "delete";
}

const INTERNAL_EVENT_FIELDS = new Set(["startFromTrack", "endValueIsOffset"]);
const OBJECT_TYPES = ["lines", "notes", "events"] as const;
type ObjectType = (typeof OBJECT_TYPES)[number];

const FIELD_LABEL_KEYS: Readonly<Record<string, string>> = {
  lineId: "workspace.scripts.studio.editor.lineId",
  type: "workspace.scripts.studio.editor.noteType",
  eventType: "workspace.scripts.studio.editor.eventType",
  layer: "workspace.scripts.studio.editor.layer",
  startTime: "workspace.scripts.studio.editor.startTime",
  endTime: "workspace.scripts.studio.editor.endTime",
  start: "workspace.scripts.studio.editor.start",
  end: "workspace.scripts.studio.editor.end",
  positionX: "workspace.scripts.studio.editor.positionX",
  above: "workspace.scripts.studio.editor.above",
  isFake: "workspace.scripts.studio.editor.isFake",
  speed: "workspace.scripts.studio.editor.speed",
  size: "workspace.scripts.studio.editor.size",
  yOffset: "workspace.scripts.studio.editor.yOffset",
  visibleTime: "workspace.scripts.studio.editor.visibleTime",
  alpha: "workspace.scripts.studio.editor.alpha",
  color: "workspace.scripts.studio.editor.color",
  easingType: "workspace.scripts.studio.editor.easingType",
  easingLeft: "workspace.scripts.studio.editor.easingLeft",
  easingRight: "workspace.scripts.studio.editor.easingRight",
  bezier: "workspace.scripts.studio.editor.bezier",
  bezierPoints: "workspace.scripts.studio.editor.bezierPoints",
  linkgroup: "workspace.scripts.studio.editor.linkgroup",
  startValue: "workspace.scripts.studio.editor.startValue",
  endValue: "workspace.scripts.studio.editor.endValue",
  startFromTrack: "workspace.scripts.studio.editor.startFromTrack",
  endValueIsOffset: "workspace.scripts.studio.editor.endValueIsOffset",
  Name: "workspace.scripts.studio.editor.lineField.Name",
  Group: "workspace.scripts.studio.editor.lineField.Group",
  Texture: "workspace.scripts.studio.editor.lineField.Texture",
  bpmfactor: "workspace.scripts.studio.editor.lineField.bpmfactor",
  parentId: "workspace.scripts.studio.editor.lineField.parentId",
  father: "workspace.scripts.studio.editor.lineField.father",
  rotateWithFather: "workspace.scripts.studio.editor.lineField.rotateWithFather",
  isCover: "workspace.scripts.studio.editor.lineField.isCover",
  zOrder: "workspace.scripts.studio.editor.lineField.zOrder",
  anchor: "workspace.scripts.studio.editor.lineField.anchor",
  isGif: "workspace.scripts.studio.editor.lineField.isGif",
  attachUI: "workspace.scripts.studio.editor.lineField.attachUI",
};

/** Return the binding name used when a collection is expanded into objects. */
function objectBinding(object: ObjectType): Variable {
  return object === "lines" ? "line" : object === "events" ? "event" : "note";
}

/** Return the stable option key for one semantic target reference. */
export function semanticTargetKey(ref: SemanticTargetRef): string {
  switch (ref.mode) {
    case "binding":
      return `binding:${ref.name}`;
    case "param":
      return `param:${ref.name}`;
    case "selection":
      return `selection:${ref.entity}:${ref.index ?? 0}`;
    case "lineByIndex":
      return `lineByIndex:${ref.index}`;
    case "lineByName":
      return `lineByName:${ref.name}`;
  }
}

/** Convert one semantic target candidate into its persisted step expression. */
export function expressionForTargetCandidate(
  candidate: EntityTargetCandidate,
): StepAssignmentValue {
  if (candidate.ref.mode === "binding") {
    return { kind: "identifier", name: candidate.ref.name };
  }
  return {
    kind: "target",
    entity: candidate.entity,
    target: candidate.ref,
  };
}

/** Resolve an authored target expression back into its matching candidate option key. */
function matchTargetCandidateKey(
  value: StepAssignmentValue | undefined,
  candidates: readonly EntityTargetCandidate[],
): string {
  if (!isRecord(value)) {
    return "";
  }
  let candidateKey = "";
  if (typeof value.parameter === "string") {
    candidateKey = `param:${value.parameter}`;
  } else if (typeof value.expression === "string") {
    candidateKey = `param:${value.expression}`;
  } else if (typeof value.kind === "string") {
    const kind = value.kind;
    if (kind === "identifier" || kind === "variable" || kind === "binding") {
      candidateKey = `binding:${String(value.name ?? "")}`;
    } else if (
      kind === "member" &&
      value.name === "id" &&
      isRecord(value.receiver) &&
      (value.receiver.kind === "identifier" ||
        value.receiver.kind === "variable" ||
        value.receiver.kind === "binding")
    ) {
      candidateKey = `binding:${String(value.receiver.name ?? "")}`;
    } else if (kind === "target" && isRecord(value.target)) {
      candidateKey = semanticTargetKey(value.target as unknown as SemanticTargetRef);
    }
  }
  return candidateKey && candidates.some((entry) => semanticTargetKey(entry.ref) === candidateKey)
    ? candidateKey
    : "";
}

/** Return a type-safe initial value for any schema field on `object`. */
export function defaultObjectFieldValue(
  object: ObjectType,
  field: string,
  lineCandidates: readonly EntityTargetCandidate[] = [],
  eventTrack?: string,
): StepAssignmentValue {
  if (field === "lineId" || field === "parentId") {
    const first = lineCandidates[0];
    if (first) {
      return expressionForTargetCandidate(first);
    }
    return {
      kind: "target",
      entity: "line",
      target: { mode: "selection", entity: "line", index: 0 },
    };
  }
  if (field === "eventType") {
    return "moveXEvents";
  }
  if (field === "type") {
    return 1;
  }
  if (
    field === "above" ||
    field === "isCover" ||
    field === "easingType" ||
    field === "easingRight"
  ) {
    return 1;
  }
  if (field === "isFake" || field === "bezier") {
    return 0;
  }
  if (field === "alpha") {
    return 255;
  }
  if (field === "speed" || field === "size" || field === "bpmfactor") {
    return 1;
  }
  if (field === "visibleTime") {
    return 999999;
  }
  if (field === "color") {
    return "#FFFFFF";
  }
  if (field === "anchor") {
    return { kind: "numberList", items: [0.5, 0.5] };
  }
  if (field === "bezierPoints") {
    return { kind: "numberList", items: [0, 0, 1, 1] };
  }
  if (
    object === "events" &&
    (field === "start" || field === "end" || field === "startValue" || field === "endValue")
  ) {
    if (eventTrack === "colorEvents") {
      return "#FFFFFF";
    }
    if (eventTrack === "textEvents") {
      return "";
    }
    return 0;
  }
  const schemaField: SchemaField | undefined = createField(object, field);
  if (schemaField) {
    if (schemaField.type.kind === "primitive") {
      switch (schemaField.type.name) {
        case "string":
          return "";
        case "boolean":
          return false;
        case "beat":
          return [0, 0, 1];
        case "color":
          return "#FFFFFF";
        default:
          return 0;
      }
    }
    if (schemaField.type.kind === "array") {
      return { kind: "numberList", items: [0, 0] };
    }
    if (schemaField.type.kind === "entityId") {
      return {
        kind: "target",
        entity: schemaField.type.entity,
        target: { mode: "selection", entity: schemaField.type.entity, index: 0 },
      };
    }
  }
  return 0;
}

/** Extract numeric items from either a `numberList` node or a plain number array. */
function numberListItems(value: StepAssignmentValue): readonly number[] | null {
  if (
    isRecord(value) &&
    value.kind === "numberList" &&
    Array.isArray(value.items) &&
    value.items.every((item) => typeof item === "number")
  ) {
    return value.items as readonly number[];
  }
  if (Array.isArray(value) && value.every((item) => typeof item === "number")) {
    return value as readonly number[];
  }
  return null;
}

/** Return whether `value` must be edited as an AST expression rather than a static schema control. */
function isDynamicFieldValue(
  object: ObjectType,
  field: string,
  value: StepAssignmentValue,
  lineCandidates: readonly EntityTargetCandidate[],
  eventTrack?: string,
): boolean {
  if (field === "lineId" || field === "parentId") {
    return matchTargetCandidateKey(value, lineCandidates) === "";
  }
  if (field === "anchor" || field === "bezierPoints") {
    return numberListItems(value) === null;
  }
  if (field === "startTime" || field === "endTime") {
    return !isBeat(value);
  }
  if (
    field === "color" ||
    (object === "events" &&
      eventTrack === "colorEvents" &&
      (field === "start" || field === "end" || field === "startValue" || field === "endValue"))
  ) {
    return typeof value !== "string";
  }
  if (field === "isFake" || field === "isCover" || field === "bezier") {
    return typeof value !== "number" && typeof value !== "boolean";
  }
  if (field === "rotateWithFather" || field === "isGif") {
    return typeof value !== "boolean";
  }
  if (field === "above") {
    return value !== 0 && value !== 1 && value !== 2;
  }
  if (field === "type") {
    return typeof value !== "number";
  }
  if (field === "eventType") {
    return typeof value !== "string";
  }
  return isRecord(value) || Array.isArray(value);
}

/** Format a charter-friendly label for one semantic entity target candidate. */
function TargetOptionLabel(
  candidate: EntityTargetCandidate,
  t: ReturnType<typeof useTranslation>["t"],
  tRaw: ReturnType<typeof useTranslation>["tRaw"],
): string {
  switch (candidate.ref.mode) {
    case "binding":
      return candidate.ref.name;
    case "param":
      return t("workspace.scripts.studio.editor.target.param", { name: candidate.ref.name });
    case "selection": {
      const family =
        candidate.ref.entity === "line"
          ? "lines"
          : candidate.ref.entity === "note"
            ? "notes"
            : "events";
      return t("workspace.scripts.studio.editor.target.selection", {
        entity: tRaw(`workspace.scripts.studio.entity.${family}`),
      });
    }
    case "lineByIndex":
      return candidate.label
        ? t("workspace.scripts.studio.editor.target.lineIndexNamed", {
            index: candidate.ref.index,
            name: candidate.label,
          })
        : t("workspace.scripts.studio.editor.target.lineIndex", { index: candidate.ref.index });
    case "lineByName":
      return t("workspace.scripts.studio.editor.target.lineName", { name: candidate.ref.name });
  }
}

/** Numeric input with local string draft so editing does not write NaN into step fields. */
function NumericSchemaInput({
  value,
  readOnly,
  ariaLabel,
  onChange,
}: {
  value: number;
  readOnly: boolean;
  ariaLabel: string;
  onChange(next: number): void;
}) {
  const [draft, setDraft] = useState<{ readonly base: number; readonly text: string } | null>(null);
  const shown = draft && draft.base === value ? draft.text : String(value);
  const trimmed = shown.trim();
  const parsed = Number(trimmed);
  const invalid = trimmed === "" || !Number.isFinite(parsed);
  return (
    <Input
      type="text"
      inputMode="decimal"
      value={shown}
      disabled={readOnly}
      aria-label={ariaLabel}
      aria-invalid={invalid}
      onChange={(event) => {
        const nextText = event.currentTarget.value;
        const nextNum = Number(nextText.trim());
        if (nextText.trim() !== "" && Number.isFinite(nextNum)) {
          setDraft({ base: nextNum, text: nextText });
          onChange(nextNum);
        } else {
          setDraft({ base: value, text: nextText });
        }
      }}
      onBlur={() => {
        if (!invalid) {
          setDraft(null);
        }
      }}
    />
  );
}

/** Semantic target selector shared by update/delete targets and lineId/parentId fields. */
function SemanticTargetSelect({
  value,
  candidates,
  readOnly,
  ariaLabel,
  onChange,
}: {
  value: StepAssignmentValue | undefined;
  candidates: readonly EntityTargetCandidate[];
  readOnly: boolean;
  ariaLabel: string;
  onChange(value: StepAssignmentValue): void;
}) {
  const { t, tRaw } = useTranslation();
  const selectedKey = matchTargetCandidateKey(value, candidates);
  return (
    <Select
      value={selectedKey}
      disabled={readOnly || candidates.length === 0}
      aria-label={ariaLabel}
      onChange={(event) => {
        const chosen = candidates.find(
          (candidate) => semanticTargetKey(candidate.ref) === event.currentTarget.value,
        );
        if (chosen) {
          onChange(expressionForTargetCandidate(chosen));
        }
      }}
    >
      {candidates.length === 0 ? (
        <option value="">{t("workspace.scripts.studio.editor.noTarget")}</option>
      ) : selectedKey === "" ? (
        <option value="">{t("workspace.scripts.studio.editor.noTarget")}</option>
      ) : null}
      {candidates.map((candidate) => {
        const key = semanticTargetKey(candidate.ref);
        return (
          <option value={key} key={`${candidate.entity}:${key}`}>
            {TargetOptionLabel(candidate, t, tRaw)}
          </option>
        );
      })}
    </Select>
  );
}

/** Render one static schema-driven control for a non-expression field value. */
function SchemaValueEditor({
  object,
  field,
  value,
  readOnly,
  lineCandidates,
  eventTrack,
  ariaLabel,
  onChange,
}: {
  object: ObjectType;
  field: string;
  value: StepAssignmentValue;
  readOnly: boolean;
  lineCandidates: readonly EntityTargetCandidate[];
  eventTrack?: string;
  ariaLabel: string;
  onChange(value: StepAssignmentValue): void;
}) {
  const { t, tRaw } = useTranslation();

  if (field === "lineId" || field === "parentId") {
    return (
      <SemanticTargetSelect
        value={value}
        candidates={lineCandidates}
        readOnly={readOnly}
        ariaLabel={ariaLabel}
        onChange={onChange}
      />
    );
  }
  if (field === "isFake" || field === "isCover" || field === "bezier") {
    const truthy = value === 1 || value === true;
    return (
      <Select
        value={truthy ? "1" : "0"}
        disabled={readOnly}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.currentTarget.value === "1" ? 1 : 0)}
      >
        <option value="0">{t("workspace.scripts.studio.editor.booleanFalse")}</option>
        <option value="1">{t("workspace.scripts.studio.editor.booleanTrue")}</option>
      </Select>
    );
  }
  if (field === "rotateWithFather" || field === "isGif") {
    return (
      <Select
        value={value === true ? "true" : "false"}
        disabled={readOnly}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.currentTarget.value === "true")}
      >
        <option value="false">{t("workspace.scripts.studio.editor.booleanFalse")}</option>
        <option value="true">{t("workspace.scripts.studio.editor.booleanTrue")}</option>
      </Select>
    );
  }
  if (field === "above") {
    const selected = value === 2 ? "2" : value === 0 ? "0" : "1";
    return (
      <Select
        value={selected}
        disabled={readOnly}
        aria-label={ariaLabel}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      >
        <option value="1">{t("workspace.scripts.studio.editor.sideAbove")}</option>
        <option value="2">{t("workspace.scripts.studio.editor.sideBelow")}</option>
        <option value="0">{t("workspace.scripts.studio.editor.sideHoldBelow")}</option>
      </Select>
    );
  }
  if (
    field === "color" ||
    (object === "events" &&
      eventTrack === "colorEvents" &&
      (field === "start" || field === "end" || field === "startValue" || field === "endValue"))
  ) {
    return (
      <ColorField
        value={typeof value === "string" ? value : "#FFFFFF"}
        disabled={readOnly}
        allowAlpha={field === "color"}
        onChange={(next) => onChange(next.toUpperCase())}
      />
    );
  }
  if (field === "startTime" || field === "endTime") {
    return (
      <BeatField
        value={(isBeat(value) ? value : [0, 0, 1]) as Beat}
        disabled={readOnly}
        preservePartsOnBlur
        dataField={field}
        onCommit={onChange}
      />
    );
  }
  if (field === "type") {
    return <NoteTypeSelect value={value} readOnly={readOnly} onChange={onChange} />;
  }
  if (field === "eventType") {
    const currentTrack = typeof value === "string" ? value : "moveXEvents";
    return (
      <Select
        value={currentTrack}
        disabled={readOnly}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {EVENT_TRACKS.map((track) => (
          <option value={track} key={track}>
            {tRaw(`workspace.scripts.studio.editor.eventTrack.${track}`)}
          </option>
        ))}
      </Select>
    );
  }
  if (field === "anchor" || field === "bezierPoints") {
    const items = numberListItems(value) ?? (field === "anchor" ? [0.5, 0.5] : [0, 0, 1, 1]);
    return (
      <NumberListEditor
        items={items}
        readOnly={readOnly}
        onChange={(next) => onChange({ kind: "numberList", items: next })}
      />
    );
  }

  const schemaField = createField(object, field);
  const isStringField =
    (schemaField?.type.kind === "primitive" && schemaField.type.name === "string") ||
    (object === "events" &&
      eventTrack === "textEvents" &&
      (field === "start" || field === "end" || field === "startValue" || field === "endValue")) ||
    typeof value === "string";

  if (isStringField) {
    return (
      <Input
        type="text"
        value={typeof value === "string" ? value : String(value ?? "")}
        disabled={readOnly}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    );
  }
  return (
    <NumericSchemaInput
      value={typeof value === "number" && Number.isFinite(value) ? value : 0}
      readOnly={readOnly}
      ariaLabel={ariaLabel}
      onChange={onChange}
    />
  );
}

/** Map one CRUD schema field to its expected formula expression type. */
function expectedTypeForSchemaField(
  object: "lines" | "notes" | "events",
  field: string,
): ExpressionExpectedType {
  const entry = createField(object, field);
  if (!entry) {
    return "any";
  }
  if (
    entry.name === "start" ||
    entry.name === "end" ||
    entry.name === "startValue" ||
    entry.name === "endValue"
  ) {
    return "any";
  }
  if (entry.type.kind === "primitive") {
    return entry.type.name === "beat"
      ? "beat"
      : entry.type.name === "color"
        ? "color"
        : entry.type.name === "boolean"
          ? "boolean"
          : entry.type.name === "string"
            ? "string"
            : "number";
  }
  if (entry.type.kind === "array") {
    return "array";
  }
  return "any";
}

/** Edit one create, update, or delete operation with semantic targets and progressive `fx` fields. */
export function ObjectOperationEditor({
  step,
  readOnly,
  targetCandidates = [],
  targetCandidatesByEntity,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  validObjectIds,
  parameterNames = [],
  diagnostics = [],
  onSlotValidityChange,
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "create" | "update" | "delete" }>;
  readOnly: boolean;
  targetCandidates?: readonly EntityTargetCandidate[];
  targetCandidatesByEntity?: EntityTargetCandidatesByEntity;
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  parameterNames?: readonly string[];
  diagnostics?: readonly FormattedScriptDiagnostic[];
  onSlotValidityChange?: (slotKey: string, valid: boolean, error?: string | null) => void;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "create" | "update" | "delete" }>): void;
}) {
  const { t, tRaw } = useTranslation();
  const [fxFields, setFxFields] = useState<Readonly<Record<number, boolean>>>({});
  const [fxTarget, setFxTarget] = useState(false);

  const entity = entityNameForObject(step.object);
  const activeTargetCandidates = targetCandidatesByEntity
    ? targetCandidatesByEntity[entity]
    : targetCandidates;
  const lineCandidates =
    targetCandidatesByEntity?.line ?? (entity === "line" ? targetCandidates : []);
  const schemaEntries = (
    step.op === "delete"
      ? []
      : step.op === "create"
        ? createSchema(step.object)
        : updateSchema(step.object)
  ).filter((field) => !INTERNAL_EVENT_FIELDS.has(field.name));
  const schemaNames = schemaEntries.map((field) => field.name);
  const requiredOnCreate = new Set(
    step.op === "create"
      ? schemaEntries.filter((field) => field.requiredOnCreate).map((field) => field.name)
      : [],
  );
  const eventTrackEntry =
    step.op !== "delete" && step.object === "events"
      ? step.fields.find((entry) => entry.field === "eventType")
      : undefined;
  const eventTrack = typeof eventTrackEntry?.value === "string" ? eventTrackEntry.value : undefined;

  const objectLabel = (object: ObjectType): string =>
    tRaw(`workspace.scripts.studio.entity.${object}`);
  const fieldLabel = (name: string): string => {
    const key = FIELD_LABEL_KEYS[name];
    return key ? tRaw(key) : name;
  };

  const replaceField = (index: number, field: string): void => {
    if (step.op === "delete") {
      return;
    }
    const fields = [...step.fields];
    fields[index] = {
      field,
      value: defaultObjectFieldValue(step.object, field, lineCandidates, eventTrack),
    };
    setFxFields((current) => {
      if (!current[index]) {
        return current;
      }
      const next = { ...current };
      delete next[index];
      return next;
    });
    onChange({ ...step, fields });
  };

  const replaceObject = (object: ObjectType): void => {
    if (step.op !== "update" || step.object === object) {
      return;
    }
    const nextSchema = updateSchema(object)
      .map((field) => field.name)
      .filter((name) => !INTERNAL_EVENT_FIELDS.has(name));
    const currentField = step.fields[0]?.field;
    const field = currentField && nextSchema.includes(currentField) ? currentField : nextSchema[0];
    if (!field) {
      return;
    }
    const nextEntity = entityNameForObject(object);
    const nextCandidates = targetCandidatesByEntity?.[nextEntity] ?? [];
    const nextId = nextCandidates[0]
      ? expressionForTargetCandidate(nextCandidates[0])
      : ({ kind: "identifier", name: objectBinding(object) } as StepAssignmentValue);
    setFxFields({});
    setFxTarget(false);
    onChange({
      ...step,
      object,
      id: nextId,
      fields: [
        {
          field,
          value:
            currentField === field
              ? (step.fields[0]?.value ?? defaultObjectFieldValue(object, field, lineCandidates))
              : defaultObjectFieldValue(object, field, lineCandidates),
        },
      ],
    });
  };

  const updateField = (index: number, value: StepAssignmentValue): void => {
    if (step.op === "delete") {
      return;
    }
    const fields = [...step.fields];
    fields[index] = { field: fields[index].field, value };
    onChange({ ...step, fields });
  };

  const addField = (): void => {
    if (step.op === "delete") {
      return;
    }
    const used = new Set(step.fields.map((entry) => entry.field));
    const nextField = schemaNames.find((name) => !used.has(name));
    if (!nextField) {
      return;
    }
    onChange({
      ...step,
      fields: [
        ...step.fields,
        {
          field: nextField,
          value: defaultObjectFieldValue(step.object, nextField, lineCandidates, eventTrack),
        },
      ],
    });
  };

  const removeField = (index: number): void => {
    if (step.op === "delete") {
      return;
    }
    const entry = step.fields[index];
    if (!entry) {
      return;
    }
    if (step.op === "create" && requiredOnCreate.has(entry.field)) {
      return;
    }
    if (step.op === "update" && step.fields.length <= 1) {
      return;
    }
    setFxFields({});
    onChange({
      ...step,
      fields: step.fields.filter((_, currentIndex) => currentIndex !== index),
    });
  };

  const usedFieldNames =
    step.op === "delete" ? new Set<string>() : new Set(step.fields.map((entry) => entry.field));
  const canAddField =
    !readOnly && step.op !== "delete" && schemaNames.some((name) => !usedFieldNames.has(name));
  const targetIsDynamic =
    step.op !== "create" &&
    matchTargetCandidateKey(step.id, activeTargetCandidates) === "" &&
    activeTargetCandidates.length > 0;
  const targetInFxMode = step.op !== "create" && (fxTarget || targetIsDynamic);

  return (
    <div className="redux-script-object-operation-editor">
      {step.op === "update" && (
        <label className="redux-script-form-field">
          <span className="redux-script-form-label">
            {t("workspace.scripts.studio.editor.objectType")}
          </span>
          <Select
            value={step.object}
            disabled={readOnly}
            aria-label={t("workspace.scripts.studio.editor.objectType")}
            onChange={(event) => replaceObject(event.currentTarget.value as ObjectType)}
          >
            {OBJECT_TYPES.map((object) => (
              <option value={object} key={object}>
                {objectLabel(object)}
              </option>
            ))}
          </Select>
        </label>
      )}
      {step.op === "create" ? (
        <label className="redux-script-form-field">
          <span className="redux-script-form-label">
            {t("workspace.scripts.studio.editor.objectVariable")}
          </span>
          <Input
            value={step.binding}
            disabled={readOnly}
            translate="no"
            spellCheck={false}
            inputMode="text"
            aria-label={t("workspace.scripts.studio.editor.objectVariable")}
            onChange={(event) => onChange({ ...step, binding: event.currentTarget.value })}
          />
        </label>
      ) : (
        <div className="redux-script-form-field">
          <span className="redux-script-form-label">
            {t("workspace.scripts.studio.editor.objectVariable")}
          </span>
          <div className="redux-script-schema-value-slot">
            {targetInFxMode ? (
              <ExpressionComposer
                value={step.id}
                variable={objectBinding(step.object)}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                validObjectIds={validObjectIds}
                parameterNames={parameterNames}
                targetCandidates={activeTargetCandidates}
                diagnostics={diagnostics}
                readOnly={readOnly}
                compact
                advanced
                expressionPath={["id"]}
                onValidityChange={(valid, error) => onSlotValidityChange?.("id", valid, error)}
                onFocus={onExpressionFocus}
                onChange={(id) => onChange({ ...step, id })}
              />
            ) : (
              <SemanticTargetSelect
                value={step.id}
                candidates={activeTargetCandidates}
                readOnly={readOnly}
                ariaLabel={t("workspace.scripts.studio.editor.objectVariable")}
                onChange={(id) => onChange({ ...step, id })}
              />
            )}
            <Button
              type="button"
              size="sm"
              density="compact"
              variant="plain"
              disabled={readOnly}
              className={`reduxScriptExpressionFxButton${targetInFxMode ? " active" : ""}`}
              aria-pressed={targetInFxMode}
              aria-label={t(
                targetInFxMode
                  ? "workspace.scripts.studio.expression.switchToForm"
                  : "workspace.scripts.studio.expression.switchToFormula",
              )}
              onClick={() => {
                if (targetInFxMode) {
                  setFxTarget(false);
                  if (
                    matchTargetCandidateKey(step.id, activeTargetCandidates) === "" &&
                    activeTargetCandidates[0]
                  ) {
                    onChange({
                      ...step,
                      id: expressionForTargetCandidate(activeTargetCandidates[0]),
                    });
                  }
                } else {
                  setFxTarget(true);
                }
              }}
            >
              <Icon name="fx" size={14} />
            </Button>
          </div>
        </div>
      )}
      {step.op !== "delete" && (
        <div className="redux-script-schema-fields">
          {step.fields.map((entry, index) => {
            if (INTERNAL_EVENT_FIELDS.has(entry.field)) {
              return null;
            }
            const label = fieldLabel(entry.field);
            const dynamic = isDynamicFieldValue(
              step.object,
              entry.field,
              entry.value,
              lineCandidates,
              eventTrack,
            );
            const inFxMode = Boolean(fxFields[index]) || dynamic;
            const canRemove =
              !readOnly &&
              !(step.op === "create" && requiredOnCreate.has(entry.field)) &&
              !(step.op === "update" && step.fields.length <= 1);
            const selectableFields = schemaNames.includes(entry.field)
              ? schemaNames
              : [entry.field, ...schemaNames];
            return (
              <div className="redux-script-schema-field" key={`${entry.field}-${String(index)}`}>
                <span className="redux-script-form-label">{label}</span>
                <div className="redux-script-schema-control">
                  <Select
                    value={entry.field}
                    disabled={
                      readOnly || (step.op === "create" && requiredOnCreate.has(entry.field))
                    }
                    aria-label={t("workspace.scripts.studio.editor.field")}
                    onChange={(event) => replaceField(index, event.currentTarget.value)}
                  >
                    {selectableFields.map((name) => (
                      <option value={name} key={name}>
                        {fieldLabel(name)}
                      </option>
                    ))}
                  </Select>
                  <div className="redux-script-schema-value-slot">
                    {inFxMode ? (
                      <ExpressionComposer
                        value={entry.value}
                        variable={objectBinding(step.object)}
                        expectedType={expectedTypeForSchemaField(step.object, entry.field)}
                        bindings={bindings}
                        variables={variables}
                        variableTypes={variableTypes}
                        validObjectIds={validObjectIds}
                        parameterNames={parameterNames}
                        targetCandidates={
                          entry.field === "lineId" ? lineCandidates : activeTargetCandidates
                        }
                        diagnostics={diagnostics}
                        readOnly={readOnly}
                        compact
                        advanced
                        expressionPath={[fieldPathPart(index), "value"]}
                        onValidityChange={(valid, error) =>
                          onSlotValidityChange?.(`field:${index}`, valid, error)
                        }
                        onFocus={onExpressionFocus}
                        onChange={(value) => updateField(index, value)}
                      />
                    ) : (
                      <SchemaValueEditor
                        object={step.object}
                        field={entry.field}
                        value={entry.value}
                        readOnly={readOnly}
                        lineCandidates={lineCandidates}
                        eventTrack={eventTrack}
                        ariaLabel={label}
                        onChange={(value) => updateField(index, value)}
                      />
                    )}
                    <Button
                      type="button"
                      size="sm"
                      density="compact"
                      variant="plain"
                      disabled={readOnly}
                      className={`reduxScriptExpressionFxButton${inFxMode ? " active" : ""}`}
                      aria-pressed={inFxMode}
                      aria-label={t(
                        inFxMode
                          ? "workspace.scripts.studio.expression.switchToForm"
                          : "workspace.scripts.studio.expression.switchToFormula",
                      )}
                      onClick={() => {
                        if (inFxMode) {
                          setFxFields((current) => {
                            const next = { ...current };
                            delete next[index];
                            return next;
                          });
                          if (dynamic) {
                            updateField(
                              index,
                              defaultObjectFieldValue(
                                step.object,
                                entry.field,
                                lineCandidates,
                                eventTrack,
                              ),
                            );
                          }
                        } else {
                          setFxFields((current) => ({ ...current, [index]: true }));
                        }
                      }}
                    >
                      <Icon name="fx" size={14} />
                    </Button>
                    {canRemove && (
                      <IconButton
                        icon="trash"
                        size="small"
                        variant="plain"
                        label={t("workspace.scripts.studio.editor.removeField")}
                        onClick={() => removeField(index)}
                      />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {canAddField && (
            <div className="redux-script-schema-add-row">
              <Button type="button" size="sm" variant="outlined" onClick={addField}>
                <Icon name="plus" size={14} />
                <span>{t("workspace.scripts.studio.editor.addField")}</span>
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
