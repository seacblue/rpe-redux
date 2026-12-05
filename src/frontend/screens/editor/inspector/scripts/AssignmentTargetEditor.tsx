/** Renders the compact variable-and-field selector used by assignment editors. */

import { useSyncExternalStore } from "react";
import type { AssignStep } from "../../../../../core/extensions/steps.ts";
import { expressionRegistry } from "../../../../../core/extensions/expressionRegistry.ts";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { BindingInfo } from "./scriptEditorTypes.ts";
import {
  assignmentFieldObject,
  assignmentTarget,
  assignmentTargetSources,
  editableAssignmentFields,
  isRecord,
  type EditableAssignmentField,
} from "./scriptEditorOperations.tsx";

function entityKey(object: string): string {
  return object === "metadata"
    ? "workspace.scripts.studio.expression.metadata"
    : object === "lines"
      ? "workspace.scripts.studio.entity.lines"
      : object === "events"
        ? "workspace.scripts.studio.entity.events"
        : "workspace.scripts.studio.entity.notes";
}

/** Edit an assignment receiver and field without rendering a nested expression token tree. */
export function AssignmentTargetEditor({
  step,
  bindings,
  readOnly,
  onChange,
}: {
  step: AssignStep;
  bindings: readonly BindingInfo[];
  readOnly: boolean;
  onChange(step: AssignStep): void;
}) {
  const { t, tRaw } = useTranslation();
  const target = assignmentTarget(step);
  const targetSources = assignmentTargetSources(step, bindings);
  const targetReceiverName =
    isRecord(target.receiver) &&
    (target.receiver.kind === "identifier" || target.receiver.kind === "variable")
      ? String(target.receiver.name ?? "")
      : null;
  const targetObject = targetReceiverName
    ? (bindings.find((binding) => binding.name === targetReceiverName)?.object ??
      assignmentFieldObject(step))
    : assignmentFieldObject(step);
  const currentTargetSourceKey =
    targetReceiverName !== null
      ? `binding:${targetReceiverName}:${targetObject}`
      : (targetSources.find((source) => source.object === targetObject)?.key ??
        targetSources[0]?.key);
  const currentTargetSource =
    targetSources.find((source) => source.key === currentTargetSourceKey) ?? targetSources[0];
  useSyncExternalStore(
    expressionRegistry.subscribe,
    expressionRegistry.snapshot,
    expressionRegistry.snapshot,
  );
  if (target.kind !== "member") {
    return null;
  }
  const targetFieldName = target.name;
  const targetFields = currentTargetSource
    ? editableAssignmentFields(step, currentTargetSource.object)
    : [];
  const selectedField =
    targetFields.find((field) => field.name === targetFieldName) ?? targetFields[0];
  const sourceLabel = (source: (typeof targetSources)[number]) => {
    if (source.key.startsWith("binding:")) {
      return isRecord(source.receiver) ? String(source.receiver.name ?? source.key) : source.key;
    }
    return tRaw(entityKey(source.object));
  };
  const updateTarget = (source: (typeof targetSources)[number], field: EditableAssignmentField) => {
    onChange({
      ...step,
      target: {
        ...target,
        receiver: source.receiver,
        name: field.name,
        ...(field.extension ? { extension: field.extension } : { extension: undefined }),
      },
    });
  };
  return (
    <div className="redux-script-assignment-target-picker">
      <Select
        value={currentTargetSource?.key}
        disabled={readOnly}
        aria-label={t("workspace.scripts.studio.expression.variable" as never)}
        onChange={(event) => {
          const source = targetSources.find((item) => item.key === event.currentTarget.value);
          if (!source) {
            return;
          }
          const fields = editableAssignmentFields(step, source.object);
          const field = fields.find((item) => item.name === targetFieldName) ?? fields[0];
          if (field) {
            updateTarget(source, field);
          }
        }}
      >
        {targetSources.map((source) => (
          <option key={source.key} value={source.key} translate="no">
            {sourceLabel(source)}
          </option>
        ))}
      </Select>
      <Select
        value={selectedField?.name ?? targetFieldName}
        disabled={readOnly || targetFields.length === 0}
        aria-label={t("workspace.scripts.studio.expression.field" as never)}
        onChange={(event) => {
          const field = targetFields.find((item) => item.name === event.currentTarget.value);
          if (field && currentTargetSource) {
            updateTarget(currentTargetSource, field);
          }
        }}
      >
        {targetFields.map((field) => (
          <option
            key={`${field.extension?.owner ?? "builtin"}:${field.extension?.id ?? field.name}`}
            value={field.name}
            translate="no"
          >
            {field.name}
          </option>
        ))}
      </Select>
    </div>
  );
}
