/**
 * Owns the request, normalized spec, and result contracts for headless
 * structured frame-data sampling, along with strict validation, deep-freeze
 * projection, and RPE world-to-screen coordinate conversion.
 */
import { beatValue, isBeat, normalizeBeat, type Beat } from "../../global/chart/timing/beat.ts";
import type { LineEventValue } from "../../global/chart/chart.ts";
import { isRecord } from "../../utils/guards.ts";
import { inheritPreviewRequestOwner } from "./api.ts";

/** Canonical RPE logical stage width used for screen-space normalization. */
export const PREVIEW_FRAME_DATA_STAGE_WIDTH = 1350;

/** Canonical RPE logical stage height used for screen-space normalization. */
export const PREVIEW_FRAME_DATA_STAGE_HEIGHT = 900;

/** Default range sampling rate in frames per second. */
export const PREVIEW_FRAME_DATA_DEFAULT_FPS = 10;

/** Lowest accepted clamped sampling rate in frames per second. */
export const PREVIEW_FRAME_DATA_MIN_FPS = 1;

/** Highest accepted clamped sampling rate in frames per second. */
export const PREVIEW_FRAME_DATA_MAX_FPS = 60;

/** Default maximum number of frames emitted for one range request. */
export const PREVIEW_FRAME_DATA_DEFAULT_MAX_FRAMES = 60;

/** Hard upper bound on frames emitted for one range request. */
export const PREVIEW_FRAME_DATA_MAX_FRAMES = 240;

/** Smallest accepted explicit step in seconds to avoid degenerate duplicate samples. */
export const PREVIEW_FRAME_DATA_MIN_STEP_SECONDS = 1e-6;

/** Smallest accepted explicit step in beats, aligned with beat quantization (`1/10000`). */
export const PREVIEW_FRAME_DATA_MIN_STEP_BEATS = 1 / 10_000;

/** Hard upper bound on total emitted objects (lines + notes + events) per evaluation. */
export const PREVIEW_FRAME_DATA_MAX_OBJECTS = 50_000;

/** Supported data sections that may be included on each sampled frame. */
export const PREVIEW_FRAME_DATA_INCLUDES = ["lines", "notes", "events", "timing"] as const;

/** Sections emitted when the caller omits `include`. */
export const PREVIEW_FRAME_DATA_DEFAULT_INCLUDE = ["lines", "notes", "timing"] as const;

/** Section names accepted in `PreviewFrameDataRequest.include`. */
export type PreviewFrameDataInclude = (typeof PREVIEW_FRAME_DATA_INCLUDES)[number];

/** Event layer identity: numeric base layer `0..3` or `"extended"`. */
export type PreviewFrameDataEventLayer = number | "extended";

/** Detached event value returned in frame-data payloads. */
export type PreviewFrameDataEventValue = number | readonly number[] | string | null;

/** A two-dimensional point in world or normalized screen coordinates. */
export interface PreviewFrameDataPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Request contract for headless structured frame-data sampling.
 *
 * Supply either a single position (`seconds` or `beat`) or an inclusive range
 * (`fromSeconds`/`toSeconds` or `fromBeat`/`toBeat`). Range requests accept at
 * most one step control (`fps`, `stepSeconds`, or `stepBeats`) and default to
 * `fps: 10` capped at `maxFrames: 60` (hard cap `240`).
 */
export interface PreviewFrameDataRequest {
  /** Single-point chart time in seconds on the tempo map. */
  readonly seconds?: number;
  /** Single-point chart beat as a number or reduced `[whole, numerator, denominator]` triple. */
  readonly beat?: number | readonly number[];
  /** Inclusive range start in chart seconds. */
  readonly fromSeconds?: number;
  /** Inclusive range end in chart seconds. */
  readonly toSeconds?: number;
  /** Inclusive range start beat as a number or reduced triple. */
  readonly fromBeat?: number | readonly number[];
  /** Inclusive range end beat as a number or reduced triple. */
  readonly toBeat?: number | readonly number[];
  /** Range sampling rate in frames per second; clamped to `[1, 60]`, defaults to `10`. */
  readonly fps?: number;
  /** Explicit range step size in seconds; mutually exclusive with `fps` and `stepBeats`. */
  readonly stepSeconds?: number;
  /** Explicit range step size in beats (number or positive beat triple); mutually exclusive with `fps` and `stepSeconds`. */
  readonly stepBeats?: number | readonly number[];
  /** Maximum number of frames returned; defaults to `60`, capped at `240`. */
  readonly maxFrames?: number;
  /** When `true` (default), filter `lines` and `notes` to currently visible objects. */
  readonly visibleOnly?: boolean;
  /** Optional judge-line index filter; empty array matches no lines. */
  readonly lineIndices?: readonly number[];
  /** Optional stable judge-line id filter; empty array matches no lines. */
  readonly lineIds?: readonly string[];
  /** Per-frame sections to include; defaults to `["lines", "notes", "timing"]`. */
  readonly include?: readonly PreviewFrameDataInclude[];
  /** Optional uncommitted transaction preview id to evaluate instead of the live chart. */
  readonly previewId?: string;
}

