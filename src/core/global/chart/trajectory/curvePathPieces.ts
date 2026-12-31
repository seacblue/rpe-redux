/**
 * Shared curve-path event generation and track-splicing primitives.
 *
 * Maps normalized progress through the chart's easing curves, divides rational
 * beat ranges with exact BigInt arithmetic so endpoints stay pinned, simplifies
 * sampled axes into standard RPE easings (`1..19`, never non-standard Bezier),
 * and splices generated tracks with reject, replace, or boundary-trim policies.
 */
import { createEvent, isHookedEvent, type JudgeLineEvent } from "../chart.ts";
import { createChartObjectId } from "../identity.ts";
import {
  beatCopy,
  beatFromBigFraction,
  beatValue,
  compareBeats,
  toBeat,
  type Beat,
} from "../timing/beat.ts";
import { EventTrack } from "../timing/events.ts";
import { tempoForBpmFactor, type TempoMap, type TempoSource } from "../timing/tempo.ts";
import { easing } from "../../../utils/easing.ts";
import { simplifyTrajectorySamples } from "./trajectorySimplify.ts";

/** Upper bound on sampled cut intervals for one generated path. */
export const MAX_CURVE_CUT_INTERVALS = 8192;

/** Overlap policy used by {@link spliceTrackEvents}. */
export type TrackSpliceMode = "reject" | "replace" | "trim";

/** Options accepted by {@link buildCurveEventPieces}. */
export interface CurveEventPieceOptions {
  /** Fit consecutive samples into standard RPE eased spans when true. */
  readonly fit: boolean;
  /** Maximum value error tolerated while fitting. */
  readonly tolerance: number;
}

/** One sampled 2D chart coordinate produced by a curve path or equation. */
export interface CurveSamplePoint {
  readonly x: number;
  readonly y: number;
}

/** Options accepted by {@link spliceTrackEvents}. */
export interface SpliceTrackEventsOptions {
  /** How overlapping existing events are handled; defaults to `"replace"`. */
  readonly mode?: TrackSpliceMode;
  /** Optional tempo map used to evaluate eased events when trimming at cut beats. */
  readonly tempo?: TempoMap;
  /** Optional line `bpmfactor` applied to the tempo used when evaluating judge-line trims. */
  readonly bpmFactor?: number;
}

/** Result of splicing generated events into an existing track. */
export interface SpliceTrackEventsResult<T extends JudgeLineEvent> {
  readonly events: T[];
  readonly clippedEvents: number;
  readonly replacedEvents: number;
}

/** Zero beat sentinel used for non-negative range checks. */
const ZERO_BEAT: Beat = [0, 0, 1];

/**
 * Map one raw `0..1` transport progress through the generation's t-easing.
 *
 * Preview markers and generated cuts share this function so live scrubbing
 * matches the exact curve position of each generated beat boundary. Overshooting
 * easings clamp to `[0, 1]`.
 */
export function easedPathProgress(progress: number, tEasing: number): number {
  const type = Number.isInteger(tEasing) && tEasing >= 1 && tEasing <= 29 ? tEasing : 1;
  const amount = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  return Math.min(1, Math.max(0, easing(amount, type)));
}

/** Return whether a path parameter range is finite, ordered, and normalized. */
export function isValidPathTRange(tStart: number, tEnd: number): boolean {
  return (
    Number.isFinite(tStart) && Number.isFinite(tEnd) && tStart >= 0 && tStart < tEnd && tEnd <= 1
  );
}

/** Map eased transport progress into a normalized sub-range of the authored path. */
export function easedPathProgressInRange(
  progress: number,
  tEasing: number,
  tStart = 0,
  tEnd = 1,
): number {
  if (!isValidPathTRange(tStart, tEnd)) {
    return easedPathProgress(progress, tEasing);
  }
  return tStart + (tEnd - tStart) * easedPathProgress(progress, tEasing);
}

/**
 * Compute normalized path positions for `count` evenly spaced beat intervals.
 *
 * Overshooting easings clamp to the endpoints so every sampled point remains
 * on the authored curve.
 */
export function easedSampleProgresses(
  count: number,
  tEasing: number,
  tStart = 0,
  tEnd = 1,
): number[] {
  const intervals = Number.isInteger(count) && count > 0 ? count : 1;
  return Array.from({ length: intervals + 1 }, (unused, index) =>
    easedPathProgressInRange(index / intervals, tEasing, tStart, tEnd),
  );
}

/**
 * Compute exact rational beat cut points from `startBeat` to `endBeat`.
 *
 * Uses BigInt rational arithmetic `start + (end - start) * index / count` with
 * exact endpoint pinning so `index === 0` equals `start` and `index === count`
 * equals `end`. Throws `"curve.range.tooPrecise"` if an intermediate denominator
 * cannot be represented with safe integers.
 */
