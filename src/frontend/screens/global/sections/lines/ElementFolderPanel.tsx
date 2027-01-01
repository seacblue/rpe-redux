/**
 * Properties for one editor-owned noise-area or media-element folder.
 *
 * The list owns folder selection and disclosure state; this panel owns only the
 * shared rename field and the empty-state message for the selected collection.
 */
import { useMemo } from "react";
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import {
  elementGroupIndex,
  elementGroupNames,
  sanitizeElementGroupName,
  type ElementGroupKind,
} from "../../../../../core/global/chart/elementGroups.ts";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
import { InspectorEmpty } from "../../../editor/inspector/InspectorEmpty.tsx";
import { t } from "../../../../../i18n/index.ts";

export interface ElementFolderPanelProps {
  chart: Chart;
  kind: ElementGroupKind;
  group: number;
  /** The localized folder name shown by the tree. */
  label: string;
  /** Applies a new name; false means the name was rejected and must roll back. */
  onRename(name: string): boolean;
}

function folderCount(chart: Chart, kind: ElementGroupKind, group: number): number {
  const values =
    kind === "noiseAreas" ? (chart.blockAreaList ?? []) : (chart.mediaElementList ?? []);
  return values.filter((value) => elementGroupIndex(value) === group).length;
}

/** Render the rename field and empty state for one element folder. */
export function ElementFolderPanel({
  chart,
  kind,
  group,
  label,
  onRename,
}: ElementFolderPanelProps): React.JSX.Element {
  const names = elementGroupNames(chart, kind);
  const count = useMemo(() => folderCount(chart, kind, group), [chart, kind, group]);
  const emptyLabel =
    kind === "noiseAreas"
      ? t("editorPanels.noiseArea.empty")
      : t("editorPanels.mediaElement.empty");
  const failRename = (input: HTMLInputElement, message: string) => {
    input.value = label;
    reportValidationIssues(input, [{ control: input, message }]);
  };

  return (
    <div
      className="line-panel-fields line-folder-panel"
      data-element-group-kind={kind}
      data-group-index={group}
    >
      <FieldRow
        layout="inline"
        density="compact"
        htmlFor="element-folder-name"
        label={t("editorPanels.linePanel.folder.name")}
        control={
          <Input
            id="element-folder-name"
            defaultValue={label}
            onChange={(event) => {
              const occupied = names.filter((unused, current) => current !== group);
              const next = sanitizeElementGroupName(event.currentTarget.value, occupied);
              if (next !== event.currentTarget.value) {
                event.currentTarget.value = next;
              }
            }}
            onBlur={(event) => {
              const input = event.currentTarget;
              const occupied = names.filter((unused, current) => current !== group);
              const next = sanitizeElementGroupName(input.value, occupied);
              if (!next) {
                failRename(input, t("editorPanels.linePanel.groupNameRequired"));
                return;
              }
              if (
                occupied.some(
                  (existing) =>
                    existing.trim().toLocaleLowerCase() === next.trim().toLocaleLowerCase(),
                )
              ) {
                failRename(input, t("editorPanels.linePanel.duplicateGroupName"));
                return;
              }
              input.value = next;
              if (!onRename(next)) {
                input.value = label;
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
        }
      />
      {count === 0 && <InspectorEmpty>{emptyLabel}</InspectorEmpty>}
    </div>
  );
}
