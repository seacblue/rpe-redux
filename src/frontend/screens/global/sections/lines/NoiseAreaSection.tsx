/**
 * Noise-area group rendered inside the judge-line tree.
 *
 * Presents authored `chart.blockAreaList` entries as a collapsible folder on
 * the same visual grid as judge-line folders, with selectable rows.
 */
import { useMemo, type CSSProperties } from "react";
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import {
  elementGroupIndex,
  elementGroupNames,
} from "../../../../../core/global/chart/elementGroups.ts";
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
import { getLanguage, t } from "../../../../../i18n/index.ts";
import { LineFolderSection } from "./LineTreeRows.tsx";

/** Props supplied by the judge-line tree host for the noise-area group. */
export interface NoiseAreaSectionProps {
  chart: Chart;
  selectedBlockAreaKey: string | null;
  activeGroup?: number;
  onSelectGroup?(group: number): void;
  foldedGroups: ReadonlySet<number>;
  onToggleGroup(group: number): void;
  onSelectArea(areaKey: string): void;
}

/** Collapsible noise-area group with selectable rows. */
export function NoiseAreaSection({
  chart,
  selectedBlockAreaKey,
  activeGroup = 0,
  onSelectGroup,
  foldedGroups,
  onToggleGroup,
  onSelectArea,
}: NoiseAreaSectionProps): React.JSX.Element {
  const areas = useMemo<readonly BlockArea[]>(
    () => chart.blockAreaList ?? [],
    [chart.blockAreaList],
  );

  const groupTitle = t("editorPanels.noiseArea.groupTitle");
  const fallbackNoiseName =
    getLanguage() === "zh" ? groupTitle : t("editorPanels.noiseArea.inspectorTitle");
  const folders = elementGroupNames(chart, "noiseAreas").map(
    (name, index) =>
      name || (index === 0 ? groupTitle : t("editorPanels.linePanel.newFolderName", { index })),
  );

  return (
    <>
      {folders.map((folderLabel, folderIndex) => {
        const folderAreas = areas.flatMap((area, index) =>
          elementGroupIndex(area) === folderIndex ? [{ area, index }] : [],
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
                  onToggleGroup(folderIndex);
                }}
              >
                {folderLabel}
              </Button>
            }
            count={folderAreas.length}
            onToggle={() => onToggleGroup(folderIndex)}
            onFolderClick={() => {
              selectFolder();
              onToggleGroup(folderIndex);
            }}
            onSelectName={selectFolder}
            expandLabel={t("editorPanels.noiseArea.expandGroup")}
            collapseLabel={t("editorPanels.noiseArea.collapseGroup")}
          >
            {folderAreas.length === 0 ? (
              <EmptyState
                variant="inline"
                title={t("editorPanels.noiseArea.empty")}
                className="line-list-group-empty"
              />
            ) : (
              folderAreas.map(({ area, index }) => {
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
                      className="noise-area-swatch"
                      style={{ "--noise-area-swatch": swatchHex } as CSSProperties}
                      aria-hidden="true"
                    />
                    <span className="line-list-name noise-area-name">{displayName}</span>
                    {isBlockAreaInverted(area) && (
                      <span className="noise-area-badge">
                        {t("editorPanels.noiseArea.invertBadge")}
                      </span>
                    )}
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