export function rationalBeatAtStep(
  startBeat: Beat,
  endBeat: Beat,
  index: number,
  count: number,
): Beat {
  if (index <= 0) {
    return beatCopy(startBeat);
  }
  if (index >= count) {
    return beatCopy(endBeat);
  }
  const [sw, sn, sd] = startBeat.map(BigInt);
  const [ew, en, ed] = endBeat.map(BigInt);
  const commonDen = sd * ed;
  const startNum = (sw * sd + sn) * ed;
  const endNum = (ew * ed + en) * sd;
  const countBig = BigInt(count);
  const numerator = startNum * countBig + (endNum - startNum) * BigInt(index);
  const denominator = commonDen * countBig;
  try {
    return beatFromBigFraction(numerator, denominator);
  } catch {
    throw new Error("curve.range.tooPrecise");
  }
}

/** Normalize a curve beat input, mapping malformed tuples to the curve error contract. */
function parseCurveBeat(value: Beat | number): Beat {
  try {
    return toBeat(value);
  } catch {
    throw new Error("curve.range.invalid");
  }
}

/**
 * Convert one sampled numeric axis into standard RPE events over `[startBeat, endBeat]`.
 *
 * Produces ordinary events carrying full default fields (`easingType` in `1..19`,
 * `easingLeft: 0`, `easingRight: 1`, `bezier: 0`, `bezierPoints: [0, 0, 1, 1]`,
 * `linkgroup: 0`) and fresh `ChartObjectId`s. Never emits non-standard Bezier or
 * `anchor` metadata.
 */
export function buildCurveEventPieces(
  values: readonly number[],
  startBeat: Beat | number,
  endBeat: Beat | number,
  options: CurveEventPieceOptions,
): JudgeLineEvent[] {
  const count = values.length - 1;
  if (count < 1) {
    return [];
  }
  if (!values.every(Number.isFinite)) {
    throw new Error("curve.values.invalid");
  }
  const start = parseCurveBeat(startBeat);
  const end = parseCurveBeat(endBeat);
  if (compareBeats(start, ZERO_BEAT) < 0) {
    throw new Error("curve.range.negative");
  }
  if (compareBeats(end, start) <= 0) {
    throw new Error("curve.range.invalid");
  }
  if (options.fit && (!Number.isFinite(options.tolerance) || options.tolerance <= 0)) {
    throw new Error("curve.fit.invalid");
  }
  const pieces = options.fit
    ? simplifyTrajectorySamples(values, options.tolerance)
    : Array.from({ length: count }, (unused, index) => ({
        first: index,
        last: index + 1,
        easingType: 1,
      }));
  return pieces.map((piece) => {
    const pieceStart = rationalBeatAtStep(start, end, piece.first, count);
    const pieceEnd = rationalBeatAtStep(start, end, piece.last, count);
    const event = createEvent(values[piece.first], values[piece.last], pieceStart, pieceEnd);
    event.easingType = piece.easingType;
    return event;
  });
}

/** True when an event's beat span strictly intersects `(start, end)`. */
function strictlyOverlapsRange(event: JudgeLineEvent, start: Beat, end: Beat): boolean {
  return compareBeats(event.startTime, end) < 0 && compareBeats(event.endTime, start) > 0;
}

/** True when an existing event carries metadata that cannot be safely split by easing bounds. */
function isUnsplittableEvent(event: JudgeLineEvent): boolean {
  return (
    Boolean(event.bezier) ||
    Boolean(event.trajectory) ||
    typeof event.start !== "number" ||
    typeof event.end !== "number" ||
    !Number.isFinite(event.start) ||
    !Number.isFinite(event.end) ||
    "anchor" in event ||
    "transformStart" in event ||
    "transformEnd" in event ||
    "transformStep" in event
  );
}

