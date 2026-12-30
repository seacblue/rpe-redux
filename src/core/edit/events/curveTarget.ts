/**
 * Pure curve-generation target resolution shared by judge-line and native
 * noise-area authoring.
 *
 * Explicit expressions use the editor's line/noise selection grammar, while an
 * empty expression follows the current judge line or noise-area selection.
 */
import type { Chart } from "../../global/chart/chart.ts";
import { lineSelectionGroups, parseLineSelectionInput } from "../state/lineSelectionInput.ts";
import type { NoiseTimelineMode } from "../session/session.ts";

/** Resolved curve authoring target: one judge line, one/many native noise areas, or invalid input. */
export type ResolvedCurveTarget =
  | {
      readonly kind: "line";
      readonly lineIndex: number;
      readonly source: "auto" | "explicit";
      readonly invalid: false;
    }
  | {
      readonly kind: "noise";
      readonly areaIndices: readonly number[];
      readonly source: "auto" | "explicit";
      readonly invalid: false;
    }
  | {
      readonly kind: "invalid";
      readonly source: "auto" | "explicit";
      readonly invalid: true;
      readonly reason:
        | "syntax"
        | "outOfRange"
        | "mixed"
        | "missingNoise"
        | "missingLine"
        | "multiLineUnsupported"
        | "unselectedNoise";
    };

/** Inputs used to resolve the active curve target from session and draft state. */
export interface ResolveCurveTargetInput {
  readonly chart: Chart;
  readonly expression: string;
  readonly activeLineIndex: number;
  readonly noiseMode: NoiseTimelineMode;
  readonly selectedNoiseIndex: number | null;
  readonly multiLineNoiseIndices: readonly number[];
}

/** Resolve the current judge-line or native noise-area target(s) for curve generation. */
export function resolveCurveTarget(input: ResolveCurveTargetInput): ResolvedCurveTarget {
  const lines = input.chart.judgeLineList ?? [];
  const areas = input.chart.blockAreaList ?? [];
  const availableLines = lines.map((unused, index) => index);
  const availableNoise = areas.map((unused, index) => index);
  const trimmed = input.expression.trim();

  if (!trimmed) {
    if (input.noiseMode === "multi" && availableNoise.length > 0) {
      const filtered = input.multiLineNoiseIndices.filter(
        (index) => Number.isInteger(index) && index >= 0 && index < areas.length,
      );
      if (filtered.length > 0) {
        return { kind: "noise", areaIndices: filtered, source: "auto", invalid: false };
      }
      if (
        input.selectedNoiseIndex !== null &&
        input.selectedNoiseIndex >= 0 &&
        input.selectedNoiseIndex < areas.length
      ) {
        return {
          kind: "noise",
          areaIndices: [input.selectedNoiseIndex],
          source: "auto",
          invalid: false,
        };
      }
      return { kind: "invalid", source: "auto", invalid: true, reason: "unselectedNoise" };
    }
    if (
      input.noiseMode === "single" &&
      input.selectedNoiseIndex !== null &&
      input.selectedNoiseIndex >= 0 &&
      input.selectedNoiseIndex < areas.length
    ) {
      return {
        kind: "noise",
        areaIndices: [input.selectedNoiseIndex],
        source: "auto",
        invalid: false,
      };
    }
    const clampedLine =
      lines.length > 0 ? Math.max(0, Math.min(input.activeLineIndex, lines.length - 1)) : 0;
    return { kind: "line", lineIndex: clampedLine, source: "auto", invalid: false };
  }

  const parsed = parseLineSelectionInput(
    trimmed,
    availableLines,
    lineSelectionGroups(input.chart),
    availableNoise,
    { trackClamped: true },
  );
  if (!parsed) {
    if (trimmed.includes("#") && availableNoise.length === 0) {
      return { kind: "invalid", source: "explicit", invalid: true, reason: "missingNoise" };
    }
    if (!trimmed.includes("#") && availableLines.length === 0) {
      return { kind: "invalid", source: "explicit", invalid: true, reason: "missingLine" };
    }
    return { kind: "invalid", source: "explicit", invalid: true, reason: "syntax" };
  }
  if (parsed.clamped) {
    return { kind: "invalid", source: "explicit", invalid: true, reason: "outOfRange" };
  }
  if (parsed.lines.length > 0 && parsed.noiseIndices.length > 0) {
    return { kind: "invalid", source: "explicit", invalid: true, reason: "mixed" };
  }
  if (parsed.noiseIndices.length > 0) {
    return {
      kind: "noise",
      areaIndices: parsed.noiseIndices,
      source: "explicit",
      invalid: false,
    };
  }
  if (parsed.lines.length > 1 && parsed.current === undefined) {
    return { kind: "invalid", source: "explicit", invalid: true, reason: "multiLineUnsupported" };
  }
  const lineIndex = parsed.current ?? parsed.line;
  if (lineIndex < 0 || lineIndex >= lines.length) {
    return { kind: "invalid", source: "explicit", invalid: true, reason: "missingLine" };
  }
  return { kind: "line", lineIndex, source: "explicit", invalid: false };
}
