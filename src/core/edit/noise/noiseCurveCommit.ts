/**
 * Dry-run planning and atomic single-undo batch commits for writing 2D curve
 * trajectories onto native `chart.blockAreaList` noise areas.
 *
 * Phase 1 targets `moveXEvents` and `moveYEvents` exclusively: both tracks are
 * chart-space coordinates shared identically by native and migrated unit-size
 * noise areas without touching `activeIntervals`, `appearTime`/`disappearTime`,
 * or anchored `rotate`/`scale` prefix matrices.
 */
import { t } from "../../../i18n/index.ts";
import type { Chart } from "../../global/chart/chart.ts";
import { assertEventTrackStructure } from "../../global/chart/chartValidation.ts";
import {
  createChartObjectId,
  isChartObjectId,
  type ChartObjectId,
} from "../../global/chart/identity.ts";
import type { BlockArea, BlockAreaEvent } from "../../global/chart/noise/blockArea.ts";
import {
  beatCopy,
  beatValue,
  compareBeats,
  isDenseBeat,
  toBeat,
  type Beat,
} from "../../global/chart/timing/beat.ts";
import { tryCreateTempoMap } from "../../global/chart/timing/tempo.ts";
import {
  buildCurveEventPieces,
  spliceTrackEvents,
  type CurveSamplePoint,
  type TrackSpliceMode,
} from "../../global/chart/trajectory/curvePathPieces.ts";
import { checkSessionCollaborationLocks } from "../session/collaborationLockSeam.ts";
import { parseNoiseSelectionKey, type EditorSession } from "../session/session.ts";
import type { BlockAreaTarget } from "./blockAreaIntervalEdits.ts";
import { resolveBlockAreaIndex } from "./blockAreaSelection.ts";

/** Hard ceiling on total generated events in one noise-curve batch commit. */
export const MAX_NOISE_CURVE_BATCH_EVENTS = 16_000;

/** Soft warning threshold for large multi-area curve commits. */
export const SOFT_WARN_NOISE_CURVE_BATCH_EVENTS = 4_000;

/** Maximum absolute coordinate accepted for generated noise positions. */
export const MAX_NOISE_CURVE_COORDINATE = 100_000;

/** Zero beat sentinel for non-negative validation. */
const ZERO_BEAT: Beat = [0, 0, 1];

/** Inputs accepted by {@link planNoiseCurveWrite}. */
export interface PlanNoiseCurveOptions {
  /** One or more target noise areas (indices, IDs, or `"index:<n>"` keys). */
  readonly targets: readonly BlockAreaTarget[];
  /** Sampled 2D chart coordinates (`x`, `y`) along the authored curve. */
  readonly samples: readonly CurveSamplePoint[];
  readonly startBeat: Beat | number;
  readonly endBeat: Beat | number;
  readonly fit: boolean;
  readonly fitTolerance: number;
  /** Overlap policy for existing `moveXEvents`/`moveYEvents`; defaults to `"trim"`. */
  readonly spliceMode?: TrackSpliceMode;
}

/** Inputs accepted by {@link commitNoiseCurveEvents}. */
export interface CommitNoiseCurveOptions extends PlanNoiseCurveOptions {
  readonly label?: string;
}

/** Side-effect-free validation, event budget, and visibility diagnostics for a noise curve write. */
export interface NoiseCurveWritePlan {
  readonly ok: boolean;
  readonly error?: string;
  readonly targetIndices: readonly number[];
  readonly startBeat: Beat;
  readonly endBeat: Beat;
  readonly eventsPerArea: number;
  readonly totalEvents: number;
  readonly softEventWarning: boolean;
  /** Target area indices whose `[appearTime, disappearTime]` does not cover `[startBeat, endBeat]`. */
  readonly outsideLifetimeAreas: readonly number[];
  /** Target area indices whose `activeIntervals` have zero overlap with `[startBeat, endBeat]`. */
  readonly inactiveSpanAreas: readonly number[];
  readonly clippedEvents: number;
  readonly replacedEvents: number;
  readonly templateX: readonly BlockAreaEvent[];
  readonly templateY: readonly BlockAreaEvent[];
}

/** Result returned by {@link commitNoiseCurveEvents}. */
export interface CommitNoiseCurveResult {
  readonly chart: Chart;
  readonly count: number;
  readonly areaCount: number;
  readonly plan: NoiseCurveWritePlan;
}

