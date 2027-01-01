/**
 * Media-element group rendered inside the chart-element tree.
 *
 * The parent owns chart/session mutation and selection state; this component
 * only presents the media list and reports selection gestures through an
 * explicit callback.
 */
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import {
  elementGroupIndex,
  elementGroupNames,
} from "../../../../../core/global/chart/elementGroups.ts";
import type { MediaElement } from "../../../../../core/global/chart/media/mediaElement.ts";
import { mediaElementAssetName } from "../../../../../core/global/chart/media/mediaElement.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { t } from "../../../../../i18n/index.ts";
import { LineFolderSection } from "./LineTreeRows.tsx";

/** Resolves one chart-relative media resource to a browser-loadable URL. */
export type MediaElementResourceResolver = (
  resource: string,
  element: MediaElement,
) => string | undefined;

/** Props supplied by the line-tree host for the media-element group. */
export interface MediaElementSectionProps {
  /** Detached media-element list; preferred by the line-panel view. */
  elements?: readonly MediaElement[];
  /** Current chart snapshot; media elements are read from `mediaElementList`. */
  chart?: Chart;
  selectedId?: string | null;
  activeGroup?: number;
  foldedGroups: ReadonlySet<number>;
  onToggleGroup(group: number): void;
  onSelectGroup?(group: number): void;
  onSelect(element: MediaElement, index?: number): void;
}

/** Returns a stable row key even for an un-normalized imported element. */
function mediaElementKey(element: MediaElement, index: number): string {
  return element.id ?? `media-element-${index}`;
}

/** Collapsible media-element group with row selection. */
export function MediaElementSection({
  elements: suppliedElements,
  chart,
  selectedId = null,
  activeGroup = 0,
  foldedGroups,
  onToggleGroup,
  onSelectGroup,
  onSelect,
}: MediaElementSectionProps): React.JSX.Element {
  const elements = suppliedElements ?? chart?.mediaElementList ?? [];
  const toggleGroup = (group: number) => {
    onToggleGroup(group);
  };
  const groupTitle = t("editorPanels.mediaElement.groupTitle");
  const folders = elementGroupNames(chart, "mediaElements").map(
    (name, index) =>
      name || (index === 0 ? groupTitle : t("editorPanels.linePanel.newFolderName", { index })),
  );

  return (
    <>
      {folders.map((folderLabel, folderIndex) => {
        const folderElements = elements.flatMap((element, index) =>
          elementGroupIndex(element) === folderIndex ? [{ element, index }] : [],
        );
        const selectFolder = () => onSelectGroup?.(folderIndex);
        return (
          <LineFolderSection
            key={`${folderLabel}:${folderIndex}`}
            group={folderIndex}
            label={folderLabel}
            selected={activeGroup === folderIndex}
            folded={foldedGroups.has(folderIndex)}
            name={
              <Button
                type="button"
                variant="plain"
                className="redux-tree-folder-name"
                onClick={(event) => {
                  event.stopPropagation();
                  selectFolder();
                  toggleGroup(folderIndex);
                }}
              >
                {folderLabel}
              </Button>
            }
            count={folderElements.length}
            onToggle={() => toggleGroup(folderIndex)}
            onFolderClick={() => {
              selectFolder();
              toggleGroup(folderIndex);
            }}
            onSelectName={selectFolder}
            expandLabel={t("common.action.expand")}
            collapseLabel={t("common.action.collapse")}
          >
            {folderElements.length === 0 ? (
              <EmptyState
                variant="inline"
                title={t("editorPanels.mediaElement.empty")}
                className="line-list-group-empty"
              />
            ) : (
              folderElements.map(({ element, index }) => {
                const key = mediaElementKey(element, index);
                const isSelected = element.id !== undefined && element.id === selectedId;
                const resource = mediaElementAssetName(element) ?? "";
                const name = String(element.Name ?? "").trim() || resource || groupTitle;
                return (
                  <ListRow
                    key={key}
                    className="line-row media-element-row"
                    role="treeitem"
                    selected={isSelected}
                    current={isSelected}
                    aria-selected={isSelected}
                    aria-current={isSelected ? "true" : undefined}
                    tabIndex={0}
                    data-media-element-id={element.id}
                    onClick={() => onSelect(element, index)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) {
                        return;
                      }
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelect(element, index);
                      }
                    }}
                  >
                    <span className="line-list-index media-element-index">{`$${index}`}</span>
                    <span className="line-list-name media-element-name">{name}</span>
                  </ListRow>
                );
              })
            )}
          </LineFolderSection>
        );
      })}
    </>
  );
}