/** Validated and normalized frame-data request passed to the evaluator. */
export interface PreviewFrameDataSpec {
  readonly mode: "single" | "range";
  readonly seconds: number | null;
  readonly beat: Beat | null;
  readonly fromSeconds: number | null;
  readonly toSeconds: number | null;
  readonly fromBeat: Beat | null;
  readonly toBeat: Beat | null;
  readonly fps: number | null;
  readonly stepSeconds: number | null;
  readonly stepBeats: number | null;
  /** Exact reduced beat triple when `stepBeats` was supplied as a beat tuple. */
  readonly stepBeat?: Beat;
  readonly maxFrames: number;
  readonly visibleOnly: boolean;
  readonly lineIndices?: readonly number[];
  readonly lineIds?: readonly string[];
  readonly include: readonly PreviewFrameDataInclude[];
  readonly previewId?: string;
}

/** Sampled judge-line state at one frame timestamp. */
export interface PreviewFrameDataLine {
  readonly id: string;
  readonly lineIndex: number;
  readonly name: string;
  readonly parentId: string | null;
  readonly x: number;
  readonly y: number;
  /** Horizontal position normalized to the canonical 1350x900 RPE stage (`0` left, `0.5` center, `1` right). */
  readonly screenX: number;
  /** Vertical position normalized to the canonical 1350x900 RPE stage (`0` top, `0.5` center, `1` bottom). */
  readonly screenY: number;
  /** Clockwise rotation in degrees. */
  readonly rotation: number;
  /** Sampled line opacity in RPE units (typically `0..255`; negative values also hide notes). */
  readonly alpha: number;
  /** Sum of active speed-event values across all base layers at this frame. */
  readonly speed: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly color: readonly number[];
  readonly text: string;
  readonly floor: number;
  readonly visible: boolean;
}

/** Sampled note state at one frame timestamp. */
export interface PreviewFrameDataNote {
  readonly id: string;
  readonly lineId: string;
  readonly lineIndex: number;
  readonly noteIndex: number;
  readonly type: number;
  readonly above: boolean;
  readonly isFake: boolean;
  readonly startSeconds: number;
  readonly endSeconds: number;
  /** Signed seconds until judgement (`startSeconds - frame.seconds`). */
  readonly deltaSeconds: number;
  readonly positionX: number;
  readonly worldHead: PreviewFrameDataPoint;
  readonly worldTail: PreviewFrameDataPoint;
  readonly screenHead: PreviewFrameDataPoint;
  readonly screenTail: PreviewFrameDataPoint;
  readonly alpha: number;
  readonly size: number;
  readonly visible: boolean;
}

/** One active event across base layers `0..3` or extended tracks evaluated at a frame timestamp. */
export interface PreviewFrameDataEvent {
  readonly id: string;
  readonly lineId: string;
  readonly lineIndex: number;
  readonly eventLayer: PreviewFrameDataEventLayer;
  readonly eventType: string;
  readonly eventIndex: number;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly startTime: Beat;
  readonly endTime: Beat;
  readonly start: PreviewFrameDataEventValue;
  readonly end: PreviewFrameDataEventValue;
  readonly value: PreviewFrameDataEventValue;
  readonly easingType: number;
  readonly easingLeft: number;
  readonly easingRight: number;
}

/** One sampled frame at a resolved chart timestamp. */
export interface PreviewFrameDataFrame {
  readonly seconds: number;
  readonly beat?: Beat;
  readonly beatValue?: number;
  readonly bpm?: number;
  readonly lines?: readonly PreviewFrameDataLine[];
  readonly notes?: readonly PreviewFrameDataNote[];
  readonly events?: readonly PreviewFrameDataEvent[];
}