/** Build a failed plan carrying a canonical `curve.*` error code. */
function failedPlan(
  error: string,
  partial: Partial<NoiseCurveWritePlan> = {},
): NoiseCurveWritePlan {
  return {
    ok: false,
    error,
    targetIndices: partial.targetIndices ?? [],
    startBeat: partial.startBeat ?? [0, 0, 1],
    endBeat: partial.endBeat ?? [0, 0, 1],
    eventsPerArea: partial.eventsPerArea ?? 0,
    totalEvents: partial.totalEvents ?? 0,
    softEventWarning: partial.softEventWarning ?? false,
    outsideLifetimeAreas: partial.outsideLifetimeAreas ?? [],
    inactiveSpanAreas: partial.inactiveSpanAreas ?? [],
    clippedEvents: partial.clippedEvents ?? 0,
    replacedEvents: partial.replacedEvents ?? 0,
    templateX: [],
    templateY: [],
  };
}

/** Clone one template curve event with fresh beat copies and a unique `ChartObjectId`. */
function cloneTemplateEvent(template: BlockAreaEvent): BlockAreaEvent {
  return {
    ...template,
    id: createChartObjectId(),
    startTime: beatCopy(template.startTime),
    endTime: beatCopy(template.endTime),
    bezierPoints: template.bezierPoints ? [...template.bezierPoints] : [0, 0, 1, 1],
  };
}

/** True when `[startBeat, endBeat]` extends outside the area's authored lifetime. */
function isOutsideAreaLifetime(area: BlockArea, startBeat: Beat, endBeat: Beat): boolean {
  if (!isDenseBeat(area.appearTime) || !isDenseBeat(area.disappearTime)) {
    return false;
  }
  return (
    compareBeats(startBeat, area.appearTime) < 0 || compareBeats(endBeat, area.disappearTime) > 0
  );
}

