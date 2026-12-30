/** Core script compiler module.
 * Detached chart plan summaries and host-private offscreen preview frame capture.
 *
 * Computes structured per-family deltas (lines, notes, events: added, updated,
 * deleted, totalAfter) plus representative beat positions so users can inspect
 * both quantitative impact and rendered offscreen frames of a `RuntimePlan`
 * before committing it to the live chart.
 */

import type { Chart } from "../../global/chart/chart.ts";
import { isChartObjectId, type ChartObjectId } from "../../global/chart/identity.ts";
import { BLOCK_AREA_EVENT_TRACKS, type BlockArea } from "../../global/chart/noise/blockArea.ts";
import { beatValue, compareBeats, isBeat, type Beat } from "../../global/chart/timing/beat.ts";
import type {
  PreviewFrameFormat,
  PreviewFrameImage,
  PreviewFrameRequest,
} from "../../edit/preview/frame.ts";
import { normalizePreviewFrameRequest } from "../../edit/preview/frame.ts";
import { getPreviewApi } from "../../edit/preview/api.ts";
import type { ExtensionText } from "../i18n.ts";
import { ChartEntityIndex } from "./chartIndex.ts";
import type { RuntimePlan } from "./runtime.ts";

/** Added/updated/deleted/total counts for one chart entity family. */
export interface EntityDeltaStats {
  readonly added: number;
  readonly updated: number;
  readonly deleted: number;
  readonly totalAfter: number;
}

/** Quantitative diff summary and representative preview beats for one detached plan. */
export interface PlanPreviewSummary {
  readonly beforeFingerprint: string;
  readonly afterFingerprint: string;
  readonly changed: boolean;
  readonly affectedCount: number;
  readonly lines: EntityDeltaStats;
  readonly notes: EntityDeltaStats;
  readonly events: EntityDeltaStats;
  readonly blockAreas?: EntityDeltaStats;
  /** Up to three representative beats (earliest, middle, latest affected time) for offscreen preview. */
  readonly sampleBeats: readonly Beat[];
  readonly notices: readonly ExtensionText[];
}

/** Result shape accepted from `renderFrame` seams and the host-private preview renderer. */
type PlanPreviewFrameOutcome =
  | { readonly ok: true; readonly value: PreviewFrameImage }
  | { readonly ok: false; readonly error: { readonly message?: string } };

/** Options for rendering one or more offscreen preview frames of a detached plan. */
export interface PlanPreviewFrameOptions {
  /** Explicit beats to render; defaults to the plan's representative `sampleBeats`. */
  readonly beats?: readonly Beat[];
  /** Explicit seconds overrides; takes precedence over `beats` when supplied. */
  readonly seconds?: readonly number[];
  /** Maximum number of frames to capture when sampling automatically (default: 3). */
  readonly maxFrames?: number;
  readonly width?: number;
  readonly height?: number;
  readonly format?: PreviewFrameFormat;
  readonly quality?: number;
  /** Optional cancellation signal; aborting stops pending frame captures immediately. */
  readonly signal?: AbortSignal;
  /**
   * Optional concurrency key; starting a new render with the same key aborts any
   * earlier in-flight preview render for that key.
   */
  readonly concurrencyKey?: string;
  /** Optional renderer seam for tests; defaults to the connected host renderer. */
  readonly renderFrame?: (
    chart: Chart,
    request: PreviewFrameRequest,
    signal?: AbortSignal,
  ) => Promise<PlanPreviewFrameOutcome>;
}

/** Rendered preview bundle combining structural statistics with captured offscreen frames. */
export interface PlanPreviewResult {
  readonly summary: PlanPreviewSummary;
  readonly frames: readonly PreviewFrameImage[];
  readonly frameError?: string;
  /** True when the preview render was aborted by `signal` or superseded by a newer render. */
  readonly cancelled?: boolean;
}

const activePreviewControllers = new Map<string, AbortController>();

/** Race one async capture against an abort signal, detaching its listener on settle. */
function raceWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<{ readonly aborted: true } | { readonly aborted: false; readonly value: T }> {
  if (signal.aborted) {
    return Promise.resolve({ aborted: true });
  }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      resolve({ aborted: true });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve({ aborted: false, value });
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) {
          resolve({ aborted: true });
          return;
        }
        reject(error);
      },
    );
  });
}

/** Compute per-family delta stats by comparing `beforeIds`, `afterIds`, and touched ids. */
function familyDelta(
  beforeIds: ReadonlySet<ChartObjectId>,
  afterIds: ReadonlySet<ChartObjectId>,
  touched: ReadonlySet<ChartObjectId>,
): EntityDeltaStats {
  let added = 0;
  let updated = 0;
  let deleted = 0;
  for (const id of afterIds) {
    if (!beforeIds.has(id)) {
      added += 1;
    } else if (touched.has(id)) {
      updated += 1;
    }
  }
  for (const id of beforeIds) {
    if (!afterIds.has(id)) {
      deleted += 1;
    }
  }
  return Object.freeze({
    added,
    updated,
    deleted,
    totalAfter: afterIds.size,
  });
}