/** Resolved sampling window and step metadata for one frame-data response. */
export interface PreviewFrameDataSampling {
  readonly fromSeconds: number;
  readonly toSeconds: number;
  readonly fps: number | null;
  readonly stepSeconds: number | null;
  readonly stepBeats: number | null;
  readonly maxFrames: number;
  readonly requestedFrames: number;
}

/** Canonical RPE viewport dimensions used to normalize screen coordinates. */
export interface PreviewFrameDataViewport {
  readonly width: 1350;
  readonly height: 900;
}

/** Structured frame-data payload returned by `preview.frameData` and the HTTP/MCP bridge. */
export interface PreviewFrameDataResult {
  readonly chartFingerprint: string;
  readonly viewport: PreviewFrameDataViewport;
  readonly mode: "single" | "range";
  readonly sampling: PreviewFrameDataSampling;
  readonly truncated: boolean;
  readonly visibleOnly: boolean;
  readonly include: readonly PreviewFrameDataInclude[];
  readonly frames: readonly PreviewFrameDataFrame[];
}

const normalizedSpecs = new WeakSet<PreviewFrameDataSpec>();
const frozenResults = new WeakSet<PreviewFrameDataResult>();
const INCLUDE_SET: ReadonlySet<string> = new Set(PREVIEW_FRAME_DATA_INCLUDES);
const BEAT_QUANTIZATION_DENOMINATOR = 10_000;

/** Throw a `RangeError` so public facades map malformed input to `invalid_request`. */
function invalid(message: string): never {
  throw new RangeError(message);
}

/** Return whether a value is explicitly present (not `undefined` or `null`). */
function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null;
}

/** Parse one finite numeric field with a clear error message. */
function parseFiniteNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    invalid(`${name} must be a finite number`);
  }
  return value === 0 ? 0 : value;
}

/** Normalize a validated beat triple, mapping safe-integer overflow to `RangeError`. */
function normalizeBeatOrThrow(value: readonly number[], name: string): Beat {
  try {
    return normalizeBeat(value);
  } catch {
    invalid(`${name} is outside the safe integer beat range`);
  }
}

/**
 * Convert a finite beat number into a reduced triple rounded to `1/10000`,
 * throwing `RangeError` when the value falls outside the safe integer range.
 */
export function beatFromFiniteNumber(value: number, name = "beat"): Beat {
  if (!Number.isFinite(value)) {
    invalid(`${name} must be a finite number or a reduced triple`);
  }
  const whole = Math.floor(value);
  const numerator = Math.round((value - whole) * BEAT_QUANTIZATION_DENOMINATOR);
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(numerator)) {
    invalid(`${name} is outside the safe integer beat range`);
  }
  return normalizeBeatOrThrow([whole, numerator, BEAT_QUANTIZATION_DENOMINATOR], name);
}

/** Parse one beat given as a finite number or reduced `[whole, numerator, denominator]` triple. */
function parseBeat(value: unknown, name: string): Beat {
  if (typeof value === "number") {
    return beatFromFiniteNumber(value, name);
  }
  if (Array.isArray(value) && isBeat(value)) {
    return normalizeBeatOrThrow(value, name);
  }
  invalid(`${name} must be a finite number or a reduced triple`);
}

/** Parse a positive step expressed in beats (finite number or positive beat triple). */
function parsePositiveBeatStep(value: unknown): { readonly value: number; readonly triple?: Beat } {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < PREVIEW_FRAME_DATA_MIN_STEP_BEATS) {
      invalid(
        `stepBeats must be at least ${PREVIEW_FRAME_DATA_MIN_STEP_BEATS} (finite number or positive beat triple)`,
      );
    }
    return { value };
  }
  if (Array.isArray(value) && isBeat(value)) {
    const triple = normalizeBeatOrThrow(value, "stepBeats");
    const numeric = beatValue(triple);
    if (!Number.isFinite(numeric) || numeric < PREVIEW_FRAME_DATA_MIN_STEP_BEATS) {
      invalid(
        `stepBeats must be at least ${PREVIEW_FRAME_DATA_MIN_STEP_BEATS} (finite number or positive beat triple)`,
      );
    }
    return { value: numeric, triple: Object.freeze([...triple]) as Beat };
  }
  invalid(
    `stepBeats must be at least ${PREVIEW_FRAME_DATA_MIN_STEP_BEATS} (finite number or positive beat triple)`,
  );
}

