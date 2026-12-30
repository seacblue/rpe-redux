/**
 * Applies the curve trajectory preview's render filter to the live preview.
 *
 * Supports both judge-line isolation (`soloLine` + `focusLine`) and native
 * noise-area isolation (`soloNoiseIndices`) without miscolouring unrelated
 * judge lines or letting `soloLine` hide noise rendering.
 */
import type { Preview } from "../workspace/preview/scene/preview.ts";
import type { NoiseSoloIndices } from "../workspace/preview/render/noiseAreaRenderer.ts";

/** Highlight colour for the edited judge line. */
const CURVE_FOCUS_COLOR = [255, 64, 64] as const;

/** Sentinel hiding every judge line when isolating native noise areas only. */
const HIDE_ALL_JUDGE_LINES = -1;

/** Renderer line and noise filters for one curve session. */
export interface CurvePreviewLineTargets {
  readonly soloLine: number | null;
  readonly focusLine: number | null;
  readonly soloNoiseIndices?: NoiseSoloIndices;
}

/** Resolve solo/focus filters from the active curve target and isolation toggle. */
export function curvePreviewLineTargets(options: {
  readonly active: boolean;
  readonly previewLineOnly: boolean;
  readonly lineIndex: number;
  readonly noiseIndices?: readonly number[] | null;
}): CurvePreviewLineTargets {
  if (options.noiseIndices && options.noiseIndices.length > 0) {
    if (!options.active) {
      return { soloLine: null, focusLine: null, soloNoiseIndices: null };
    }
    return {
      soloLine: options.previewLineOnly ? HIDE_ALL_JUDGE_LINES : null,
      focusLine: null,
      soloNoiseIndices: options.previewLineOnly ? new Set(options.noiseIndices) : null,
    };
  }
  return {
    soloLine: options.active && options.previewLineOnly ? options.lineIndex : null,
    focusLine: options.active ? options.lineIndex : null,
  };
}

/**
 * Apply judge-line and noise-area isolation filters to `preview` and request
 * an immediate frame repaint.
 */
export function applyCurvePreviewLine(
  preview: Preview,
  options: {
    readonly soloLine: number | null;
    readonly focusLine: number | null;
    readonly soloNoiseIndices?: NoiseSoloIndices;
  },
): void {
  preview.soloLine = options.soloLine;
  preview.focusLine = options.focusLine;
  preview.soloNoiseIndices = options.soloNoiseIndices ?? null;
  if (options.focusLine !== null) {
    preview.focusLineColor = CURVE_FOCUS_COLOR;
  }
  preview.invalidateFrame();
  preview.invalidate?.();
}
