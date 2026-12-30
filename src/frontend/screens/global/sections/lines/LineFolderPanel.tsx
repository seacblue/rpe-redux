/**
 * Properties for the judge-line folder selected in the tree.
 *
 * The properties face normally describes one line or a line selection. When the
 * tree is in folder mode this panel takes its place and renames the folder.
 * Noise areas have their own top-level tree section, so a folder cannot change
 * a judge line into the retired legacy noise-line representation.
 */
import { useMemo } from "react";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
import type { Chart, JudgeLine } from "../../../../../core/global/chart/chart.ts";
import { groupNames } from "../../../../../core/global/chart/line/lineGroups.ts";
import { sanitizeLineGroupName } from "../../../../../core/global/chart/line/lineTreeEdits.ts";
import { t } from "../../../../../i18n/index.ts";
import { InspectorEmpty } from "../../../editor/inspector/InspectorEmpty.tsx";
import { lineFolderIndices } from "./lineTreeModel.ts";

export interface LineFolderPanelProps {
  chart: Chart;
  group: number;
  /** The localized folder name the tree shows. */
  label: string;
  /** Applies a new name; false means the name was rejected and the field must roll back. */
  onRename(name: string): boolean;
}

/** The lines a folder contains, used for the empty and disabled states. */
function folderLines(chart: Chart, group: number): JudgeLine[] {
  return lineFolderIndices(chart, group)
    .map((index) => chart.judgeLineList?.[index])
    .filter((line): line is JudgeLine => line !== undefined);
}

/** The selected folder's name form. */
export function LineFolderPanel({ chart, group, label, onRename }: LineFolderPanelProps) {
  const lines = useMemo(() => folderLines(chart, group), [chart, group]);
  const count = lines.length;
  const failRename = (input: HTMLInputElement, message: string) => {
    input.value = label;
    reportValidationIssues(input, [{ control: input, message }]);
  };
  return (
    <div className="line-panel-fields line-folder-panel" data-group-index={group}>
      <FieldRow
        layout="inline"
        density="compact"
        htmlFor="line-folder-name"
        label={t("editorPanels.linePanel.folder.name")}
        control={
          <Input
            id="line-folder-name"
            defaultValue={label}
            onChange={(event) => {
              const occupied = groupNames(chart).filter((unused, current) => current !== group);
              const next = sanitizeLineGroupName(event.currentTarget.value, occupied);
              if (next !== event.currentTarget.value) {
                event.currentTarget.value = next;
              }
            }}
            onBlur={(event) => {
              const input = event.currentTarget;
              const occupied = groupNames(chart).filter((unused, current) => current !== group);
              const next = sanitizeLineGroupName(input.value, occupied);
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
      {count === 0 && <InspectorEmpty>{t("editorPanels.linePanel.emptyGroup")}</InspectorEmpty>}
    </div>
  );
}