/** Pick up to `maxCount` evenly distributed representative beats from a sorted beat list. */
function pickSampleBeats(beats: readonly Beat[], maxCount = 3): readonly Beat[] {
  if (beats.length === 0) {
    return Object.freeze([[0, 0, 1] as Beat]);
  }
  const sorted = [...beats].sort(compareBeats);
  const unique: Beat[] = [];
  for (const beat of sorted) {
    const previous = unique.at(-1);
    if (!previous || compareBeats(previous, beat) !== 0) {
      unique.push(beat);
    }
  }
  if (unique.length <= maxCount) {
    return Object.freeze(unique.map((beat) => Object.freeze([...beat]) as Beat));
  }
  const last = unique.length - 1;
  const picks: Beat[] = [];
  for (let slot = 0; slot < maxCount; slot += 1) {
    const index = Math.round((slot * last) / Math.max(1, maxCount - 1));
    picks.push(Object.freeze([...unique[index]]) as Beat);
  }
  return Object.freeze(picks);
}

const SENTINEL_INFINITE_BEAT = 1_000_000;

/** Collect representative beats from one noise block area, skipping open-ended sentinel beats. */
function collectBlockAreaBeats(area: BlockArea, beats: Beat[]): void {
  const pushFinite = (value: unknown): void => {
    if (isBeat(value) && beatValue(value) < SENTINEL_INFINITE_BEAT) {
      beats.push(value);
    }
  };
  let foundDetailed = false;
  for (const interval of area.activeIntervals ?? []) {
    if (isBeat(interval?.startTime) && beatValue(interval.startTime) < SENTINEL_INFINITE_BEAT) {
      beats.push(interval.startTime);
      foundDetailed = true;
    }
    if (isBeat(interval?.endTime) && beatValue(interval.endTime) < SENTINEL_INFINITE_BEAT) {
      beats.push(interval.endTime);
      foundDetailed = true;
    }
  }
  for (const track of BLOCK_AREA_EVENT_TRACKS) {
    for (const event of area[track] ?? []) {
      if (isBeat(event?.startTime) && beatValue(event.startTime) < SENTINEL_INFINITE_BEAT) {
        beats.push(event.startTime);
        foundDetailed = true;
      }
      if (isBeat(event?.endTime) && beatValue(event.endTime) < SENTINEL_INFINITE_BEAT) {
        beats.push(event.endTime);
        foundDetailed = true;
      }
    }
  }
  if (!foundDetailed) {
    pushFinite(area.appearTime);
    pushFinite(area.disappearTime);
  }
}

/** Collect representative beats from every affected note, event, or noise area in `beforeChart` and `plan.chart`. */
function collectAffectedBeats(
  beforeChart: Chart,
  afterChart: Chart,
  beforeIndex: ChartEntityIndex,
  afterIndex: ChartEntityIndex,
  touched: ReadonlySet<ChartObjectId>,
): Beat[] {
  const beats: Beat[] = [];
  const collectFrom = (index: ChartEntityIndex, id: ChartObjectId): void => {
    const note = index.note(id);
    if (note && isBeat(note.note.startTime)) {
      beats.push(note.note.startTime);
      return;
    }
    const event = index.event(id);
    if (event && isBeat(event.event.startTime)) {
      beats.push(event.event.startTime);
    }
  };
  for (const id of touched) {
    if (afterIndex.hasId(id)) {
      collectFrom(afterIndex, id);
    } else if (beforeIndex.hasId(id)) {
      collectFrom(beforeIndex, id);
    }
  }
  const beforeAreas = new Map<string, BlockArea>();
  for (const area of beforeChart.blockAreaList ?? []) {
    if (isChartObjectId(area?.id)) {
      beforeAreas.set(area.id, area);
    }
  }
  const afterAreas = new Map<string, BlockArea>();
  for (const area of afterChart.blockAreaList ?? []) {
    if (isChartObjectId(area?.id)) {
      afterAreas.set(area.id, area);
    }
  }
  for (const id of touched) {
    const afterArea = afterAreas.get(id);
    if (afterArea) {
      collectBlockAreaBeats(afterArea, beats);
      continue;
    }
    const beforeArea = beforeAreas.get(id);
    if (beforeArea) {
      collectBlockAreaBeats(beforeArea, beats);
    }
  }
  return beats;
}

/**
 * Summarize a detached `RuntimePlan` against the chart snapshot it was planned
 * from, reporting per-family counts and representative preview beats.
 */
