/**
 * List faces for native noise areas and placed media elements.
 *
 * Each face owns its scroll region and section-specific create action; the line
 * panel supplies selection, mutation, and detail-navigation callbacks.
 */
import type { Chart } from "../../../../../core/global/chart/chart.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import type { MediaElement } from "../../../../../core/global/chart/media/mediaElement.ts";
import { t } from "../../../../../i18n/index.ts";
import { LineTreeFooter } from "./LineTreeChrome.tsx";
import { MediaElementSection } from "./MediaElementSection.tsx";
import { NoiseAreaSection } from "./NoiseAreaSection.tsx";

interface NoiseElementTreeFaceProps {
  chart: Chart;
  selectedBlockAreaKey: string | null;
  activeGroup: number;
  onSelectGroup(group: number): void;
  foldedGroups: ReadonlySet<number>;
  onToggleGroup(group: number): void;
  onSelectBlockArea?(areaKey: string): void;
  onShowProperties(): void;
  onCreateNoiseArea(): void;
  onCreateFolder(): void;
}

/** Render the native noise-area list and its direct create action. */
export function NoiseElementTreeFace({
  chart,
  selectedBlockAreaKey,
  activeGroup,
  onSelectGroup,
  foldedGroups,
  onToggleGroup,
  onSelectBlockArea,
  onShowProperties,
  onCreateNoiseArea,
  onCreateFolder,
}: NoiseElementTreeFaceProps): React.JSX.Element {
  return (
    <div className="line-element-tree line-element-tree--noise">
      <div className="line-element-tree-list">
        <NoiseAreaSection
          chart={chart}
          selectedBlockAreaKey={selectedBlockAreaKey}
          activeGroup={activeGroup}
          onSelectGroup={(group) => {
            onSelectGroup(group);
            onShowProperties();
          }}
          foldedGroups={foldedGroups}
          onToggleGroup={onToggleGroup}
          onSelectArea={(areaKey) => {
            onSelectBlockArea?.(areaKey);
            onShowProperties();
          }}
        />
      </div>
      <LineTreeFooter
        addLabel={t("editorPanels.noiseArea.add")}
        folderLabel={t("editorPanels.linePanel.addFolder")}
        onAddFolder={onCreateFolder}
        onAdd={() => {
          onCreateNoiseArea();
          onShowProperties();
        }}
      />
    </div>
  );
}

interface MediaElementTreeFaceProps {
  chart: Chart;
  selectedMediaElementId: ChartObjectId | null;
  activeGroup: number;
  onSelectGroup(group: number): void;
  onSelectMediaElement(id: ChartObjectId): void;
  onShowProperties(): void;
  onCreateMediaElement(): void;
  onCreateFolder(): void;
  canCreate: boolean;
  foldedGroups: ReadonlySet<number>;
  onToggleGroup(group: number): void;
}

/** Render the placed-media list and its direct create action. */
export function MediaElementTreeFace({
  chart,
  selectedMediaElementId,
  activeGroup,
  onSelectGroup,
  onSelectMediaElement,
  onShowProperties,
  onCreateMediaElement,
  onCreateFolder,
  canCreate,
  foldedGroups,
  onToggleGroup,
}: MediaElementTreeFaceProps): React.JSX.Element {
  return (
    <div className="line-element-tree line-element-tree--media">
      <div className="line-element-tree-list">
        <MediaElementSection
          chart={chart}
          selectedId={selectedMediaElementId}
          activeGroup={activeGroup}
          onSelectGroup={(group) => {
            onSelectGroup(group);
            onShowProperties();
          }}
          foldedGroups={foldedGroups}
          onToggleGroup={onToggleGroup}
          onSelect={(element: MediaElement) => {
            if (element.id) {
              onSelectMediaElement(element.id);
              onShowProperties();
            }
          }}
        />
      </div>
      <LineTreeFooter
        addLabel={t("editorPanels.mediaElement.add")}
        folderLabel={t("editorPanels.linePanel.addFolder")}
        onAddFolder={onCreateFolder}
        addDisabled={!canCreate}
        onAdd={onCreateMediaElement}
      />
    </div>
  );
}
