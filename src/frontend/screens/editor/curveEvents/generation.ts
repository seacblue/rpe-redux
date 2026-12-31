/**
 * Thin frontend adapter for curve trajectory generation.
 *
 * Samples the frontend vector path model (`CurvePathComponent`) and delegates
 * all event construction, rational-beat slicing, overlap handling, and chart
 * commits to `core/global/chart/trajectory/curvePathPieces.ts`,
 * `core/edit/events/curveEventCommit.ts`, and `core/edit/noise/noiseCurveCommit.ts`.
 */
import type { Chart } from "../../../../core/global/chart/chart.ts";
import { beatValue, toBeat, type Beat } from "../../../../core/global/chart/timing/beat.ts";
import {
  easedPathProgress,
  easedPathProgressInRange,
  easedSampleProgresses,
  isValidPathTRange,
  MAX_CURVE_CUT_INTERVALS,
  type TrackSpliceMode,
} from "../../../../core/global/chart/trajectory/curvePathPieces.ts";
import { commitJudgeLineCurveEvents } from "../../../../core/edit/events/curveEventCommit.ts";
import type { BlockAreaTarget } from "../../../../core/edit/noise/blockAreaIntervalEdits.ts";
import {
  commitNoiseCurveEvents,
  planNoiseCurveWrite,
  type CommitNoiseCurveResult,
  type NoiseCurveWritePlan,
} from "../../../../core/edit/noise/noiseCurveCommit.ts";
import type { EditorSession } from "../../../../core/edit/session/session.ts";
import { sampleComponentAt, type CurvePathComponent } from "./pathModel.ts";

export { easedPathProgress, easedPathProgressInRange, easedSampleProgresses, isValidPathTRange };

/** Inputs for one judge-line curve generation commit. */
export interface GenerateOptions {
  component: CurvePathComponent;
  startBeat: Beat | number;
  endBeat: Beat | number;
  layer: number;
  lineIndex?: number;
  /** Maximum beat distance between two sampled cut points. */
  cutStepBeats: number;
  /** Easing applied to the path parameter while events walk the curve. */
  tEasing: number;
  /** Normalized authored-path sub-range used by draw mode. */
  tStart?: number;
  tEnd?: number;
  /** Fit sampled values into eased event pieces when true. */
  fit: boolean;
  /** Allowed value error when fitting. */
  fitTolerance: number;
  replace: boolean;
}

/** Inputs for one native noise-area curve generation commit or dry-run plan. */
export interface GenerateNoiseOptions {
  readonly component: CurvePathComponent;
  readonly targets: readonly BlockAreaTarget[];
  readonly startBeat: Beat | number;
  readonly endBeat: Beat | number;
  /** Maximum beat distance between two sampled cut points. */
  readonly cutStepBeats: number;
  /** Easing applied to the path parameter while events walk the curve. */
  readonly tEasing: number;
  /** Normalized authored-path sub-range used by draw mode. */
  readonly tStart?: number;
  readonly tEnd?: number;
  /** Fit sampled values into eased event pieces when true. */
  readonly fit: boolean;
  /** Allowed value error when fitting. */
  readonly fitTolerance: number;
  /** Overlap policy for existing `moveXEvents`/`moveYEvents`; defaults to `"trim"`. */
  readonly spliceMode?: TrackSpliceMode;
  readonly label?: string;
}

/** The committed chart and the number of events it gained. */
export interface GenerateResult {
  chart: Chart;
  count: number;
}

/** Sample a vector path component across the cut intervals of `[startBeat, endBeat]`. */
function sampleComponentForRange(
  component: CurvePathComponent,
  startBeat: Beat | number,
  endBeat: Beat | number,
  cutStepBeats: number,
  tEasing: number,
  tStart = 0,
  tEnd = 1,
) {
  let start: Beat;
  let end: Beat;
  try {
    start = toBeat(startBeat);
    end = toBeat(endBeat);
  } catch {
    throw new Error("curve.range.invalid");
  }
  const span = beatValue(end) - beatValue(start);
  if (!(span > 0)) {
    throw new Error("curve.range.invalid");
  }
  if (!Number.isFinite(cutStepBeats) || cutStepBeats <= 0) {
    throw new Error("curve.cut.invalid");
  }
  if (!isValidPathTRange(tStart, tEnd)) {
    throw new Error("curve.tRange.invalid");
  }
  const intervals = Math.max(1, Math.ceil(span / cutStepBeats));
  if (intervals > MAX_CURVE_CUT_INTERVALS) {
    throw new Error("curve.cut.tooFine");
  }
  const points = sampleComponentAt(
    component,
    easedSampleProgresses(intervals, tEasing, tStart, tEnd),
  );
  if (points.length < 2) {
    throw new Error("curve.path.empty");
  }
  return { start, end, points };
}

/** Build and commit one path as ordinary judge-line moveX/moveY events. */
export function generateCurveEvents(
  session: EditorSession,
  options: GenerateOptions,
): GenerateResult {
  if (!session.editable) {
    throw new Error("curve.readonly");
  }
  if (options.layer < 0 || options.layer > 3) {
    throw new Error("curve.layer.invalid");
  }
  if (options.fit && (!Number.isFinite(options.fitTolerance) || options.fitTolerance <= 0)) {
    throw new Error("curve.fit.invalid");
  }
  const { start, end, points } = sampleComponentForRange(
    options.component,
    options.startBeat,
    options.endBeat,
    options.cutStepBeats,
    options.tEasing,
    options.tStart,
    options.tEnd,
  );
  const result = commitJudgeLineCurveEvents(session, {
    samples: points,
    startBeat: start,
    endBeat: end,
    layer: options.layer,
    lineIndex: options.lineIndex,
    fit: options.fit,
    fitTolerance: options.fitTolerance,
    replace: options.replace,
  });
  return { chart: result.chart, count: result.count };
}

/** Dry-run one native noise-area curve write for live budget and visibility hints. */
export function previewNoiseCurvePlan(
  chart: Chart,
  options: GenerateNoiseOptions,
): NoiseCurveWritePlan | null {
  try {
    const { start, end, points } = sampleComponentForRange(
      options.component,
      options.startBeat,
      options.endBeat,
      options.cutStepBeats,
      options.tEasing,
      options.tStart,
      options.tEnd,
    );
    return planNoiseCurveWrite(chart, {
      targets: options.targets,
      samples: points,
      startBeat: start,
      endBeat: end,
      fit: options.fit,
      fitTolerance: options.fitTolerance,
      spliceMode: options.spliceMode,
    });
  } catch {
    return null;
  }
}

/** Build and commit one path as `moveXEvents`/`moveYEvents` across native noise areas. */
export function generateNoiseCurveEvents(
  session: EditorSession,
  options: GenerateNoiseOptions,
): CommitNoiseCurveResult {
  if (!session.editable) {
    throw new Error("curve.readonly");
  }
  if (options.fit && (!Number.isFinite(options.fitTolerance) || options.fitTolerance <= 0)) {
    throw new Error("curve.fit.invalid");
  }
  const { start, end, points } = sampleComponentForRange(
    options.component,
    options.startBeat,
    options.endBeat,
    options.cutStepBeats,
    options.tEasing,
    options.tStart,
    options.tEnd,
  );
  return commitNoiseCurveEvents(session, {
    targets: options.targets,
    samples: points,
    startBeat: start,
    endBeat: end,
    fit: options.fit,
    fitTolerance: options.fitTolerance,
    spliceMode: options.spliceMode,
    label: options.label,
  });
}
