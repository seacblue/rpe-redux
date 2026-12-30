/**
 * Core commit helper for judge-line curve trajectory generation.
 *
 * Accepts pre-sampled 2D chart coordinates so core stays independent of any
 * frontend vector-path model, builds standard `moveXEvents` / `moveYEvents`
 * pieces through `curvePathPieces.ts`, and commits them in one undo step with
 * an explicit `beatRange`.
 */
import { t } from "../../../i18n/index.ts";
import type { Chart } from "../../global/chart/chart.ts";
import { isChartObjectId } from "../../global/chart/identity.ts";
import { beatValue, compareBeats, toBeat, type Beat } from "../../global/chart/timing/beat.ts";
import { tryCreateTempoMap } from "../../global/chart/timing/tempo.ts";
import {
  buildCurveEventPieces,
  spliceTrackEvents,
  type CurveSamplePoint,
  type TrackSpliceMode,
} from "../../global/chart/trajectory/curvePathPieces.ts";
import { checkSessionCollaborationLocks } from "../session/collaborationLockSeam.ts";
import type { EditorSession } from "../session/session.ts";

/** Inputs for committing sampled 2D curve points onto one judge-line event layer. */
export interface CommitJudgeLineCurveOptions {
  readonly samples: readonly CurveSamplePoint[];
  readonly startBeat: Beat | number;
  readonly endBeat: Beat | number;
  readonly layer: number;
  readonly lineIndex?: number;
  readonly fit: boolean;
  readonly fitTolerance: number;
  readonly replace: boolean;
  /** Optional overlap policy when `replace` is true; defaults to `"replace"`. */
  readonly spliceMode?: Exclude<TrackSpliceMode, "reject">;
  readonly label?: string;
}

/** Committed chart and total event count produced by {@link commitJudgeLineCurveEvents}. */
export interface CommitJudgeLineCurveResult {
  readonly chart: Chart;
  readonly count: number;
  readonly lineIndex: number;
}

const ZERO_BEAT: Beat = [0, 0, 1];

/**
 * Build and commit sampled 2D curve points as ordinary `moveXEvents`/`moveYEvents`
 * on one judge line. Throws `curve.*` error codes on invalid input or read-only sessions.
 */
export function commitJudgeLineCurveEvents(
  session: EditorSession,
  options: CommitJudgeLineCurveOptions,
): CommitJudgeLineCurveResult {
  if (!session.editable) {
    throw new Error("curve.readonly");
  }
  let startBeat: Beat;
  let endBeat: Beat;
  try {
    startBeat = toBeat(options.startBeat);
    endBeat = toBeat(options.endBeat);
  } catch {
    throw new Error("curve.range.invalid");
  }
  if (compareBeats(startBeat, ZERO_BEAT) < 0) {
    throw new Error("curve.range.invalid");
  }
  if (compareBeats(endBeat, startBeat) <= 0) {
    throw new Error("curve.range.invalid");
  }
  if (!Number.isInteger(options.layer) || options.layer < 0 || options.layer > 3) {
    throw new Error("curve.layer.invalid");
  }
  if (options.fit && (!Number.isFinite(options.fitTolerance) || options.fitTolerance <= 0)) {
    throw new Error("curve.fit.invalid");
  }
  if (options.samples.length < 2) {
    throw new Error("curve.path.empty");
  }
  const xValues = options.samples.map((entry) => entry.x);
  const yValues = options.samples.map((entry) => entry.y);
  if (!xValues.every(Number.isFinite) || !yValues.every(Number.isFinite)) {
    throw new Error("curve.values.invalid");
  }

  const chart = session.chart;
  const lineIndex = options.lineIndex ?? session.lineIndex;
  const lines = [...(chart.judgeLineList ?? [])];
  const line = lines[lineIndex];
  if (!line) {
    throw new Error("curve.line.missing");
  }

  const xEvents = buildCurveEventPieces(xValues, startBeat, endBeat, {
    fit: options.fit,
    tolerance: options.fitTolerance,
  });
  const yEvents = buildCurveEventPieces(yValues, startBeat, endBeat, {
    fit: options.fit,
    tolerance: options.fitTolerance,
  });

  const layers = [...(line.eventLayers ?? [])];
  while (layers.length <= options.layer) {
    layers.push({});
  }
  const existingLayer = layers[options.layer] ?? {};
  const mode: TrackSpliceMode = options.replace ? (options.spliceMode ?? "replace") : "reject";
  const tempo = mode === "trim" ? (tryCreateTempoMap(chart.BPMList) ?? undefined) : undefined;
  const bpmFactor = line.bpmfactor ?? 1;

  const splicedX = spliceTrackEvents(existingLayer.moveXEvents, xEvents, startBeat, endBeat, {
    mode,
    tempo,
    bpmFactor,
  });
  const splicedY = spliceTrackEvents(existingLayer.moveYEvents, yEvents, startBeat, endBeat, {
    mode,
    tempo,
    bpmFactor,
  });

  layers[options.layer] = {
    ...existingLayer,
    moveXEvents: splicedX.events,
    moveYEvents: splicedY.events,
  };
  lines[lineIndex] = { ...line, eventLayers: layers };
  const next: Chart = { ...chart, judgeLineList: lines };
  const beforeSelection = session.selectionState();
  const metadata = isChartObjectId(line.id) ? { affectedObjectIds: [line.id] } : {};
  const lockConflicts = checkSessionCollaborationLocks(
    session,
    chart,
    next,
    isChartObjectId(line.id) ? [line.id] : [],
  );
  if (lockConflicts.length > 0) {
    throw new Error("curve.locked");
  }
  const committed = session.commitChart(
    options.label ?? t("editorPanels.curvePreview.authoring.commitGenerate"),
    next,
    beforeSelection,
    metadata,
    {
      afterSelection: {
        ...beforeSelection,
        lineIndex,
        eventLayer: options.layer,
        focus: "events",
        selection: [],
        eventSelection: [],
      },
      beatRange: {
        start: beatValue(startBeat),
        end: beatValue(endBeat),
      },
    },
  );
  if (!committed) {
    throw new Error("curve.readonly");
  }
  return { chart: next, count: xEvents.length + yEvents.length, lineIndex };
}
