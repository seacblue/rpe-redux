/** Renders placed-media rows grouped into the chart's editor-owned folders. */
import { useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "../../../../design/components/button/Button.tsx";
import { ListRow } from "../../../../design/components/list/ListRow.tsx";
import { TreeFolder } from "../../../../design/patterns/tree/TreeFolder.tsx";
import { useTranslation } from "../../../../i18n/react.ts";
import {
  editorMediaElementGroups,
  type EditorMediaElementOption,
} from "../../../../core/edit/state/publishedValues.ts";
import type { ChartObjectId } from "../../../../core/global/chart/identity.ts";
import { InspectorEmpty } from "../inspector/InspectorEmpty.tsx";

interface MediaSelectionListProps {
  readonly options: readonly EditorMediaElementOption[];
  readonly selection: readonly ChartObjectId[];
  readonly rowRefs: { current: Map<string, HTMLElement> };
  onSelect(id: ChartObjectId): void;
}

interface MediaGroupEntries {
  readonly index: number;
  readonly name: string;
  readonly entries: readonly EditorMediaElementOption[];
}

/** Group media rows while keeping declared folders that currently have no rows. */
function groupMediaOptions(
  options: readonly EditorMediaElementOption[],
  names: readonly string[],
): MediaGroupEntries[] {
  const groups: Array<{ index: number; name: string; entries: EditorMediaElementOption[] }> = (
    names.length > 0 ? names : [""]
  ).map((name, index) => ({ index, name, entries: [] }));
  for (const option of options) {
    const groupIndex = Number.isInteger(option.group) && option.group >= 0 ? option.group : 0;
    while (groups.length <= groupIndex) {
      groups.push({ index: groups.length, name: "", entries: [] });
    }
    groups[groupIndex]?.entries.push(option);
  }
  return groups;
}

/** Shows placed media elements inside their declared folders. */
export function MediaSelectionList({
  options,
  selection,
  rowRefs,
  onSelect,
}: MediaSelectionListProps) {
  const { t } = useTranslation();
  const groupNames = useSyncExternalStore(
    editorMediaElementGroups.subscribe,
    editorMediaElementGroups.get,
    editorMediaElementGroups.get,
  );
  const groups = useMemo(() => groupMediaOptions(options, groupNames), [groupNames, options]);
  const [foldedGroups, setFoldedGroups] = useState<ReadonlySet<number>>(() => new Set());

  const toggleGroup = (index: number) => {
    setFoldedGroups((previous) => {
      const next = new Set(previous);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  };

  return groups.map((group) => {
    const folded = foldedGroups.has(group.index);
    const folderLabel =
      group.name ||
      (group.index === 0
        ? t("editorPanels.mediaElement.groupTitle")
        : t("editorPanels.linePanel.newFolderName", { index: group.index }));
    return (
      <TreeFolder
        key={`${folderLabel}:${group.index}`}
        label={folderLabel}
        variant="list"
        className="line-selection-folder line-selection-media-folder"
        folded={folded}
        rowsClassName="line-selection-children"
        name={
          <Button
            type="button"
            variant="plain"
            className="redux-tree-folder-name line-selection-group-name"
            onClick={(event) => {
              event.stopPropagation();
              toggleGroup(group.index);
            }}
          >
            {folderLabel}
          </Button>
        }
        onToggle={() => toggleGroup(group.index)}
        onFolderClick={() => toggleGroup(group.index)}
        expandLabel={t("common.action.expand")}
        collapseLabel={t("common.action.collapse")}
      >
        {!folded &&
          (group.entries.length === 0 ? (
            <InspectorEmpty variant="inline">{t("editorPanels.mediaElement.empty")}</InspectorEmpty>
          ) : (
            group.entries.map((item) => {
              const selected = selection.includes(item.id);
              return (
                <ListRow
                  as="button"
                  type="button"
                  key={item.id}
                  ref={(row) => {
                    if (row) {
                      rowRefs.current.set(item.id, row);
                    } else {
                      rowRefs.current.delete(item.id);
                    }
                  }}
                  selected={selected}
                  current={selected}
                  className="line-row line-selection-item media-selection-item"
                  data-media-element-id={item.id}
                  aria-pressed={selected}
                  onClick={() => onSelect(item.id)}
                >
                  <span className="line-list-index line-selection-index">{`$${item.index}`}</span>
                  <span className="line-list-name line-selection-name">{item.label}</span>
                </ListRow>
              );
            })
          ))}
      </TreeFolder>
    );
  });
}
