/**
 * Property inspector for one native noise area (`blockAreaList` entry).
 *
 * Owns the metadata form, initial rectangle editors, stage-transform entry
 * action, embedded active-interval editor, and a read-only summary of the five
 * authored transform tracks and preserved advanced event fields. All mutations
 * flow through `blockAreaEdits.ts` so every edit records a single undo entry
 * and retains unknown fields untouched.
 */
import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import {
  BLOCK_AREA_EVENT_TRACKS,
  blockAreaBounds,
  isBlockAreaInverted,
  type BlockArea,
} from "../../../../../core/global/chart/noise/blockArea.ts";
import {
  formatNoiseAreaLabel,
  noiseAreaSwatchHex,
} from "../../../../../core/global/chart/noise/blockAreaTracks.ts";
import { compareBeats, type Beat } from "../../../../../core/global/chart/timing/beat.ts";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import {
  translateBlockArea,
  updateBlockAreaProps,
} from "../../../../../core/edit/noise/blockAreaEdits.ts";
import { openNoiseTransform } from "../../../../../core/edit/noise/noiseTransformSession.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Disclosure } from "../../../../../design/components/disclosure/Disclosure.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { ColorField } from "../../../../../design/components/input/ColorField.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Segmented } from "../../../../../design/components/segmented/Segmented.tsx";
import { getLanguage, t } from "../../../../../i18n/index.ts";
import { BeatField } from "../../../editor/inspector/beat/BeatField.tsx";
import { NoiseIntervalsEditor } from "./NoiseIntervalsEditor.tsx";

type NoiseAreaMode = "normal" | "invert";

interface AdvancedTrackStats {
  readonly moveX: number;
  readonly moveY: number;
  readonly rotate: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly anchor: number;
  readonly transform: number;
  readonly step: number;
  readonly hasAdvanced: boolean;
}

/** Props for {@link NoiseAreaInspector}. */
export interface NoiseAreaInspectorProps {
  session: EditorSession;
  area: BlockArea;
  areaIndex: number;
  areaKey: string;
  notify(message: string, kind?: string): void;
}

/** Round a finite number to three decimal places and normalize `-0` to `0`. */
function round3(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Compute corner points from center/size while preserving axis mirroring order. */
function buildRectCorners(
  area: BlockArea,
  centerX: number,
  centerY: number,
  width: number,
  height: number,
): Pick<BlockArea, "bottomLeft" | "topRight"> {
  const halfW = width / 2;
  const halfH = height / 2;
  const mirroredX = area.bottomLeft.x > area.topRight.x;
  const mirroredY = area.bottomLeft.y > area.topRight.y;
  return {
    bottomLeft: {
      x: round3(mirroredX ? centerX + halfW : centerX - halfW),
      y: round3(mirroredY ? centerY + halfH : centerY - halfH),
    },
    topRight: {
      x: round3(mirroredX ? centerX - halfW : centerX + halfW),
      y: round3(mirroredY ? centerY - halfH : centerY + halfH),
    },
  };
}

/** Count events per transform track and how many carry preserved advanced fields. */
function countAdvancedTrackStats(area: BlockArea): AdvancedTrackStats {
  const counts = {
    moveXEvents: 0,
    moveYEvents: 0,
    rotateEvents: 0,
    scaleXEvents: 0,
    scaleYEvents: 0,
  };
  let anchor = 0;
  let transform = 0;
  let step = 0;

  for (const trackName of BLOCK_AREA_EVENT_TRACKS) {
    const track = Array.isArray(area[trackName]) ? area[trackName] : [];
    counts[trackName] = track.length;
    for (const event of track) {
      if (event.anchor !== undefined) {
        anchor += 1;
      }
      if (event.transformStart !== undefined || event.transformEnd !== undefined) {
        transform += 1;
      }
      if (event.transformStep !== undefined) {
        step += 1;
      }
    }
  }

  return {
    moveX: counts.moveXEvents,
    moveY: counts.moveYEvents,
    rotate: counts.rotateEvents,
    scaleX: counts.scaleXEvents,
    scaleY: counts.scaleYEvents,
    anchor,
    transform,
    step,
    hasAdvanced: anchor > 0 || transform > 0 || step > 0,
  };
}

interface NoiseAreaNameFieldProps {
  value: string;
  placeholder: string;
  onCommit(trimmed: string): boolean;
}

/** Controlled draft input for the area name that commits on blur or non-IME Enter. */
function NoiseAreaNameField({
  value,
  placeholder,
  onCommit,
}: NoiseAreaNameFieldProps): JSX.Element {
  const [draft, setDraft] = useState(value);
  const focusedRef = useRef(false);
  const skipBlurCommitRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(value);
    }
  }, [value]);

  return (
    <FieldRow
      label={t("editorPanels.noiseArea.name")}
      layout="inline"
      density="compact"
      control={(id, describedBy) => (
        <Input
          id={id}
          type="text"
          textAlign="left"
          value={draft}
          placeholder={placeholder}
          aria-describedby={describedBy}
          onFocus={() => {
            focusedRef.current = true;
            skipBlurCommitRef.current = false;
          }}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              skipBlurCommitRef.current = true;
              setDraft(value);
              event.currentTarget.blur();
            }
          }}
          onBlur={() => {
            focusedRef.current = false;
            if (skipBlurCommitRef.current) {
              skipBlurCommitRef.current = false;
              return;
            }
            const trimmed = draft.trim();
            setDraft(trimmed);
            if (trimmed === value) {
              return;
            }
            if (!onCommit(trimmed)) {
              setDraft(value);
            }
          }}
        />
      )}
    />
  );
}

