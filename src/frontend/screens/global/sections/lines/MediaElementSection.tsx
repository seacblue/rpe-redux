/**
 * Media-element group rendered inside the chart-element tree.
 *
 * The parent owns chart/session mutation and selection state; this component
 * only presents the media list and reports selection gestures through an
 * explicit callback.
 */
import { useState } from "react";
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import type { MediaElement } from "../../../../../core/global/chart/media/mediaElement.ts";
import { mediaElementAssetName } from "../../../../../core/global/chart/media/mediaElement.ts";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { TreeFolder } from "../../../../../design/patterns/tree/TreeFolder.tsx";
import { t } from "../../../../../i18n/index.ts";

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
  folded?: boolean;
  onToggleFold?: () => void;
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
  folded,
  onToggleFold,
  onSelect,
}: MediaElementSectionProps): React.JSX.Element {
  const [internalFolded, setInternalFolded] = useState(false);
  const elements = suppliedElements ?? chart?.mediaElementList ?? [];
  const isFolded = folded ?? internalFolded;
  const toggleFold = onToggleFold ?? (() => setInternalFolded((previous) => !previous));
  const groupTitle = t("editorPanels.mediaElement.groupTitle");

  return (
    <TreeFolder
      className="line-folder media-element-folder"
      headerClassName="line-folder-header media-element-folder-header"
      bodyClassName="line-folder-body"
      rowsClassName="line-folder-rows"
      reserveDragSpace={false}
      icon="image"
      label={groupTitle}
      count={String(elements.length)}
      folded={isFolded}
      onToggle={toggleFold}
      onFolderClick={toggleFold}
      expandLabel={t("common.action.expand")}
      collapseLabel={t("common.action.collapse")}
    >
      {elements.length === 0 ? (
        <EmptyState
          variant="inline"
          title={t("editorPanels.mediaElement.empty")}
          className="line-list-group-empty"
        />
      ) : (
        elements.map((element, index) => {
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
    </TreeFolder>
  );
}
