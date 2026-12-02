/**
 * Editors for create, update, and delete operations on chart objects.
 *
 * This module owns object schemas and field-specific controls. It does not own
 * the surrounding step editor, canvas selection, or expression popup state.
 */

import { memberExpression } from "../../../../../core/extensions/scriptBlocks.ts";
import type { EntityTargetCandidate } from "../../../../../core/extensions/compiler/entityTargets.ts";
import { createSchema, updateSchema } from "../../../../../core/extensions/compiler/schema.ts";
import { EVENT_TRACKS } from "../../../../../core/global/chart/chart.ts";
import { isBeat, type Beat } from "../../../../../core/global/chart/timing/beat.ts";
import type {
  ExtensionScriptStep,
  StepAssignmentValue,
  StepValueType,
} from "../../../../../core/extensions/steps.ts";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { BeatField } from "../beat/BeatField.tsx";
import { ExpressionEditor as ExpressionComposer } from "./ExpressionEditor.tsx";
import { fieldPathPart } from "./scriptExpressionEditorModel.ts";
import type { BindingInfo, ExpressionPath, Variable } from "./scriptEditorTypes.ts";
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

/** Return the binding name used when a collection is expanded into objects. */
function objectBinding(object: ObjectType): Variable {
  return object === "lines" ? "line" : object === "events" ? "event" : "note";
}

/** Return a type-safe initial value for the first patchable field of an object. */
function defaultObjectFieldValue(field: string): StepAssignmentValue {
  if (field === "Name" || field === "Texture" || field === "attachUI") {
    return "";
  }
  if (field === "startTime" || field === "endTime" || field === "start" || field === "end") {
    return [0, 0, 1];
  }
  if (field === "rotateWithFather" || field === "isGif") {
    return false;
  }
  if (field === "anchor") {
    return [0, 0];
  }
  return 0;
}

