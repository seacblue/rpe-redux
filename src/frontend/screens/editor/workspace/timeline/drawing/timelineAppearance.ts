/**
 * Holds the timeline's draw-time appearance settings: note scale and opacity, bar
 * and event styling, curve thresholds, subdivision colors, and the skin.
 *
 * It is refreshed from editor display settings and owns no cursor, viewport, or
 * document state.
 */
import type { RpeSkin } from "../../../canvas/skin.ts";
import type { readEditorDisplaySettings } from "../../../../settings/editorDisplaySettings.ts";
import { DEFAULT_NOTE_OVERLAP_THRESHOLD } from "../../../../../../core/edit/timeline/noteOverlap.ts";

type AppearanceSettings = Pick<
  ReturnType<typeof readEditorDisplaySettings>["timeline"],
  | "noteScale"
  | "noteOpacity"
  | "multiLineNonCurrentOpacity"
  | "multiLineNoteLineNumbers"
  | "overlapThreshold"
  | "hoverGuidesEnabled"
  | "nearbyGuidesOnly"
  | "clipboardGhostEnabled"
  | "clipboardGhostOpacity"
  | "barWidth"
  | "barAlpha"
  | "playheadWidth"
  | "playheadColor"
  | "eventOpacity"
  | "eventBarWidth"
  | "eventValueFontSize"
  | "eventValueThreshold"
  | "eventCurveThreshold"
  | "eventCurvesEnabled"
  | "subdivisionColors"
  | "uniformSubdivisionAlpha"
  | "verticalGridColor"
  | "verticalGridCenterColor"
  | "gridHighlightColor"
>;

/** Drawing preferences only; no cursor, viewport or document caches. */
export class TimelineAppearance {
  noteScale = 1;
  noteOpacity?: number;
  multiLineNonCurrentOpacity?: number;
  multiLineNoteLineNumbers = true;
  overlapThreshold = DEFAULT_NOTE_OVERLAP_THRESHOLD;
  hoverGuidesEnabled = true;
  nearbyGuidesOnly = false;
  clipboardGhostEnabled = true;
  clipboardGhostOpacity = 0.2;
  skin: RpeSkin | null = null;
  barWidth?: number;
  barAlpha?: number;
  playheadWidth?: number;
  playheadColor?: string;
  eventOpacity?: number;
  eventBarWidth?: number;
  eventValueFontSize?: number;
  eventValueThreshold?: number;
  eventCurveThreshold?: number;
  eventCurvesEnabled?: boolean;
  subdivisionColors: readonly string[] = [];
  uniformSubdivisionAlpha = false;
  verticalGridColor = "#61640E";
  verticalGridCenterColor = "#9DA00B";
  gridHighlightColor = "#FFFFFF80";
  /**
   * Highlight every grid line while an offset pick is armed.
   *
   * Runtime-only state like `skin`: it is armed by the offset panel and cleared
   * when the pick ends, so `apply()` deliberately leaves it alone and a settings
   * change cannot cancel the pick.
   */
  alignHighlight = false;

  /** Copy the current timeline display settings into this instance. */
  apply(config: AppearanceSettings): void {
    this.noteScale = config.noteScale;
    this.noteOpacity = config.noteOpacity;
    this.multiLineNonCurrentOpacity = config.multiLineNonCurrentOpacity;
    this.multiLineNoteLineNumbers = config.multiLineNoteLineNumbers;
    this.overlapThreshold = config.overlapThreshold;
    this.hoverGuidesEnabled = config.hoverGuidesEnabled;
    this.nearbyGuidesOnly = config.nearbyGuidesOnly;
    this.clipboardGhostEnabled = config.clipboardGhostEnabled;
    this.clipboardGhostOpacity = config.clipboardGhostOpacity;
    this.barWidth = config.barWidth;
    this.barAlpha = config.barAlpha;
    this.playheadWidth = config.playheadWidth;
    this.playheadColor = config.playheadColor;
    this.eventOpacity = config.eventOpacity;
    this.eventBarWidth = config.eventBarWidth;
    this.eventValueFontSize = config.eventValueFontSize;
    this.eventValueThreshold = config.eventValueThreshold;
    this.eventCurveThreshold = config.eventCurveThreshold;
    this.eventCurvesEnabled = config.eventCurvesEnabled;
    this.subdivisionColors = config.subdivisionColors;
    this.uniformSubdivisionAlpha = config.uniformSubdivisionAlpha;
    this.verticalGridColor = config.verticalGridColor;
    this.verticalGridCenterColor = config.verticalGridCenterColor;
    this.gridHighlightColor = config.gridHighlightColor;
  }
}