/** Build one trimmed surviving half of an overlapping standard numeric event. */
function buildClippedSegment<T extends JudgeLineEvent>(
  original: T,
  clipStart: Beat,
  clipEnd: Beat,
  keepId: boolean,
  tempo: TempoSource | undefined,
): T {
  const startNum = Number(original.start);
  const endNum = Number(original.end);
  const constant = startNum === endNum || isHookedEvent(original);
  const nextBase: T = {
    ...structuredClone(original),
    ...(keepId ? {} : { id: createChartObjectId() }),
    startTime: beatCopy(clipStart),
    endTime: beatCopy(clipEnd),
  };
  if (constant) {
    return nextBase;
  }
  const left = typeof original.easingLeft === "number" ? original.easingLeft : 0;
  const right = typeof original.easingRight === "number" ? original.easingRight : 1;
  const easingSpan = right - left;

  if (tempo) {
    const origStartSec = tempo.seconds(original.startTime);
    const origEndSec = tempo.seconds(original.endTime);
    const totalSec = origEndSec - origStartSec;
    if (totalSec > 0) {
      const clipStartSec = tempo.seconds(clipStart);
      const clipEndSec = tempo.seconds(clipEnd);
      const track = new EventTrack([original], tempo);
      nextBase.start = Number(track.value(clipStartSec));
      nextBase.end = Number(track.value(clipEndSec));
      nextBase.easingLeft = left + (easingSpan * (clipStartSec - origStartSec)) / totalSec;
      nextBase.easingRight = left + (easingSpan * (clipEndSec - origStartSec)) / totalSec;
      return nextBase;
    }
  }

  const origStartBeat = beatValue(original.startTime);
  const origEndBeat = beatValue(original.endTime);
  const totalBeats = origEndBeat - origStartBeat;
  if (totalBeats > 0) {
    const fracStart = Math.max(0, Math.min(1, (beatValue(clipStart) - origStartBeat) / totalBeats));
    const fracEnd = Math.max(0, Math.min(1, (beatValue(clipEnd) - origStartBeat) / totalBeats));
    const type =
      typeof original.easingType === "number" &&
      Number.isInteger(original.easingType) &&
      original.easingType >= 1 &&
      original.easingType <= 29
        ? original.easingType
        : 1;
    const easeAt = (fraction: number): number => {
      const rawLeft = easing(left, type);
      const rawRight = easing(right, type);
      const raw = easing(left + easingSpan * fraction, type);
      const denom = rawRight - rawLeft;
      return Math.abs(denom) > 1e-12 ? (raw - rawLeft) / denom : fraction;
    };
    nextBase.start = startNum + (endNum - startNum) * easeAt(fracStart);
    nextBase.end = startNum + (endNum - startNum) * easeAt(fracEnd);
    nextBase.easingLeft = left + easingSpan * fracStart;
    nextBase.easingRight = left + easingSpan * fracEnd;
  }
  return nextBase;
}

/**
 * Splice `incoming` events into `existing` over `[startBeat, endBeat]` and keep
 * the track ordered by exact rational `startTime`.
 *
 * - `"reject"`: throws `"curve.range.occupied"` on any strict intersection.
 * - `"replace"`: removes strictly intersecting events while keeping events that
 *   only touch `startBeat` or `endBeat`.
 * - `"trim"`: clips surviving left/right portions of crossing standard events
 *   using exact rational cut beats and throws `"curve.range.unsplittable"` for
 *   crossing Bezier, trajectory, or anchored events that cannot be split safely.
 */
export function spliceTrackEvents<T extends JudgeLineEvent>(
  existing: readonly T[] | undefined,
  incoming: readonly T[],
  startBeat: Beat | number,
  endBeat: Beat | number,
  options: SpliceTrackEventsOptions = {},
): SpliceTrackEventsResult<T> {
  const mode: TrackSpliceMode = options.mode ?? "replace";
  const start = parseCurveBeat(startBeat);
  const end = parseCurveBeat(endBeat);
  const source = existing ?? [];
  const bpmFactor =
    typeof options.bpmFactor === "number" &&
    Number.isFinite(options.bpmFactor) &&
    options.bpmFactor > 0
      ? options.bpmFactor
      : 1;
  const clippingTempo =
    options.tempo && bpmFactor !== 1 ? tempoForBpmFactor(options.tempo, bpmFactor) : options.tempo;

  if (mode === "reject") {
    if (source.some((event) => strictlyOverlapsRange(event, start, end))) {
      throw new Error("curve.range.occupied");
    }
    const combined = [...source, ...incoming].sort((left, right) =>
      compareBeats(left.startTime, right.startTime),
    );
    return { events: combined, clippedEvents: 0, replacedEvents: 0 };
  }

  const survivors: T[] = [];
  let clippedEvents = 0;
  let replacedEvents = 0;

  for (const event of source) {
    if (!strictlyOverlapsRange(event, start, end)) {
      survivors.push(event);
      continue;
    }
    if (mode === "replace") {
      replacedEvents += 1;
      continue;
    }
    const hasLeft = compareBeats(event.startTime, start) < 0;
    const hasRight = compareBeats(event.endTime, end) > 0;
    if (!hasLeft && !hasRight) {
      replacedEvents += 1;
      continue;
    }
    if (isUnsplittableEvent(event)) {
      throw new Error("curve.range.unsplittable");
    }
    if (hasLeft) {
      survivors.push(buildClippedSegment(event, event.startTime, start, true, clippingTempo));
      clippedEvents += 1;
    }
    if (hasRight) {
      survivors.push(buildClippedSegment(event, end, event.endTime, !hasLeft, clippingTempo));
      clippedEvents += 1;
    }
  }

  const combined = [...survivors, ...incoming].sort((left, right) =>
    compareBeats(left.startTime, right.startTime),
  );
  return { events: combined, clippedEvents, replacedEvents };
}