/** True when `area.activeIntervals` has at least one positive overlap with `[startBeat, endBeat]`. */
function hasActiveIntervalOverlap(area: BlockArea, startBeat: Beat, endBeat: Beat): boolean {
  const intervals = area.activeIntervals;
  if (!Array.isArray(intervals) || intervals.length === 0) {
    return false;
  }
  for (const interval of intervals) {
    if (!interval || !isDenseBeat(interval.startTime) || !isDenseBeat(interval.endTime)) {
      continue;
    }
    if (compareBeats(interval.endTime, interval.startTime) <= 0) {
      continue;
    }
    if (
      compareBeats(interval.startTime, endBeat) < 0 &&
      compareBeats(interval.endTime, startBeat) > 0
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Inspect visibility coverage for target noise areas over `[startBeat, endBeat]`
 * without requiring sampled curve points.
 *
 * Useful for live inspector read-only warnings while the user edits range beats
 * or switches targets before drawing a complete path.
 */
export function inspectNoiseCurveVisibility(
  chart: Chart,
  targetIndices: readonly number[],
  startBeatInput: Beat | number,
  endBeatInput: Beat | number,
): {
  readonly outsideLifetimeAreas: readonly number[];
  readonly inactiveSpanAreas: readonly number[];
} {
  const areas = chart.blockAreaList;
  if (!Array.isArray(areas) || targetIndices.length === 0) {
    return { outsideLifetimeAreas: [], inactiveSpanAreas: [] };
  }
  let startBeat: Beat;
  let endBeat: Beat;
  try {
    startBeat = toBeat(startBeatInput);
    endBeat = toBeat(endBeatInput);
  } catch {
    return { outsideLifetimeAreas: [], inactiveSpanAreas: [] };
  }
  if (compareBeats(startBeat, ZERO_BEAT) < 0 || compareBeats(endBeat, startBeat) <= 0) {
    return { outsideLifetimeAreas: [], inactiveSpanAreas: [] };
  }
  const outsideLifetimeAreas: number[] = [];
  const inactiveSpanAreas: number[] = [];
  for (const index of targetIndices) {
    const area = areas[index];
    if (!area) {
      continue;
    }
    if (isOutsideAreaLifetime(area, startBeat, endBeat)) {
      outsideLifetimeAreas.push(index);
    }
    if (!hasActiveIntervalOverlap(area, startBeat, endBeat)) {
      inactiveSpanAreas.push(index);
    }
  }
  return { outsideLifetimeAreas, inactiveSpanAreas };
}

/**
 * Validate, sample-fit once, check event budgets, and compute visibility
 * diagnostics for writing 2D curve motion onto one or more native noise areas.
 *
 * Pure and side-effect-free: safe to call during live UI rendering or before commit.
 */
export function planNoiseCurveWrite(
  chart: Chart,
  options: PlanNoiseCurveOptions,
): NoiseCurveWritePlan {
  if (!Array.isArray(options.targets) || options.targets.length === 0) {
    return failedPlan("curve.noise.empty");
  }
  const areas = chart.blockAreaList;
  if (!Array.isArray(areas) || areas.length === 0) {
    return failedPlan("curve.noise.missing");
  }

  const targetIndices: number[] = [];
  const seen = new Set<number>();
  for (const target of options.targets) {
    const index = resolveBlockAreaIndex(chart, target);
    if (index < 0 || index >= areas.length) {
      return failedPlan("curve.noise.missing");
    }
    if (!seen.has(index)) {
      seen.add(index);
      targetIndices.push(index);
    }
  }

  let startBeat: Beat;
  let endBeat: Beat;
  try {
    startBeat = toBeat(options.startBeat);
    endBeat = toBeat(options.endBeat);
  } catch {
    return failedPlan("curve.range.invalid", { targetIndices });
  }
  if (compareBeats(startBeat, ZERO_BEAT) < 0) {
    return failedPlan("curve.range.negative", { targetIndices, startBeat, endBeat });
  }
  if (compareBeats(endBeat, startBeat) <= 0) {
    return failedPlan("curve.range.invalid", { targetIndices, startBeat, endBeat });
  }
  if (options.fit && (!Number.isFinite(options.fitTolerance) || options.fitTolerance <= 0)) {
    return failedPlan("curve.fit.invalid", { targetIndices, startBeat, endBeat });
  }
  if (!Array.isArray(options.samples) || options.samples.length < 2) {
    return failedPlan("curve.path.empty", { targetIndices, startBeat, endBeat });
  }

  const xValues: number[] = [];
  const yValues: number[] = [];
  for (const sample of options.samples) {
    if (
      !Number.isFinite(sample.x) ||
      !Number.isFinite(sample.y) ||
      Math.abs(sample.x) > MAX_NOISE_CURVE_COORDINATE ||
      Math.abs(sample.y) > MAX_NOISE_CURVE_COORDINATE
    ) {
      return failedPlan("curve.values.invalid", { targetIndices, startBeat, endBeat });
    }
    xValues.push(sample.x);
    yValues.push(sample.y);
  }

  const templateX = buildCurveEventPieces(xValues, startBeat, endBeat, {
    fit: options.fit,
    tolerance: options.fitTolerance,
  }) as BlockAreaEvent[];
  const templateY = buildCurveEventPieces(yValues, startBeat, endBeat, {
    fit: options.fit,
    tolerance: options.fitTolerance,
  }) as BlockAreaEvent[];

  const eventsPerArea = templateX.length + templateY.length;
  const totalEvents = eventsPerArea * targetIndices.length;
  const visibility = inspectNoiseCurveVisibility(chart, targetIndices, startBeat, endBeat);
  if (totalEvents > MAX_NOISE_CURVE_BATCH_EVENTS) {
    return failedPlan("curve.noise.tooManyEvents", {
      targetIndices,
      startBeat,
      endBeat,
      eventsPerArea,
      totalEvents,
      softEventWarning: true,
      outsideLifetimeAreas: visibility.outsideLifetimeAreas,
      inactiveSpanAreas: visibility.inactiveSpanAreas,
    });
  }

  const spliceMode: TrackSpliceMode = options.spliceMode ?? "trim";
  const tempo = spliceMode === "trim" ? (tryCreateTempoMap(chart.BPMList) ?? undefined) : undefined;
  let clippedEvents = 0;
  let replacedEvents = 0;

  try {
    for (const index of targetIndices) {
      const area = areas[index];
      const splicedX = spliceTrackEvents(area.moveXEvents, templateX, startBeat, endBeat, {
        mode: spliceMode,
        tempo,
      });
      const splicedY = spliceTrackEvents(area.moveYEvents, templateY, startBeat, endBeat, {
        mode: spliceMode,
        tempo,
      });
      clippedEvents += splicedX.clippedEvents + splicedY.clippedEvents;
      replacedEvents += splicedX.replacedEvents + splicedY.replacedEvents;
    }
  } catch (error) {
    const code = error instanceof Error ? error.message : "curve.range.occupied";
    return failedPlan(code, {
      targetIndices,
      startBeat,
      endBeat,
      eventsPerArea,
      totalEvents,
      softEventWarning: totalEvents > SOFT_WARN_NOISE_CURVE_BATCH_EVENTS,
      outsideLifetimeAreas: visibility.outsideLifetimeAreas,
      inactiveSpanAreas: visibility.inactiveSpanAreas,
    });
  }

  return {
    ok: true,
    targetIndices,
    startBeat,
    endBeat,
    eventsPerArea,
    totalEvents,
    softEventWarning: totalEvents > SOFT_WARN_NOISE_CURVE_BATCH_EVENTS,
    outsideLifetimeAreas: visibility.outsideLifetimeAreas,
    inactiveSpanAreas: visibility.inactiveSpanAreas,
    clippedEvents,
    replacedEvents,
    templateX,
    templateY,
  };
}

/**
 * Commit sampled 2D curve motion onto one or more native `blockAreaList` areas
 * in a single atomic undo step.
 *
 * Clones only touched areas (copy-on-write), assigns fresh unique
 * `ChartObjectId`s to every generated event across every target area, verifies
 * collaboration locks before committing, strips stale `moveXEvents`/`moveYEvents`
 * entries from `noiseSelection`, and never mutates `activeIntervals` or
 * lifetimes.
 */
export function commitNoiseCurveEvents(
  session: EditorSession,
  options: CommitNoiseCurveOptions,
): CommitNoiseCurveResult {
  if (!session.editable) {
    throw new Error("curve.readonly");
  }
  const plan = planNoiseCurveWrite(session.chart, options);
  if (!plan.ok) {
    throw new Error(plan.error ?? "curve.noise.invalid");
  }
  const areas = session.chart.blockAreaList;
  if (!Array.isArray(areas)) {
    throw new Error("curve.noise.missing");
  }

  const spliceMode: TrackSpliceMode = options.spliceMode ?? "trim";
  const tempo =
    spliceMode === "trim" ? (tryCreateTempoMap(session.chart.BPMList) ?? undefined) : undefined;
  const targetSet = new Set(plan.targetIndices);
  const affectedObjectIds: ChartObjectId[] = [];
  const nextAreas: BlockArea[] = areas.map((area, areaIndex) => {
    if (!targetSet.has(areaIndex)) {
      return area;
    }
    const areaId = isChartObjectId(area.id) ? area.id : createChartObjectId();
    affectedObjectIds.push(areaId);

    const incomingX = plan.templateX.map(cloneTemplateEvent);
    const incomingY = plan.templateY.map(cloneTemplateEvent);
    const splicedX = spliceTrackEvents(area.moveXEvents, incomingX, plan.startBeat, plan.endBeat, {
      mode: spliceMode,
      tempo,
    });
    const splicedY = spliceTrackEvents(area.moveYEvents, incomingY, plan.startBeat, plan.endBeat, {
      mode: spliceMode,
      tempo,
    });

    assertEventTrackStructure(
      splicedX.events,
      "moveXEvents",
      `blockAreaList[${areaIndex}].moveXEvents`,
    );
    assertEventTrackStructure(
      splicedY.events,
      "moveYEvents",
      `blockAreaList[${areaIndex}].moveYEvents`,
    );

    return {
      ...area,
      id: areaId,
      moveXEvents: splicedX.events,
      moveYEvents: splicedY.events,
    };
  });

  const nextChart: Chart = { ...session.chart, blockAreaList: nextAreas };
  const lockConflicts = checkSessionCollaborationLocks(
    session,
    session.chart,
    nextChart,
    affectedObjectIds,
  );
  if (lockConflicts.length > 0) {
    throw new Error("curve.locked");
  }

  const beforeSelection = session.selectionState();
  const survivingNoiseSelection = (beforeSelection.noiseSelection ?? []).filter((key) => {
    const parsed = parseNoiseSelectionKey(key);
    if (!parsed) {
      return false;
    }
    return !(
      parsed.kind === "event" &&
      targetSet.has(parsed.areaIndex) &&
      (parsed.track === "moveXEvents" || parsed.track === "moveYEvents")
    );
  });

  const afterSelection = {
    ...beforeSelection,
    focus: "events" as const,
    noiseSelection: survivingNoiseSelection,
  };

  const committed = session.commitChart(
    options.label ?? t("editorPanels.curvePreview.noise.commitGenerate"),
    nextChart,
    beforeSelection,
    { affectedObjectIds },
    {
      afterSelection,
      beatRange: {
        start: beatValue(plan.startBeat),
        end: beatValue(plan.endBeat),
      },
    },
  );
  if (!committed) {
    throw new Error("curve.readonly");
  }

  return {
    chart: nextChart,
    count: plan.totalEvents,
    areaCount: plan.targetIndices.length,
    plan,
  };
}