interface GeometryNumberFieldProps {
  label: string;
  value: number;
  min?: number;
  onCommit(next: number): boolean;
}

/** Compact numeric field with local draft editing, Escape cancel, and blur commit. */
function GeometryNumberField({
  label,
  value,
  min,
  onCommit,
}: GeometryNumberFieldProps): JSX.Element {
  const [draft, setDraft] = useState(() => String(value));
  const focusedRef = useRef(false);
  const skipBlurCommitRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(String(value));
    }
  }, [value]);

  return (
    <FieldRow
      className="noise-geometry-field"
      label={label}
      layout="block"
      density="compact"
      control={(id, describedBy) => (
        <Input
          id={id}
          type="number"
          step={1}
          min={min}
          value={draft}
          aria-describedby={describedBy}
          onFocus={() => {
            focusedRef.current = true;
            skipBlurCommitRef.current = false;
          }}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              skipBlurCommitRef.current = true;
              setDraft(String(value));
              event.currentTarget.blur();
            }
          }}
          onBlur={() => {
            focusedRef.current = false;
            if (skipBlurCommitRef.current) {
              skipBlurCommitRef.current = false;
              return;
            }
            const raw = draft.trim();
            const parsed = raw === "" ? Number.NaN : Number(raw);
            if (!Number.isFinite(parsed)) {
              setDraft(String(value));
              onCommit(Number.NaN);
              return;
            }
            const accepted = onCommit(parsed);
            setDraft(String(accepted ? round3(parsed) : value));
          }}
        />
      )}
    />
  );
}

/**
 * Render the property inspector for the currently selected noise area.
 *
 * Exposes a direct trigger to enter stage transform mode, core metadata and
 * initial-rectangle fields, the active-interval editor,
 * and a collapsible summary of track counts and preserved advanced fields.
 */
