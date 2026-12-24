/**
 * Renders the compact scope-aware variable-and-field selector used by assignment editors.
 *
 * Consumes full-scope `assignmentTargetSources` and canonical `editableAssignmentFields`
 * from `scriptEditorOperations.tsx`, recognizes `identifier` / `variable` / `binding`
 * receivers alike, and preserves unknown fields without silently overwriting them.
 */

import { useSyncExternalStore } from "react";
import type { AssignStep } from "../../../../../core/scripts/steps.ts";
import { expressionRegistry } from "../../../../../core/scripts/expressionRegistry.ts";
import { extendFields } from "../../../../../core/global/chart/extendFields.ts";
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

function resolveCurrentTargetSourceKey(
  step: AssignStep,
  bindings: readonly BindingInfo[],
  targetSources: ReturnType<typeof assignmentTargetSources>,
): string | undefined {
  const receiver = assignmentTarget(step).receiver;
  const fallbackObject = assignmentFieldObject(step);
  if (isRecord(receiver)) {
    if (receiver.kind === "metadata") {
      return "metadata";
    }
    if (
      receiver.kind === "identifier" ||
      receiver.kind === "variable" ||
      receiver.kind === "binding"
    ) {
      const name = String(receiver.name ?? "");
      const object =
        bindings.find((binding) => binding.name === name)?.object ??
        (receiver.object === "lines" || receiver.object === "notes" || receiver.object === "events"
          ? receiver.object
          : fallbackObject === "metadata"
            ? "notes"
            : fallbackObject);
      const exactKey = `binding:${name}:${object}`;
      if (targetSources.some((source) => source.key === exactKey)) {
        return exactKey;
      }
      const sameName = targetSources.find((source) => source.key.startsWith(`binding:${name}:`));
      if (sameName) {
        return sameName.key;
      }
    }
    if (
      receiver.kind === "member" &&
      isRecord(receiver.receiver) &&
      (receiver.receiver.kind === "selection" || receiver.receiver.kind === "chart") &&
      (receiver.name === "lines" || receiver.name === "notes" || receiver.name === "events")
    ) {
      const collectionKey = `${receiver.receiver.kind}:${receiver.name}`;
      if (targetSources.some((source) => source.key === collectionKey)) {
        return collectionKey;
      }
    }
  }
  return (
    targetSources.find((source) => source.object === fallbackObject)?.key ?? targetSources[0]?.key
  );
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
  useSyncExternalStore(
    expressionRegistry.subscribe,
    expressionRegistry.snapshot,
    expressionRegistry.snapshot,
  );
  useSyncExternalStore(
    extendFields.subscribe.bind(extendFields),
    () => extendFields.getRevision(),
    () => extendFields.getRevision(),
  );
  const target = assignmentTarget(step);
  if (target.kind !== "member") {
    return null;
  }

  const targetSources = assignmentTargetSources(step, bindings);
  const currentTargetSourceKey = resolveCurrentTargetSourceKey(step, bindings, targetSources);
  const currentTargetSource =
    targetSources.find((source) => source.key === currentTargetSourceKey) ?? targetSources[0];

  const targetFieldName = target.name;
  const targetFields = currentTargetSource
    ? editableAssignmentFields(step, currentTargetSource.object)
    : [];
  const matchingField = targetFields.find((field) => field.name === targetFieldName);
  const fieldMissing = Boolean(targetFieldName) && matchingField === undefined;

  const sourceLabel = (source: (typeof targetSources)[number]): string => {
    if (source.key === "metadata") {
      return tRaw("workspace.scripts.studio.expression.metadata");
    }
    if (source.key.startsWith("binding:")) {
      return isRecord(source.receiver) ? String(source.receiver.name ?? source.key) : source.key;
    }
    if (source.key.startsWith("selection:")) {
      return `${tRaw("workspace.scripts.studio.expression.collectionSource.selection")} · ${tRaw(entityKey(source.object))}`;
    }
    if (source.key.startsWith("chart:")) {
      return `${tRaw("workspace.scripts.studio.expression.collectionSource.chart")} · ${tRaw(entityKey(source.object))}`;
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
        value={currentTargetSource?.key ?? ""}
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
        value={matchingField?.name ?? targetFieldName}
        disabled={readOnly || (targetFields.length === 0 && !fieldMissing)}
        aria-invalid={fieldMissing}
        aria-label={t("workspace.scripts.studio.expression.field" as never)}
        onChange={(event) => {
          const field = targetFields.find((item) => item.name === event.currentTarget.value);
          if (field && currentTargetSource) {
            updateTarget(currentTargetSource, field);
          }
        }}
      >
        {fieldMissing && (
          <option value={targetFieldName} translate="no">
            {targetFieldName} ({tRaw("workspace.scripts.studio.expression.invalidValue")})
          </option>
        )}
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