/** Parse optional `lineIndices` into a frozen deduplicated array of non-negative integers. */
function parseLineIndices(value: unknown): readonly number[] | undefined {
  if (!isPresent(value)) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    invalid("lineIndices must be an array of non-negative integers");
  }
  const unique = new Set<number>();
  for (const entry of value) {
    if (typeof entry !== "number" || !Number.isSafeInteger(entry) || entry < 0) {
      invalid("lineIndices must contain only non-negative integers");
    }
    unique.add(entry);
  }
  return Object.freeze([...unique].sort((left, right) => left - right));
}

/** Parse optional `lineIds` into a frozen deduplicated array of non-empty strings. */
function parseLineIds(value: unknown): readonly string[] | undefined {
  if (!isPresent(value)) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    invalid("lineIds must be an array of non-empty strings");
  }
  const unique = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string" || !entry.trim()) {
      invalid("lineIds must contain only non-empty strings");
    }
    unique.add(entry.trim());
  }
  return Object.freeze([...unique]);
}

/** Parse optional `include` into canonical section order with defaults applied. */
function parseInclude(value: unknown): readonly PreviewFrameDataInclude[] {
  if (!isPresent(value)) {
    return Object.freeze([...PREVIEW_FRAME_DATA_DEFAULT_INCLUDE]);
  }
  if (!Array.isArray(value) || value.length === 0) {
    invalid('include must be a non-empty array of "lines", "notes", "events", or "timing"');
  }
  const selected = new Set<PreviewFrameDataInclude>();
  for (const entry of value) {
    if (typeof entry !== "string" || !INCLUDE_SET.has(entry)) {
      invalid('include entries must be "lines", "notes", "events", or "timing"');
    }
    selected.add(entry as PreviewFrameDataInclude);
  }
  return Object.freeze(PREVIEW_FRAME_DATA_INCLUDES.filter((section) => selected.has(section)));
}

/** Copy and freeze an event value so callers never observe mutable chart arrays. */
export function frozenFrameDataEventValue(
  value: LineEventValue | PreviewFrameDataEventValue,
): PreviewFrameDataEventValue {
  return Array.isArray(value) ? Object.freeze([...value]) : value;
}

/**
 * Validate a frame-data request and apply canonical defaults and safety caps.
 *
 * Accepts either a single position (`seconds` or `beat`) or an inclusive range
 * (`fromSeconds`/`toSeconds` or `fromBeat`/`toBeat`). Throws `RangeError` for
 * malformed or contradictory inputs so public APIs report `invalid_request`.
 */
