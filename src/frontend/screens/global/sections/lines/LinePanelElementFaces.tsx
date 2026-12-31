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
  folded: boolean;
  onToggleFold(): void;
  onSelectBlockArea?(areaKey: string): void;
  onShowProperties(): void;
  onCreateNoiseArea(): void;
}

/** Render the native noise-area list and its direct create action. */
export function NoiseElementTreeFace({
  chart,
  selectedBlockAreaKey,
  folded,
  onToggleFold,
  onSelectBlockArea,
  onShowProperties,
  onCreateNoiseArea,
}: NoiseElementTreeFaceProps): React.JSX.Element {
  return (
    <div className="line-element-tree line-element-tree--noise">
      <div className="line-element-tree-list">
        <NoiseAreaSection
          chart={chart}
          selectedBlockAreaKey={selectedBlockAreaKey}
          folded={folded}
          onToggleFold={onToggleFold}
          onSelectArea={(areaKey) => {
            onSelectBlockArea?.(areaKey);
            onShowProperties();
          }}
        />
      </div>
      <LineTreeFooter
        addLabel={t("editorPanels.noiseArea.add")}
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
  onSelectMediaElement(id: ChartObjectId): void;
  onShowProperties(): void;
  onCreateMediaElement(): void;
  canCreate: boolean;
}

/** Render the placed-media list and its direct create action. */
export function MediaElementTreeFace({
  chart,
  selectedMediaElementId,
  onSelectMediaElement,
  onShowProperties,
  onCreateMediaElement,
  canCreate,
}: MediaElementTreeFaceProps): React.JSX.Element {
  return (
    <div className="line-element-tree line-element-tree--media">
      <div className="line-element-tree-list">
        <MediaElementSection
          chart={chart}
          selectedId={selectedMediaElementId}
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
        addDisabled={!canCreate}
        onAdd={onCreateMediaElement}
      />
    </div>
  );
}