/** Edit one create, update, or delete operation and its schema-backed fields. */
export function ObjectOperationEditor({
  step,
  readOnly,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  targetCandidates = [],
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "create" | "update" | "delete" }>;
  readOnly: boolean;
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  targetCandidates?: readonly EntityTargetCandidate[];
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "create" | "update" | "delete" }>): void;
}) {
  const { t, tRaw } = useTranslation();
  const variable: Variable =
    step.object === "lines" ? "line" : step.object === "events" ? "event" : "note";
  const schema = (
    step.op === "delete"
      ? []
      : step.op === "create"
        ? createSchema(step.object)
        : updateSchema(step.object)
  )
    .map((field) => field.name)
    .filter((name) => name !== "lineId" && !INTERNAL_EVENT_FIELDS.has(name));
  const objectLabel = (object: ObjectType): string =>
    tRaw(`workspace.scripts.studio.entity.${object}`);
  const fieldLabel = (name: string): string => {
    const keyByName: Readonly<Record<string, string>> = {
      type: "workspace.scripts.studio.editor.noteType",
      eventType: "workspace.scripts.studio.editor.eventType",
      layer: "workspace.scripts.studio.editor.layer",
      startTime: "workspace.scripts.studio.editor.startTime",
      endTime: "workspace.scripts.studio.editor.endTime",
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
    };
    const key = keyByName[name];
    return key ? tRaw(key as never) : name;
  };
  const replaceField = (index: number, field: string): void => {
    if (step.op === "delete") {
      return;
    }
    const fields = [...step.fields];
    fields[index] = {
      field,
      value:
        field === "eventType"
          ? "moveXEvents"
          : field === "startTime" || field === "endTime"
            ? [0, 0, 1]
            : 0,
    };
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
    const binding = objectBinding(object);
    onChange({
      ...step,
      object,
      id: memberExpression("id", object, binding),
      fields: [
        {
          field,
          value:
            currentField === field
              ? (step.fields[0]?.value ?? defaultObjectFieldValue(field))
              : defaultObjectFieldValue(field),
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
  return (
    <div className="redux-script-object-operation-editor">
      {step.op === "update" && (
        <label className="redux-script-form-field">
          <span className="redux-script-form-label">
            {t("workspace.scripts.studio.editor.objectType" as never)}
          </span>
          <Select
            value={step.object}
            disabled={readOnly}
            aria-label={t("workspace.scripts.studio.editor.objectType" as never)}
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
        <div className="redux-script-create-summary">
          <span>{t("workspace.scripts.studio.editor.createSummary" as never)}</span>
        </div>
      ) : (
        <div className="redux-script-form-field">
          <span className="redux-script-form-label">
            {t("workspace.scripts.studio.editor.objectVariable" as never)}
          </span>
          <Select
            value={
              step.id && typeof step.id === "object" && "kind" in step.id && step.id.kind === "identifier"
                ? String(step.id.name)
                : ""
            }
            disabled={readOnly || targetCandidates.length === 0}
            aria-label={t("workspace.scripts.studio.editor.objectVariable" as never)}
            onChange={(event) =>
              onChange({
                ...step,
                id: { kind: "identifier", name: event.currentTarget.value },
              })
            }
          >
            {targetCandidates.length === 0 && (
              <option value="">{t("workspace.scripts.studio.editor.noTarget" as never)}</option>
            )}
            {targetCandidates.map((candidate) => (
              <option value={candidate.name} key={`${candidate.entity}:${candidate.name}`}>
                {candidate.name}
              </option>
            ))}
          </Select>
        </div>
      )}
      {step.op !== "delete" && step.op !== "create" && (
        <div className="redux-script-schema-fields">
          {step.fields.map((entry, index) =>
            entry.field === "lineId" || INTERNAL_EVENT_FIELDS.has(entry.field) ? null : (
              <div className="redux-script-schema-field" key={`${entry.field}-${String(index)}`}>
                <span className="redux-script-form-label">{fieldLabel(entry.field)}</span>
                <div className="redux-script-schema-control">
                  <Select
                    value={entry.field}
                    disabled={readOnly}
                    aria-label={fieldLabel(entry.field)}
                    onChange={(event) => replaceField(index, event.currentTarget.value)}
                  >
                    {(schema.includes(entry.field) ? schema : [entry.field, ...schema]).map(
                      (name) => (
                        <option value={name} key={name}>
                          {fieldLabel(name)}
                        </option>
                      ),
                    )}
                  </Select>
                  {step.object === "notes" && entry.field === "type" ? (
                    <NoteTypeSelect
                      value={entry.value}
                      readOnly={readOnly}
                      onChange={(value) => {
                        const fields = [...step.fields];
                        fields[index] = { field: entry.field, value };
                        onChange({ ...step, fields });
                      }}
                    />
                  ) : step.object === "events" && entry.field === "eventType" ? (
                    <Select
                      value={String(entry.value)}
                      disabled={readOnly}
                      onChange={(event) => updateField(index, event.currentTarget.value)}
                    >
                      {!EVENT_TRACKS.includes(
                        String(entry.value) as (typeof EVENT_TRACKS)[number],
                      ) && <option value={String(entry.value)}>{String(entry.value)}</option>}
                      {EVENT_TRACKS.map((eventType) => (
                        <option value={eventType} key={eventType}>
                          {eventType}
                        </option>
                      ))}
                    </Select>
                  ) : (entry.field === "startTime" || entry.field === "endTime") &&
                    isBeat(entry.value) ? (
                    <BeatField
                      value={entry.value as Beat}
                      disabled={readOnly}
                      preservePartsOnBlur
                      dataField={entry.field}
                      onCommit={(value) => updateField(index, value)}
                    />
                  ) : (
                    <ExpressionComposer
                      value={entry.value}
                      variable={variable}
                      bindings={bindings}
                      variables={variables}
                      variableTypes={variableTypes}
                      readOnly={readOnly}
                      allowRemove
                      onChange={(value) => {
                        const fields = [...step.fields];
                        fields[index] = { field: entry.field, value };
                        onChange({ ...step, fields });
                      }}
                      expressionPath={[fieldPathPart(index), "value"]}
                      onFocus={onExpressionFocus}
                    />
                  )}
                </div>
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}
