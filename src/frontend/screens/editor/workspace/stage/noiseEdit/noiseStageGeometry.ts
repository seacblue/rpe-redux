/**
 * Pure stage-projection, cursor, formatting, and scrub-range helpers for the
 * noise-area direct-manipulation overlay.
 */
import { blockAreaColor } from "../../../../../../core/global/chart/noise/blockAreaColor.ts";
import {
  sameNoiseTransformFrame,
  type NoiseTransformFrameSnapshot,
} from "../../../../../../core/edit/noise/noiseTransformFrame.ts";
import { resolveReadyFlashSeconds } from "../../../../../../core/global/chart/noise/readyFlash.ts";
import type {
  BlockArea,
  BlockAreaPoint,
} from "../../../../../../core/global/chart/noise/blockArea.ts";
import { beatValue, isBeat } from "../../../../../../core/global/chart/timing/beat.ts";
import type { TempoMap } from "../../../../../../core/global/chart/timing/tempo.ts";
import type { NoiseTransformHandle } from "../../../../../../core/edit/noise/noiseTransformMath.ts";
import type { NoiseStageScrubInterval } from "./NoiseStageScrub.tsx";
import { cursorForTransformResizeHandle } from "../../../transform/editorTransformGeometry.ts";

/** Resize handle subset around the noise-area bounding quad. */
export type NoiseResizeHandle = Exclude<NoiseTransformHandle, "move" | "rotate">;

/** Snapshot of one animation frame's projection, transport time, and draft version. */
export interface NoiseStageFrame extends NoiseTransformFrameSnapshot {
  readonly stageWidth: number;
  readonly stageHeight: number;
  readonly originX: number;
  readonly originY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotationAspect: number;
  readonly seconds: number;
  readonly beat: number;
  readonly playing: boolean;
}

/** Pre-computed bounds and interval spans consumed by `NoiseStageScrub`. */
export interface NoiseStageScrubData {
  readonly minBeat: number;
  readonly maxBeat: number;
  readonly appearBeat: number;
  readonly disappearBeat: number;
  readonly intervals: readonly NoiseStageScrubInterval[];
}

/** Ordered eight-handle list for corner and edge resize grips. */
export const NOISE_RESIZE_HANDLES: readonly NoiseResizeHandle[] = [
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
];

/** Corner handles that support proportional Shift-resize and square grip styling. */
export const NOISE_CORNER_HANDLE_SET: ReadonlySet<NoiseResizeHandle> = new Set([
  "nw",
  "ne",
  "se",
  "sw",
]);

const INFINITE_DISAPPEAR_THRESHOLD = 100_000;
const MINIMUM_SCRUB_BEATS = 16;

/** Convert an optional block-area theme colour into a CSS `rgb(...)` value. */
export function formatNoiseSwatchCss(color: unknown): string | null {
  const rgb = blockAreaColor(color);
  if (!rgb) {
    return null;
  }
  return `rgb(${Math.round(rgb[0] * 255)} ${Math.round(rgb[1] * 255)} ${Math.round(rgb[2] * 255)})`;
}

/** True when two animation frames carry the same stage projection and draft state. */
export function sameNoiseStageFrame(left: NoiseStageFrame | null, right: NoiseStageFrame): boolean {
  return sameNoiseTransformFrame(left, right);
}

/** Resolve the closest directional resize cursor for a rotated handle. */
export function cursorForNoiseResizeHandle(
  handle: NoiseResizeHandle,
  rotationDegrees: number,
): string {
  return cursorForTransformResizeHandle(handle, rotationDegrees);
}

/** Project one chart-space point into stage-local CSS pixels. */
export function noiseChartToScreen(point: BlockAreaPoint, frame: NoiseStageFrame): BlockAreaPoint {
  return {
    x: frame.originX + point.x * frame.scaleX,
    y: frame.originY - point.y * frame.scaleY,
  };
}

/** Project one stage-local CSS pixel point into chart coordinates. */
export function noiseScreenToChart(
  screenX: number,
  screenY: number,
  frame: NoiseStageFrame,
): BlockAreaPoint {
  return {
    x: frame.scaleX > 0 ? (screenX - frame.originX) / frame.scaleX : 0,
    y: frame.scaleY > 0 ? (frame.originY - screenY) / frame.scaleY : 0,
  };
}

/** Format a numeric HUD scalar without negative zero. */
export function formatNoiseMetric(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  const clean = Object.is(rounded, -0) ? 0 : rounded;
  return Number.isInteger(clean) ? String(clean) : clean.toFixed(1);
}

/** Safe beat-tuple reader that falls back when a tuple is malformed. */
function safeBeatNumber(beat: unknown, fallback: number): number {
  if (!isBeat(beat)) {
    return fallback;
  }
  try {
    const value = beatValue(beat);
    return Number.isFinite(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

/** Derive bottom scrub-bar bounds, lifetime band, and pre-flash interval spans. */
export function buildNoiseStageScrubData(
  area: BlockArea | null,
  tempo: TempoMap | null,
  audioDuration: number,
  chartDuration: number,
  currentBeat: number,
): NoiseStageScrubData {
  if (!area || !tempo) {
    return {
      minBeat: 0,
      maxBeat: MINIMUM_SCRUB_BEATS,
      appearBeat: 0,
      disappearBeat: MINIMUM_SCRUB_BEATS,
      intervals: [],
    };
  }
  const appearBeat = Math.max(0, safeBeatNumber(area.appearTime, 0));
  const rawDisappear = safeBeatNumber(area.disappearTime, INFINITE_DISAPPEAR_THRESHOLD);
  const finiteDisappear = rawDisappear < INFINITE_DISAPPEAR_THRESHOLD ? rawDisappear : null;

  let maxIntervalBeat = appearBeat;
  const intervals: NoiseStageScrubInterval[] = [];
  for (const interval of area.activeIntervals ?? []) {
    const startBeat = safeBeatNumber(interval.startTime, -1);
    const endBeat = safeBeatNumber(interval.endTime, -1);
    if (startBeat < 0 || endBeat < startBeat) {
      continue;
    }
    const leadSeconds = resolveReadyFlashSeconds(interval.readyFlash);
    let readyStartBeat = startBeat;
    if (leadSeconds > 0) {
      try {
        const startSeconds = tempo.seconds(interval.startTime);
        readyStartBeat = Math.max(appearBeat, tempo.beat(Math.max(0, startSeconds - leadSeconds)));
      } catch {
        readyStartBeat = startBeat;
      }
    }
    if (endBeat > maxIntervalBeat) {
      maxIntervalBeat = endBeat;
    }
    intervals.push({ startBeat, endBeat, readyStartBeat });
  }

  const endSeconds = Math.max(
    Number.isFinite(audioDuration) && audioDuration > 0 ? audioDuration : 0,
    Number.isFinite(chartDuration) && chartDuration > 0 ? chartDuration : 0,
  );
  let mediaMaxBeat = 0;
  if (endSeconds > 0) {
    try {
      mediaMaxBeat = tempo.beat(endSeconds);
    } catch {
      mediaMaxBeat = 0;
    }
  }
  const maxBeat = Math.max(
    MINIMUM_SCRUB_BEATS,
    mediaMaxBeat,
    maxIntervalBeat + 4,
    finiteDisappear !== null ? finiteDisappear + 2 : 0,
    currentBeat + 4,
  );
  return {
    minBeat: 0,
    maxBeat,
    appearBeat,
    disappearBeat: finiteDisappear ?? maxBeat,
    intervals,
  };
}