export function normalizePreviewFrameDataRequest(request: unknown): PreviewFrameDataSpec {
  if (isRecord(request) && normalizedSpecs.has(request as unknown as PreviewFrameDataSpec)) {
    return request as unknown as PreviewFrameDataSpec;
  }
  if (!isRecord(request)) {
    invalid("Preview frame data request must be an object");
  }

  const hasSeconds = isPresent(request.seconds);
  const hasBeat = isPresent(request.beat);
  const hasFromSeconds = isPresent(request.fromSeconds);
  const hasToSeconds = isPresent(request.toSeconds);
  const hasFromBeat = isPresent(request.fromBeat);
  const hasToBeat = isPresent(request.toBeat);

  const hasSingle = hasSeconds || hasBeat;
  const hasRangeSeconds = hasFromSeconds || hasToSeconds;
  const hasRangeBeat = hasFromBeat || hasToBeat;
  const hasRange = hasRangeSeconds || hasRangeBeat;

  if (hasSingle && hasRange) {
    invalid("Frame data request cannot combine single-point and range time selectors");
  }
  if (!hasSingle && !hasRange) {
    invalid(
      'Frame data request must specify "seconds", "beat", "fromSeconds"/"toSeconds", or "fromBeat"/"toBeat"',
    );
  }

  let seconds: number | null = null;
  let beat: Beat | null = null;
  let fromSeconds: number | null = null;
  let toSeconds: number | null = null;
  let fromBeat: Beat | null = null;
  let toBeat: Beat | null = null;

  if (hasSingle) {
    if (hasSeconds && hasBeat) {
      invalid('Single-point frame data request must specify only one of "seconds" or "beat"');
    }
    if (hasSeconds) {
      seconds = parseFiniteNumber(request.seconds, "seconds");
    } else {
      beat = parseBeat(request.beat, "beat");
    }
  } else {
    if (hasRangeSeconds && hasRangeBeat) {
      invalid('Range frame data request cannot combine "fromSeconds"/"toSeconds" with beats');
    }
    if (hasRangeSeconds) {
      if (!hasFromSeconds || !hasToSeconds) {
        invalid('Range frame data request requires both "fromSeconds" and "toSeconds"');
      }
      fromSeconds = parseFiniteNumber(request.fromSeconds, "fromSeconds");
      toSeconds = parseFiniteNumber(request.toSeconds, "toSeconds");
      if (toSeconds < fromSeconds) {
        invalid("toSeconds must be greater than or equal to fromSeconds");
      }
      if (!Number.isFinite(toSeconds - fromSeconds)) {
        invalid("Time range span must be finite");
      }
    } else {
      if (!hasFromBeat || !hasToBeat) {
        invalid('Range frame data request requires both "fromBeat" and "toBeat"');
      }
      fromBeat = parseBeat(request.fromBeat, "fromBeat");
      toBeat = parseBeat(request.toBeat, "toBeat");
      const beatSpan = beatValue(toBeat) - beatValue(fromBeat);
      if (beatSpan < 0) {
        invalid("toBeat must be greater than or equal to fromBeat");
      }
      if (!Number.isFinite(beatSpan)) {
        invalid("Beat range span must be finite");
      }
    }
  }

  const hasFps = isPresent(request.fps);
  const hasStepSeconds = isPresent(request.stepSeconds);
  const hasStepBeats = isPresent(request.stepBeats);
  if (Number(hasFps) + Number(hasStepSeconds) + Number(hasStepBeats) > 1) {
    invalid('Specify at most one of "fps", "stepSeconds", or "stepBeats"');
  }

  let parsedFps: number | null = null;
  let parsedStepSeconds: number | null = null;
  let parsedStepBeats: number | null = null;
  let parsedStepBeatTriple: Beat | undefined;
  if (hasFps) {
    const rawFps = parseFiniteNumber(request.fps, "fps");
    if (rawFps <= 0) {
      invalid("fps must be greater than 0");
    }
    parsedFps = Math.min(PREVIEW_FRAME_DATA_MAX_FPS, Math.max(PREVIEW_FRAME_DATA_MIN_FPS, rawFps));
  } else if (hasStepSeconds) {
    const rawStep = parseFiniteNumber(request.stepSeconds, "stepSeconds");
    if (rawStep < PREVIEW_FRAME_DATA_MIN_STEP_SECONDS) {
      invalid(`stepSeconds must be at least ${PREVIEW_FRAME_DATA_MIN_STEP_SECONDS}`);
    }
    parsedStepSeconds = rawStep;
  } else if (hasStepBeats) {
    const parsedStep = parsePositiveBeatStep(request.stepBeats);
    parsedStepBeats = parsedStep.value;
    parsedStepBeatTriple = parsedStep.triple;
  }

  const mode: "single" | "range" = hasSingle ? "single" : "range";
  const fps =
    mode === "range"
      ? parsedFps === null && parsedStepSeconds === null && parsedStepBeats === null
        ? PREVIEW_FRAME_DATA_DEFAULT_FPS
        : parsedFps
      : null;
  const stepSeconds = mode === "range" ? parsedStepSeconds : null;
  const stepBeats = mode === "range" ? parsedStepBeats : null;
  const stepBeat = mode === "range" ? parsedStepBeatTriple : undefined;

  let maxFrames = PREVIEW_FRAME_DATA_DEFAULT_MAX_FRAMES;
  if (isPresent(request.maxFrames)) {
    const rawMax = request.maxFrames;
    if (typeof rawMax !== "number" || !Number.isSafeInteger(rawMax) || rawMax < 1) {
      invalid("maxFrames must be a positive integer");
    }
    maxFrames = Math.min(rawMax, PREVIEW_FRAME_DATA_MAX_FRAMES);
  }

  let visibleOnly = true;
  if (isPresent(request.visibleOnly)) {
    if (typeof request.visibleOnly !== "boolean") {
      invalid("visibleOnly must be a boolean");
    }
    visibleOnly = request.visibleOnly;
  }

  const lineIndices = parseLineIndices(request.lineIndices);
  const lineIds = parseLineIds(request.lineIds);
  const include = parseInclude(request.include);

  let previewId: string | undefined;
  if (isPresent(request.previewId)) {
    if (typeof request.previewId !== "string" || !request.previewId.trim()) {
      invalid("previewId must be a non-empty string");
    }
    previewId = request.previewId.trim();
  }

  const spec: PreviewFrameDataSpec = Object.freeze({
    mode,
    seconds,
    beat: beat ? (Object.freeze([...beat]) as Beat) : null,
    fromSeconds,
    toSeconds,
    fromBeat: fromBeat ? (Object.freeze([...fromBeat]) as Beat) : null,
    toBeat: toBeat ? (Object.freeze([...toBeat]) as Beat) : null,
    fps,
    stepSeconds,
    stepBeats,
    ...(stepBeat !== undefined ? { stepBeat } : {}),
    maxFrames,
    visibleOnly,
    ...(lineIndices !== undefined ? { lineIndices } : {}),
    ...(lineIds !== undefined ? { lineIds } : {}),
    include,
    ...(previewId ? { previewId } : {}),
  });
  normalizedSpecs.add(spec);
  return inheritPreviewRequestOwner(request, spec);
}

