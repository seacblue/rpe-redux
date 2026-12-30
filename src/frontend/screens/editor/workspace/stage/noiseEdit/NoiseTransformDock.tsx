/**
 * Floating top toolbar for the noise area stage transform overlay.
 *
 * It lets the user switch the active target noise area, choose whether drags edit
 * the current segment or insert a new keyframe, view or reset the preview zoom,
 * and exit transform mode. All state and actions are owned by the enclosing stage
 * overlay.
 */
import type { CSSProperties } from "react";
import type { NoiseTransformCommitMode } from "../../../../../../core/edit/noise/noiseTransformSession.ts";
import { Button } from "../../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../../design/components/button/IconButton.tsx";
import { Icon } from "../../../../../../design/components/icon/Icon.tsx";
import { Segmented } from "../../../../../../design/components/segmented/Segmented.tsx";
import { Select } from "../../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../../i18n/react.ts";

type SwatchStyle = CSSProperties & { "--noise-area-swatch"?: string };

/** Target noise area entry displayed in the dock selector. */
export interface NoiseTransformTargetOption {
  readonly key: string;
  readonly label: string;
  readonly swatchCss: string | null;
  readonly isInvert: boolean;
}

/** Props for {@link NoiseTransformDock}. */
export interface NoiseTransformDockProps {
  readonly targets: readonly NoiseTransformTargetOption[];
  readonly activeKey: string;
  readonly commitMode: NoiseTransformCommitMode;
  readonly zoomPercent: number;
  readonly onSelectTarget: (areaKey: string) => void;
  readonly onChangeCommitMode: (mode: NoiseTransformCommitMode) => void;
  readonly onResetView: () => void;
  readonly onExit: () => void;
}

/** Compact floating toolbar for controlling noise area stage transform mode. */
export function NoiseTransformDock({
  targets,
  activeKey,
  commitMode,
  zoomPercent,
  onSelectTarget,
  onChangeCommitMode,
  onResetView,
  onExit,
}: NoiseTransformDockProps) {
  const { t } = useTranslation();
  const activeTarget = targets.find((item) => item.key === activeKey);
  const swatchStyle: SwatchStyle | undefined = activeTarget?.swatchCss
    ? { "--noise-area-swatch": activeTarget.swatchCss }
    : undefined;

  return (
    <div
      className="noise-transform-dock"
      role="toolbar"
      aria-label={t("editorPanels.noiseTransform.dockLabel")}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div className="noise-transform-dock-target">
        <Select
          aria-label={t("editorPanels.noiseTransform.target")}
          value={activeKey}
          disabled={targets.length === 0}
          leading={<span className="noise-transform-dock-swatch" style={swatchStyle} />}
          onChange={(event) => onSelectTarget(event.currentTarget.value)}
        >
          {targets.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </Select>
      </div>
      <span className="noise-transform-dock-divider" aria-hidden="true" />
      <Segmented<NoiseTransformCommitMode>
        className="noise-transform-dock-mode"
        ariaLabel={t("editorPanels.noiseTransform.commitMode")}
        value={commitMode}
        options={[
          { value: "current", label: t("editorPanels.noiseTransform.modeCurrent") },
          { value: "keyframe", label: t("editorPanels.noiseTransform.modeKeyframe") },
        ]}
        onChange={onChangeCommitMode}
      />
      <span className="noise-transform-dock-divider" aria-hidden="true" />
      <div className="noise-transform-dock-zoom">
        <span className="noise-transform-dock-zoom-value">{Math.round(zoomPercent)}%</span>
        <IconButton
          icon="refresh"
          size="small"
          label={t("editorPanels.noiseTransform.resetZoom")}
          onClick={onResetView}
        />
      </div>
      <Button
        className="noise-transform-dock-exit"
        variant="solid"
        size="sm"
        density="compact"
        onClick={onExit}
      >
        <Icon name="check" size={14} />
        {t("editorPanels.noiseTransform.exit")}
      </Button>
    </div>
  );
}