export function NoiseAreaInspector({
  session,
  area,
  areaIndex,
  areaKey,
  notify,
}: NoiseAreaInspectorProps): JSX.Element {
  const undoUpdateLabel = t("editorPanels.noiseArea.undo.update");
  const displayHex = noiseAreaSwatchHex(area.color);
  const hasCustomColor = area.color !== undefined && area.color !== null;
  const fallbackNoiseName =
    getLanguage() === "zh"
      ? t("editorPanels.noiseArea.groupTitle")
      : t("editorPanels.noiseArea.inspectorTitle");
  const inverted = isBlockAreaInverted(area);

  const bounds = blockAreaBounds(area);
  const centerX = round3(bounds.centerX);
  const centerY = round3(bounds.centerY);
  const width = round3(bounds.right - bounds.left);
  const height = round3(bounds.top - bounds.bottom);

  const trackStats = useMemo(() => countAdvancedTrackStats(area), [area]);

  const handleNameCommit = (trimmed: string): boolean => {
    const result = updateBlockAreaProps(
      session,
      areaKey,
      { Name: trimmed },
      { label: undoUpdateLabel },
    );
    if (!result.ok && result.error) {
      notify(result.error, "warning");
    }
    return result.ok;
  };

  const handleModeChange = (next: NoiseAreaMode) => {
    const nextInvert = next === "invert";
    if (inverted === nextInvert) {
      return;
    }
    const result = updateBlockAreaProps(
      session,
      areaKey,
      { isInvert: nextInvert },
      { label: undoUpdateLabel },
    );
    if (!result.ok && result.error) {
      notify(result.error, "warning");
    }
  };

  const handleColorChange = (nextHex: string) => {
    const upper = nextHex.toUpperCase();
    if (typeof area.color === "string" && area.color.toUpperCase() === upper) {
      return;
    }
    const result = updateBlockAreaProps(
      session,
      areaKey,
      { color: upper },
      { label: undoUpdateLabel },
    );
    if (!result.ok && result.error) {
      notify(result.error, "warning");
    }
  };

  const handleColorReset = () => {
    const result = updateBlockAreaProps(
      session,
      areaKey,
      { color: null },
      { label: undoUpdateLabel },
    );
    if (!result.ok && result.error) {
      notify(result.error, "warning");
    }
  };

  const handleAppearCommit = (next: Beat): boolean => {
    if (compareBeats(next, area.disappearTime) > 0) {
      notify(t("editorPanels.noiseArea.invalidLifetime"), "warning");
      return false;
    }
    if (compareBeats(next, area.appearTime) === 0) {
      return true;
    }
    const result = updateBlockAreaProps(
      session,
      areaKey,
      { appearTime: next },
      { label: undoUpdateLabel },
    );
    if (!result.ok && result.error) {
      notify(result.error, "warning");
    }
    return result.ok;
  };

  const handleDisappearCommit = (next: Beat): boolean => {
    if (compareBeats(next, area.appearTime) < 0) {
      notify(t("editorPanels.noiseArea.invalidLifetime"), "warning");
      return false;
    }
    if (compareBeats(next, area.disappearTime) === 0) {
      return true;
    }
    const result = updateBlockAreaProps(
      session,
      areaKey,
      { disappearTime: next },
      { label: undoUpdateLabel },
    );
    if (!result.ok && result.error) {
      notify(result.error, "warning");
    }
    return result.ok;
  };

  const handleGeometryCommit = (
    field: "posX" | "posY" | "width" | "height",
    nextValue: number,
  ): boolean => {
    if (!Number.isFinite(nextValue)) {
      notify(t("editorPanels.noiseArea.invalidNumber"), "warning");
      return false;
    }
    const rounded = round3(nextValue);
    if ((field === "width" || field === "height") && rounded <= 0) {
      notify(t("editorPanels.noiseArea.invalidSize"), "warning");
      return false;
    }
    if (field === "posX" || field === "posY") {
      const deltaX = field === "posX" ? rounded - bounds.centerX : 0;
      const deltaY = field === "posY" ? rounded - bounds.centerY : 0;
      if (deltaX === 0 && deltaY === 0) {
        return true;
      }
      const result = translateBlockArea(session, areaKey, deltaX, deltaY, {
        label: undoUpdateLabel,
      });
      if (!result.ok && result.error) {
        notify(result.error, "warning");
      }
      return result.ok;
    }

    const nextX = centerX;
    const nextY = centerY;
    const nextW = field === "width" ? rounded : width;
    const nextH = field === "height" ? rounded : height;
    if (nextX === centerX && nextY === centerY && nextW === width && nextH === height) {
      return true;
    }

    const corners = buildRectCorners(area, nextX, nextY, nextW, nextH);
    const result = updateBlockAreaProps(session, areaKey, corners, { label: undoUpdateLabel });
    if (!result.ok && result.error) {
      notify(result.error, "warning");
    }
    return result.ok;
  };

  return (
    <div className="noise-area-inspector">
      <div className="noise-inspector-header">
        <div className="noise-inspector-title-row">
          <h3 className="line-panel-section-title">{t("editorPanels.noiseArea.inspectorTitle")}</h3>
        </div>
        <Button
          type="button"
          variant="solid"
          block
          className="noise-inspector-stage-btn"
          onClick={() => openNoiseTransform(areaKey)}
        >
          <Icon name="maximize" size={14} />
          {t("editorPanels.noiseArea.editOnStage")}
        </Button>
      </div>

      <FieldRows className="noise-inspector-fields">
        <NoiseAreaNameField
          key={areaKey}
          value={area.Name ?? ""}
          placeholder={formatNoiseAreaLabel(null, areaIndex, {
            fallbackName: fallbackNoiseName,
          })}
          onCommit={handleNameCommit}
        />

        <FieldRow
          label={t("editorPanels.noiseArea.mode")}
          layout="inline"
          density="compact"
          control={
            <Segmented<NoiseAreaMode>
              className="is-block"
              ariaLabel={t("editorPanels.noiseArea.mode")}
              value={inverted ? "invert" : "normal"}
              options={[
                { value: "normal", label: t("editorPanels.noiseArea.modeNormal") },
                { value: "invert", label: t("editorPanels.noiseArea.modeInvert") },
              ]}
              onChange={handleModeChange}
            />
          }
        />

        <FieldRow
          label={t("editorPanels.noiseArea.color")}
          layout="inline"
          density="compact"
          control={(id, describedBy) => (
            <div className="noise-color-control">
              <ColorField
                id={id}
                describedBy={describedBy}
                value={displayHex}
                onChange={handleColorChange}
              />
              {hasCustomColor && (
                <IconButton
                  icon="undo"
                  size="small"
                  label={t("editorPanels.noiseArea.colorReset")}
                  onClick={handleColorReset}
                />
              )}
            </div>
          )}
        />

        <FieldRow
          label={t("editorPanels.noiseArea.appearTime")}
          layout="inline"
          density="compact"
          control={(id) => (
            <BeatField
              id={id}
              dataField="appearTime"
              value={area.appearTime}
              onCommit={handleAppearCommit}
            />
          )}
        />

        <FieldRow
          label={t("editorPanels.noiseArea.disappearTime")}
          layout="inline"
          density="compact"
          control={(id) => (
            <BeatField
              id={id}
              dataField="disappearTime"
              value={area.disappearTime}
              onCommit={handleDisappearCommit}
            />
          )}
        />
      </FieldRows>

      <section className="noise-geometry-section">
        <h3 className="line-panel-section-title">{t("editorPanels.noiseArea.geometryTitle")}</h3>
        <div className="noise-geometry-grid">
          <GeometryNumberField
            key={`${areaKey}:posX`}
            label={t("editorPanels.noiseArea.posX")}
            value={centerX}
            onCommit={(next) => handleGeometryCommit("posX", next)}
          />
          <GeometryNumberField
            key={`${areaKey}:posY`}
            label={t("editorPanels.noiseArea.posY")}
            value={centerY}
            onCommit={(next) => handleGeometryCommit("posY", next)}
          />
          <GeometryNumberField
            key={`${areaKey}:width`}
            label={t("editorPanels.noiseArea.width")}
            value={width}
            min={0.001}
            onCommit={(next) => handleGeometryCommit("width", next)}
          />
          <GeometryNumberField
            key={`${areaKey}:height`}
            label={t("editorPanels.noiseArea.height")}
            value={height}
            min={0.001}
            onCommit={(next) => handleGeometryCommit("height", next)}
          />
        </div>
      </section>

      <NoiseIntervalsEditor session={session} area={area} areaKey={areaKey} notify={notify} />

      <Disclosure
        className="noise-advanced-disclosure"
        summary={
          <>
            <span className="noise-advanced-summary-title">
              {t("editorPanels.noiseArea.advanced.title")}
            </span>
            {trackStats.hasAdvanced && (
              <span className="noise-advanced-badge">
                {t("editorPanels.noiseArea.advanced.preservedBadge")}
              </span>
            )}
          </>
        }
      >
        <div className="noise-advanced-body">
          <p className="noise-advanced-tracks">
            {t("editorPanels.noiseArea.advanced.tracksSummary", {
              moveX: trackStats.moveX,
              moveY: trackStats.moveY,
              rotate: trackStats.rotate,
              scaleX: trackStats.scaleX,
              scaleY: trackStats.scaleY,
            })}
          </p>
          <p className="noise-advanced-bounds">
            {t("editorPanels.noiseArea.advanced.rawBounds", {
              left: round3(area.bottomLeft.x),
              bottom: round3(area.bottomLeft.y),
              right: round3(area.topRight.x),
              top: round3(area.topRight.y),
            })}
          </p>
          {trackStats.hasAdvanced ? (
            <>
              <p className="noise-advanced-hint">
                {t("editorPanels.noiseArea.advanced.preservedHint")}
              </p>
              <p className="noise-advanced-count">
                {t("editorPanels.noiseArea.advanced.fieldCount", {
                  anchor: trackStats.anchor,
                  transform: trackStats.transform,
                  step: trackStats.step,
                })}
              </p>
            </>
          ) : (
            <p className="noise-advanced-hint">
              {t("editorPanels.noiseArea.advanced.noAdvancedFields")}
            </p>
          )}
        </div>
      </Disclosure>
    </div>
  );
}