/** Convert an RPE world point (`x` right, `y` up) into normalized 1350x900 screen coordinates (`(0,0)` top-left). */
export function worldToNormalizedScreen(point: PreviewFrameDataPoint): PreviewFrameDataPoint {
  return Object.freeze({
    x: point.x / PREVIEW_FRAME_DATA_STAGE_WIDTH + 0.5,
    y: 0.5 - point.y / PREVIEW_FRAME_DATA_STAGE_HEIGHT,
  });
}

/** Freeze a point object for detached facade returns. */
function frozenDataPoint(point: PreviewFrameDataPoint): PreviewFrameDataPoint {
  return Object.freeze({ x: point.x, y: point.y });
}

/** Mark one already deeply-frozen result so facade wrappers skip a redundant deep clone. */
export function markPreviewFrameDataResultFrozen(
  result: PreviewFrameDataResult,
): PreviewFrameDataResult {
  frozenResults.add(result);
  return result;
}

/** Deeply freeze a frame-data response so callers cannot mutate host-supplied objects. */
export function frozenPreviewFrameDataResult(
  result: PreviewFrameDataResult,
): PreviewFrameDataResult {
  if (frozenResults.has(result)) {
    return result;
  }
  const frozen = Object.freeze({
    ...result,
    viewport: Object.freeze({ width: result.viewport.width, height: result.viewport.height }),
    sampling: Object.freeze({ ...result.sampling }),
    include: Object.freeze([...result.include]),
    frames: Object.freeze(
      result.frames.map((frame) =>
        Object.freeze({
          ...frame,
          ...(frame.beat ? { beat: Object.freeze([...frame.beat]) as Beat } : {}),
          ...(frame.lines
            ? {
                lines: Object.freeze(
                  frame.lines.map((line) =>
                    Object.freeze({
                      ...line,
                      color: Object.freeze([...line.color]),
                    }),
                  ),
                ),
              }
            : {}),
          ...(frame.notes
            ? {
                notes: Object.freeze(
                  frame.notes.map((note) =>
                    Object.freeze({
                      ...note,
                      worldHead: frozenDataPoint(note.worldHead),
                      worldTail: frozenDataPoint(note.worldTail),
                      screenHead: frozenDataPoint(note.screenHead),
                      screenTail: frozenDataPoint(note.screenTail),
                    }),
                  ),
                ),
              }
            : {}),
          ...(frame.events
            ? {
                events: Object.freeze(
                  frame.events.map((event) =>
                    Object.freeze({
                      ...event,
                      startTime: Object.freeze([...event.startTime]) as Beat,
                      endTime: Object.freeze([...event.endTime]) as Beat,
                      start: frozenFrameDataEventValue(event.start),
                      end: frozenFrameDataEventValue(event.end),
                      value: frozenFrameDataEventValue(event.value),
                    }),
                  ),
                ),
              }
            : {}),
        }),
      ),
    ),
  });
  frozenResults.add(frozen);
  return frozen;
}