export function summarizeRuntimePlan(beforeChart: Chart, plan: RuntimePlan): PlanPreviewSummary {
  const beforeIndex = new ChartEntityIndex(beforeChart);
  const afterIndex = new ChartEntityIndex(plan.chart);
  const touched = new Set<ChartObjectId>([
    ...plan.affectedObjectIds,
    ...plan.changedObjectIds,
    ...(plan.createdObjectIds ?? []),
  ]);

  const lines = familyDelta(
    new Set(beforeIndex.ids("lines")),
    new Set(afterIndex.ids("lines")),
    touched,
  );
  const notes = familyDelta(
    new Set(beforeIndex.ids("notes")),
    new Set(afterIndex.ids("notes")),
    touched,
  );
  const events = familyDelta(
    new Set(beforeIndex.ids("events")),
    new Set(afterIndex.ids("events")),
    touched,
  );
  const beforeAreaIds = new Set<ChartObjectId>(
    (beforeChart.blockAreaList ?? [])
      .map((area) => area?.id)
      .filter((id): id is ChartObjectId => isChartObjectId(id)),
  );
  const afterAreaIds = new Set<ChartObjectId>(
    (plan.chart.blockAreaList ?? [])
      .map((area) => area?.id)
      .filter((id): id is ChartObjectId => isChartObjectId(id)),
  );
  const blockAreas = familyDelta(beforeAreaIds, afterAreaIds, touched);
  const sampleBeats = pickSampleBeats(
    collectAffectedBeats(beforeChart, plan.chart, beforeIndex, afterIndex, touched),
  );

  return Object.freeze({
    beforeFingerprint: plan.beforeFingerprint,
    afterFingerprint: plan.afterFingerprint,
    changed: plan.afterFingerprint !== plan.beforeFingerprint,
    affectedCount: plan.affectedObjectIds.length,
    lines,
    notes,
    events,
    ...(beforeAreaIds.size > 0 || afterAreaIds.size > 0 ? { blockAreas } : {}),
    sampleBeats,
    notices: plan.notices,
  });
}

/**
 * Render representative offscreen preview frames for a detached `RuntimePlan`
 * using the preview renderer without mutating the live chart or playback head.
 */
export async function renderPlanPreview(
  beforeChart: Chart,
  plan: RuntimePlan,
  options: PlanPreviewFrameOptions = {},
): Promise<PlanPreviewResult> {
  const summary = summarizeRuntimePlan(beforeChart, plan);
  const controller = new AbortController();
  const externalSignal = options.signal;
  const onExternalAbort = (): void => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  const key = options.concurrencyKey;
  if (key !== undefined) {
    activePreviewControllers.get(key)?.abort();
    activePreviewControllers.set(key, controller);
  }

  try {
    if (controller.signal.aborted) {
      return Object.freeze({
        summary,
        frames: Object.freeze([]),
        cancelled: true,
      });
    }
    const maxFrames = Math.max(1, Math.min(8, options.maxFrames ?? 3));
    const capture: (
      chart: Chart,
      request: PreviewFrameRequest,
      signal?: AbortSignal,
    ) => Promise<PlanPreviewFrameOutcome> =
      options.renderFrame ??
      (async (chart: Chart, request: PreviewFrameRequest) => {
        const host = getPreviewApi();
        if (!host?.frameForChart) {
          return {
            ok: false,
            error: { message: "Detached chart preview rendering is unavailable" },
          };
        }
        try {
          return {
            ok: true,
            value: await host.frameForChart(chart, normalizePreviewFrameRequest(request)),
          };
        } catch (error) {
          return {
            ok: false,
            error: { message: error instanceof Error ? error.message : String(error) },
          };
        }
      });

    const targets: PreviewFrameRequest[] =
      options.seconds && options.seconds.length > 0
        ? options.seconds.slice(0, maxFrames).map((seconds) => ({
            seconds,
            ...(options.width !== undefined ? { width: options.width } : {}),
            ...(options.height !== undefined ? { height: options.height } : {}),
            ...(options.format !== undefined ? { format: options.format } : {}),
            ...(options.quality !== undefined ? { quality: options.quality } : {}),
          }))
        : (options.beats && options.beats.length > 0 ? options.beats : summary.sampleBeats)
            .slice(0, maxFrames)
            .map((beat) => ({
              beat,
              ...(options.width !== undefined ? { width: options.width } : {}),
              ...(options.height !== undefined ? { height: options.height } : {}),
              ...(options.format !== undefined ? { format: options.format } : {}),
              ...(options.quality !== undefined ? { quality: options.quality } : {}),
            }));

    const frames: PreviewFrameImage[] = [];
    for (const request of targets) {
      if (controller.signal.aborted) {
        return Object.freeze({
          summary,
          frames: Object.freeze(frames),
          cancelled: true,
        });
      }
      const outcome = await raceWithAbort(
        capture(plan.chart, request, controller.signal),
        controller.signal,
      );
      if (outcome.aborted || controller.signal.aborted) {
        return Object.freeze({
          summary,
          frames: Object.freeze(frames),
          cancelled: true,
        });
      }
      const rendered = outcome.value;
      if (!rendered.ok) {
        return Object.freeze({
          summary,
          frames: Object.freeze(frames),
          frameError: rendered.error.message ?? "Preview frame capture failed",
        });
      }
      frames.push(rendered.value);
    }
    return Object.freeze({
      summary,
      frames: Object.freeze(frames),
    });
  } finally {
    externalSignal?.removeEventListener("abort", onExternalAbort);
    if (key !== undefined && activePreviewControllers.get(key) === controller) {
      activePreviewControllers.delete(key);
    }
  }
}
