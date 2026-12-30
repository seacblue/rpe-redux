/**
 * Noise-area group rendered inside the judge-line tree.
 *
 * Presents authored `chart.blockAreaList` entries as a collapsible folder on
 * the same visual grid as judge-line folders, with selectable rows.
 */
import { useMemo, type CSSProperties } from "react";
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import {
  isBlockAreaInverted,
  type BlockArea,
} from "../../../../../core/global/chart/noise/blockArea.ts";
import {
  formatNoiseAreaLabel,
  noiseAreaSwatchHex,
} from "../../../../../core/global/chart/noise/blockAreaTracks.ts";
import { blockAreaSelectionKey } from "../../../../../core/edit/noise/blockAreaSelection.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { TreeFolder } from "../../../../../design/patterns/tree/TreeFolder.tsx";
import { getLanguage, t } from "../../../../../i18n/index.ts";

/** Props supplied by the judge-line tree host for the noise-area group. */
export interface NoiseAreaSectionProps {
  chart: Chart;
  selectedBlockAreaKey: string | null;
  folded: boolean;
  onToggleFold(): void;
  onSelectArea(areaKey: string): void;
}

/** Collapsible noise-area group with selectable rows. */
export function NoiseAreaSection({
  chart,
  selectedBlockAreaKey,
  folded,
  onToggleFold,
  onSelectArea,
}: NoiseAreaSectionProps): React.JSX.Element {
  const areas = useMemo<readonly BlockArea[]>(
    () => chart.blockAreaList ?? [],
    [chart.blockAreaList],
  );

  const groupTitle = t("editorPanels.noiseArea.groupTitle");
  const fallbackNoiseName =
    getLanguage() === "zh" ? groupTitle : t("editorPanels.noiseArea.inspectorTitle");

  return (
    <TreeFolder
      className="line-folder noise-area-folder"
      headerClassName="line-folder-header noise-area-folder-header"
      bodyClassName="line-folder-body"
      rowsClassName="line-folder-rows"
      reserveDragSpace={false}
      icon="layers"
      label={groupTitle}
      count={String(areas.length)}
      folded={folded}
      onToggle={onToggleFold}
      onFolderClick={onToggleFold}
      expandLabel={t("editorPanels.noiseArea.expandGroup")}
      collapseLabel={t("editorPanels.noiseArea.collapseGroup")}
      name={
        <Button
          type="button"
          variant="plain"
          className="redux-tree-folder-name"
          onClick={(event) => {
            // Prevent bubbling into TreeFolder's heading handler, which also calls onFolderClick.
            event.stopPropagation();
            onToggleFold();
          }}
        >
          {groupTitle}
        </Button>
      }
    >
      {areas.length === 0 ? (
        <EmptyState
          variant="inline"
          title={t("editorPanels.noiseArea.empty")}
          className="line-list-group-empty"
        />
      ) : (
        areas.map((area, index) => {
          const key = blockAreaSelectionKey(area, index);
          const isSelected = selectedBlockAreaKey === key;
          const swatchHex = noiseAreaSwatchHex(area.color);
          const displayName = formatNoiseAreaLabel(area, index, {
            fallbackName: fallbackNoiseName,
            includeIndex: false,
          });
          return (
            <ListRow
              key={key}
              className="line-row noise-area-row"
              role="treeitem"
              selected={isSelected}
              current={isSelected}
              aria-selected={isSelected}
              aria-current={isSelected ? "true" : undefined}
              tabIndex={0}
              data-noise-area-key={key}
              onClick={() => onSelectArea(key)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) {
                  return;
                }
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelectArea(key);
                }
              }}
            >
              <span className="line-list-index noise-area-index">{`#${index}`}</span>
              <span
                className="chart-element-type-dot chart-element-type-dot--noise"
                aria-label={t("editorPanels.noiseArea.typeDotLabel")}
                data-tip-title={t("editorPanels.noiseArea.typeDotLabel")}
              />
              <span
                className="noise-area-swatch"
                style={{ "--noise-area-swatch": swatchHex } as CSSProperties}
                aria-hidden="true"
              />
              <span className="line-list-name noise-area-name">{displayName}</span>
              {isBlockAreaInverted(area) && (
                <span className="noise-area-badge">{t("editorPanels.noiseArea.invertBadge")}</span>
              )}
            </ListRow>
          );
        })
      )}
    </TreeFolder>
  );
}
