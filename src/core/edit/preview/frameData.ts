/**
 * Headless structured frame-data evaluator for single timestamps and time ranges.
 *
 * Reuses `SceneAdapter`, `TempoMap`, and `getPreviewTransactionChart` to sample
 * judge lines, notes, active events, and tempo readouts without touching the
 * live preview canvas or playback clock. Coordinates are reported in both RPE
 * world space and normalized 1350x900 viewport coordinates for multimodal and
 * automated chart inspection.
 */
import {
  lineParentIndex,
  type Chart,
  type JudgeLine,
  type JudgeLineEvent,
} from "../../global/chart/chart.ts";
import { noteIsAbove } from "../../global/chart/noteDirection.ts";
import { EVENT_TYPES, MAX_BASE_EVENT_LAYERS } from "../../global/chart/chartVocabulary.ts";
import { isNoiseLine } from "../../global/chart/noise/noiseLineSettings.ts";
import { noteIsFake } from "../../global/chart/optionalFeatures.ts";
import {
  addBeats,
  beatValue,
  isOrderedBeatRange,
  multiplyBeats,
  type Beat,
} from "../../global/chart/timing/beat.ts";
import { EventTrack } from "../../global/chart/timing/events.ts";
import { TempoMap } from "../../global/chart/timing/tempo.ts";
import {
  createMemorySceneAdapter,
  type SceneAdapter,
} from "../../global/chart/runtime/sceneAdapter.ts";
import type { LineState, NoteEntry, NoteState } from "../../global/chart/runtime/scene.ts";
import { upperBound } from "../../utils/search.ts";
import { chartFingerprint } from "../document/chartRevision.ts";
import { eventListAt, NOISE_ACTIVE_EVENTS, QUERYABLE_EVENT_TRACKS } from "../events/eventTracks.ts";
import type { EditorSession } from "../session/session.ts";
import { getPreviewTransactionChart } from "../transaction/preview.ts";
import { getPreviewRequestOwner } from "./api.ts";
import {
  beatFromFiniteNumber,
  frozenFrameDataEventValue,
  markPreviewFrameDataResultFrozen,
  normalizePreviewFrameDataRequest,
  PREVIEW_FRAME_DATA_DEFAULT_FPS,
  PREVIEW_FRAME_DATA_MAX_OBJECTS,
  PREVIEW_FRAME_DATA_STAGE_HEIGHT,
  PREVIEW_FRAME_DATA_STAGE_WIDTH,
  worldToNormalizedScreen,
  type PreviewFrameDataEvent,
  type PreviewFrameDataEventLayer,
  type PreviewFrameDataEventValue,
  type PreviewFrameDataFrame,
  type PreviewFrameDataLine,
  type PreviewFrameDataNote,
  type PreviewFrameDataPoint,
  type PreviewFrameDataRequest,
  type PreviewFrameDataResult,
  type PreviewFrameDataSpec,
  type PreviewFrameDataViewport,
} from "./frameDataContract.ts";

export {
  frozenPreviewFrameDataResult,
  normalizePreviewFrameDataRequest,
  PREVIEW_FRAME_DATA_DEFAULT_FPS,
  PREVIEW_FRAME_DATA_DEFAULT_INCLUDE,
  PREVIEW_FRAME_DATA_DEFAULT_MAX_FRAMES,
  PREVIEW_FRAME_DATA_INCLUDES,
  PREVIEW_FRAME_DATA_MAX_FPS,
  PREVIEW_FRAME_DATA_MAX_FRAMES,
  PREVIEW_FRAME_DATA_MAX_OBJECTS,
  PREVIEW_FRAME_DATA_MIN_FPS,
  PREVIEW_FRAME_DATA_MIN_STEP_BEATS,
  PREVIEW_FRAME_DATA_MIN_STEP_SECONDS,
  PREVIEW_FRAME_DATA_STAGE_HEIGHT,
  PREVIEW_FRAME_DATA_STAGE_WIDTH,
  worldToNormalizedScreen,
  type PreviewFrameDataEvent,
  type PreviewFrameDataEventLayer,
  type PreviewFrameDataEventValue,
  type PreviewFrameDataFrame,
  type PreviewFrameDataInclude,
  type PreviewFrameDataLine,
  type PreviewFrameDataNote,
  type PreviewFrameDataPoint,
  type PreviewFrameDataRequest,
  type PreviewFrameDataResult,
  type PreviewFrameDataSampling,
  type PreviewFrameDataSpec,
  type PreviewFrameDataViewport,
} from "./frameDataContract.ts";

/** Host seams needed to evaluate frame data headlessly. */
export interface EvaluatePreviewFrameDataOptions {
  readonly chart: Chart;
  /** Optional owning session used to isolate `previewId` lookups to the active document. */
  readonly session?: EditorSession | null;
  readonly tempo?: TempoMap;
  readonly scene?: SceneAdapter;
  readonly signal?: AbortSignal;
  /** Hard cap on total emitted objects across all frames; defaults to `PREVIEW_FRAME_DATA_MAX_OBJECTS`. */
  readonly maxTotalObjects?: number;
}

interface SampleTimestamp {
  readonly seconds: number;
  readonly beat: Beat;
  readonly beatNum: number;
}

interface BpmPoint {
  readonly seconds: number;
  readonly beat: number;
  readonly bpm: number;
}

interface PreparedEventRecord {
  /** Stable pre-sort order matching `(lineIndex, eventType, eventLayer, eventIndex)`. */
  readonly order: number;
  readonly id: string;
  readonly lineId: string;
  readonly lineIndex: number;
  readonly eventLayer: PreviewFrameDataEventLayer;
  readonly eventType: string;
  readonly eventIndex: number;
  readonly event: JudgeLineEvent;
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly startBeat: number;
  readonly endBeat: number;
  readonly startTime: Beat;
  readonly endTime: Beat;
  readonly start: PreviewFrameDataEventValue;
  readonly end: PreviewFrameDataEventValue;
  readonly easingType: number;
  readonly easingLeft: number;
  readonly easingRight: number;
}

const RANGE_EPSILON = 1e-9;
const ABORT_CHECK_INTERVAL = 256;
const BASE_TRACK_SET: ReadonlySet<string> = new Set(EVENT_TYPES);
const CANONICAL_VIEWPORT: PreviewFrameDataViewport = Object.freeze({
  width: PREVIEW_FRAME_DATA_STAGE_WIDTH,
  height: PREVIEW_FRAME_DATA_STAGE_HEIGHT,
});

/** Build a structured `too_large` error when a frame-data response exceeds the object cap. */
function createTooLargeError(maxTotalObjects: number): Error {
  return Object.assign(
    new RangeError(
      `Preview frame data exceeded the limit of ${maxTotalObjects} sampled objects; narrow the time range, line filter, or included sections`,
    ),
    { code: "too_large" },
  );
}

/** Build a standard `AbortError` when an evaluation signal is aborted. */
function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === "AbortError") {
    return reason;
  }
  const error = new Error(
    typeof reason === "string" && reason ? reason : "Preview frame data sampling was aborted",
  );
  error.name = "AbortError";
  return error;
}

/** Transform a note's local coordinates into RPE world space (positive-up Y). */
function noteWorldPoint(
  state: LineState,
  local: Pick<NoteState, "x" | "y">,
): PreviewFrameDataPoint {
  const angle = (state.rotation * Math.PI) / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return Object.freeze({
    x: state.x + local.x * cosine + local.y * sine,
    y: state.y - local.x * sine + local.y * cosine,
  });
}

/** Build a sorted BPM table aligned with `TempoMap` so authored BPM values stay exact. */
function buildBpmTable(chart: Chart, tempo: TempoMap): readonly BpmPoint[] {
  const entries = chart.BPMList ?? [];
  const sorted = entries
    .map((entry) => ({
      beat: beatValue(entry.startTime),
      bpm: entry.bpm,
    }))
    .sort((left, right) => left.beat - right.beat);
  return sorted.map((entry) => ({
    seconds: tempo.seconds(entry.beat),
    beat: entry.beat,
    bpm: entry.bpm,
  }));
}

/** Resolve the active BPM at chart time `seconds`. */
function bpmAtSeconds(points: readonly BpmPoint[], tempo: TempoMap, seconds: number): number {
  if (points.length > 0) {
    const index = Math.max(0, upperBound(points, seconds, (point) => point.seconds) - 1);
    return points[index].bpm;
  }
  const fallbackPoint =
    tempo.points[Math.max(0, upperBound(tempo.points, seconds, (entry) => entry.seconds) - 1)];
  return 60 / fallbackPoint.secondsPerBeat;
}

/** Compute a safe finite requested frame count for an inclusive uniform range. */
function requestedFrameCount(span: number, step: number): number {
  if (span <= 0) {
    return 1;
  }
  const steps = span / step;
  if (!Number.isFinite(steps)) {
    return Number.MAX_SAFE_INTEGER;
  }
  const raw = Math.floor(steps + RANGE_EPSILON) + 1;
  return Number.isFinite(raw) ? Math.min(raw, Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
}

/** Exact inclusive frame count for rational `[fromBeat, toBeat]` stepped by `stepBeat`. */
function rationalRequestedFrameCount(fromBeat: Beat, toBeat: Beat, stepBeat: Beat): number {
  const startNum = BigInt(fromBeat[0]) * BigInt(fromBeat[2]) + BigInt(fromBeat[1]);
  const startDen = BigInt(fromBeat[2]);
  const endNum = BigInt(toBeat[0]) * BigInt(toBeat[2]) + BigInt(toBeat[1]);
  const endDen = BigInt(toBeat[2]);
  const spanNum = endNum * startDen - startNum * endDen;
  if (spanNum <= 0n) {
    return 1;
  }
  const spanDen = startDen * endDen;
  const stepNum = BigInt(stepBeat[0]) * BigInt(stepBeat[2]) + BigInt(stepBeat[1]);
  const stepDen = BigInt(stepBeat[2]);
  const total = (spanNum * stepDen) / (spanDen * stepNum) + 1n;
  const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
  return total > maxSafe ? Number.MAX_SAFE_INTEGER : Number(total);
}

/** Compute the chronological timestamps to evaluate without allocating unbounded ranges. */
function resolveSampleTimestamps(
  spec: PreviewFrameDataSpec,
  tempo: TempoMap,
): {
  readonly samples: readonly SampleTimestamp[];
  readonly fromSeconds: number;
  readonly toSeconds: number;
  readonly requestedFrames: number;
} {
  if (spec.mode === "single") {
    const beat = spec.beat ?? beatFromFiniteNumber(tempo.beat(spec.seconds as number), "seconds");
    const seconds = spec.seconds ?? tempo.seconds(beat);
    const beatNum = spec.beat ? beatValue(beat) : tempo.beat(seconds);
    return {
      samples: [{ seconds, beat, beatNum }],
      fromSeconds: seconds,
      toSeconds: seconds,
      requestedFrames: 1,
    };
  }

  if (spec.stepBeats !== null) {
    const startBeat =
      spec.fromBeat !== null ? beatValue(spec.fromBeat) : tempo.beat(spec.fromSeconds as number);
    const endBeat =
      spec.toBeat !== null ? beatValue(spec.toBeat) : tempo.beat(spec.toSeconds as number);
    const fromSeconds = spec.fromSeconds ?? tempo.seconds(spec.fromBeat as Beat);
    const toSeconds = spec.toSeconds ?? tempo.seconds(spec.toBeat as Beat);
    const exactRational =
      spec.fromBeat !== null && spec.toBeat !== null && spec.stepBeat !== undefined;
    const requestedFrames = exactRational
      ? rationalRequestedFrameCount(spec.fromBeat, spec.toBeat, spec.stepBeat)
      : requestedFrameCount(Math.max(0, endBeat - startBeat), spec.stepBeats);
    const count = Math.min(requestedFrames, spec.maxFrames);
    const snapTolerance = Math.min(RANGE_EPSILON, spec.stepBeats * 1e-6);
    const samples: SampleTimestamp[] = [];
    for (let index = 0; index < count; index += 1) {
      if (exactRational) {
        let beat: Beat;
        let beatNum: number;
        try {
          beat =
            index === 0
              ? spec.fromBeat
              : addBeats(spec.fromBeat, multiplyBeats([index, 0, 1], spec.stepBeat));
          beatNum = beatValue(beat);
        } catch {
          const rawBeat = startBeat + index * spec.stepBeats;
          beatNum = rawBeat > endBeat || endBeat - rawBeat <= snapTolerance ? endBeat : rawBeat;
          beat = beatFromFiniteNumber(beatNum, "beat");
        }
        samples.push({
          seconds: tempo.seconds(beat),
          beat,
          beatNum,
        });
        continue;
      }
      const rawBeat = index === 0 ? startBeat : startBeat + index * spec.stepBeats;
      const beatNum = rawBeat > endBeat || endBeat - rawBeat <= snapTolerance ? endBeat : rawBeat;
      const beat = beatFromFiniteNumber(beatNum, "beat");
      samples.push({
        seconds: tempo.seconds(beatNum),
        beat,
        beatNum,
      });
    }
    return { samples, fromSeconds, toSeconds, requestedFrames };
  }

  const fromSeconds = spec.fromSeconds ?? tempo.seconds(spec.fromBeat as Beat);
  const toSeconds = spec.toSeconds ?? tempo.seconds(spec.toBeat as Beat);
  const span = Math.max(0, toSeconds - fromSeconds);
  const stepSeconds = spec.stepSeconds ?? 1 / (spec.fps ?? PREVIEW_FRAME_DATA_DEFAULT_FPS);
  const requestedFrames = requestedFrameCount(span, stepSeconds);
  const count = Math.min(requestedFrames, spec.maxFrames);
  const snapTolerance = Math.min(RANGE_EPSILON, stepSeconds * 1e-6);
  const samples: SampleTimestamp[] = [];
  for (let index = 0; index < count; index += 1) {
    const rawSeconds =
      index === 0
        ? fromSeconds
        : spec.fps !== null
          ? fromSeconds + index / spec.fps
          : fromSeconds + index * stepSeconds;
    const seconds =
      rawSeconds > toSeconds || toSeconds - rawSeconds <= snapTolerance ? toSeconds : rawSeconds;
    const beatNum = tempo.beat(seconds);
    samples.push({
      seconds,
      beat: beatFromFiniteNumber(beatNum, "seconds"),
      beatNum,
    });
  }
  return { samples, fromSeconds, toSeconds, requestedFrames };
}

/** Resolve the ascending judge-line indices matching optional `lineIndices` and `lineIds` filters. */
function resolveTargetLineIndices(chart: Chart, spec: PreviewFrameDataSpec): number[] {
  const lines = chart.judgeLineList ?? [];
  const indexFilter = spec.lineIndices ? new Set(spec.lineIndices) : null;
  const idFilter = spec.lineIds ? new Set(spec.lineIds) : null;
  const matched: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) {
      continue;
    }
    if (indexFilter && !indexFilter.has(index)) {
      continue;
    }
    if (idFilter) {
      const resolvedId = line.id ?? `line:${index}`;
      if (!idFilter.has(resolvedId)) {
        continue;
      }
    }
    matched.push(index);
  }
  return matched;
}

/** Resolve a judge line's parent id, or null when it is a root line or invalid parent reference. */
function parentIdOf(
  lines: readonly JudgeLine[],
  line: JudgeLine,
  lineIndex: number,
): string | null {
  const father = lineParentIndex(line.father);
  if (!Number.isInteger(father) || father < 0 || father >= lines.length || father === lineIndex) {
    return null;
  }
  const parent = lines[father];
  return parent ? (parent.id ?? `line:${father}`) : null;
}

/** Pre-resolve candidate event records for the filtered judge lines, sorted by start beat. */
function prepareEvents(
  chart: Chart,
  tempo: TempoMap,
  targetLineIndices: readonly number[],
  minBeat: number,
  maxBeat: number,
  signal?: AbortSignal,
): readonly PreparedEventRecord[] {
  const lines = chart.judgeLineList ?? [];
  const prepared: PreparedEventRecord[] = [];
  let scanned = 0;
  let order = 0;
  for (const lineIndex of targetLineIndices) {
    const line = lines[lineIndex];
    if (!line) {
      continue;
    }
    const lineId = line.id ?? `line:${lineIndex}`;
    const baseLayerCount = Math.min(
      MAX_BASE_EVENT_LAYERS,
      Math.max(line.eventLayers?.length ?? 0, 1),
    );
    for (const eventType of QUERYABLE_EVENT_TRACKS) {
      const isBaseTrack = BASE_TRACK_SET.has(eventType);
      const layers = isBaseTrack
        ? Array.from({ length: baseLayerCount }, (_unused, index) => index)
        : [0];
      for (const layerIndex of layers) {
        const events = eventListAt(
          { chart, lineIndex, eventLayer: layerIndex },
          lineIndex,
          eventType,
          layerIndex,
        );
        const eventLayer: PreviewFrameDataEventLayer =
          eventType === NOISE_ACTIVE_EVENTS || isBaseTrack ? layerIndex : "extended";
        for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
          scanned += 1;
          if ((scanned & (ABORT_CHECK_INTERVAL - 1)) === 0 && signal?.aborted) {
            throw createAbortError(signal);
          }
          const event = events[eventIndex];
          if (!event || !isOrderedBeatRange(event.startTime, event.endTime)) {
            continue;
          }
          const startBeat = beatValue(event.startTime);
          const endBeat = beatValue(event.endTime);
          if (endBeat < minBeat - RANGE_EPSILON || startBeat > maxBeat + RANGE_EPSILON) {
            continue;
          }
          const startTime = Object.freeze([
            event.startTime[0],
            event.startTime[1],
            event.startTime[2],
          ]) as Beat;
          const endTime = Object.freeze([
            event.endTime[0],
            event.endTime[1],
            event.endTime[2],
          ]) as Beat;
          prepared.push({
            order: order++,
            id: event.id ?? `line:${lineIndex}:event:${eventType}:${eventLayer}:${eventIndex}`,
            lineId,
            lineIndex,
            eventLayer,
            eventType,
            eventIndex,
            event,
            startSeconds: tempo.seconds(startTime),
            endSeconds: tempo.seconds(endTime),
            startBeat,
            endBeat,
            startTime,
            endTime,
            start: frozenFrameDataEventValue(event.start),
            end: frozenFrameDataEventValue(event.end),
            easingType: event.easingType ?? 1,
            easingLeft: event.easingLeft ?? 0,
            easingRight: event.easingRight ?? 1,
          });
        }
      }
    }
  }
  prepared.sort((left, right) => left.startBeat - right.startBeat || left.order - right.order);
  return prepared;
}

/** Whether a judge line is currently visible on stage. */
function isLineVisible(line: JudgeLine, state: LineState): boolean {
  return (
    !line.attachUI &&
    !isNoiseLine(line) &&
    state.alpha > 0 &&
    (state.color[3] ?? 1) > 0 &&
    state.scaleX !== 0 &&
    state.scaleY !== 0
  );
}

/** Build one frozen note record from its compiled entry and sampled local state. */
function buildNoteRecord(
  lineId: string,
  lineIndex: number,
  entry: NoteEntry,
  fallbackIndex: number,
  state: LineState,
  local: NoteState,
  seconds: number,
  visible: boolean,
): PreviewFrameDataNote {
  const note = entry.note;
  const noteIndex = entry.noteIndex ?? fallbackIndex;
  const isHold = Number(note.type) === 2;
  const worldHead = noteWorldPoint(state, local);
  const screenHead = worldToNormalizedScreen(worldHead);
  const tailY = Number.isFinite(local.tail) ? local.tail : local.y;
  const worldTail = isHold ? noteWorldPoint(state, { x: local.x, y: tailY }) : worldHead;
  const screenTail = isHold ? worldToNormalizedScreen(worldTail) : screenHead;
  return Object.freeze({
    id: note.id ?? `line:${lineIndex}:note:${noteIndex}`,
    lineId,
    lineIndex,
    noteIndex,
    type: note.type,
    above: noteIsAbove(note),
    isFake: noteIsFake(note),
    startSeconds: entry.start,
    endSeconds: entry.end,
    deltaSeconds: entry.start - seconds,
    positionX: note.positionX ?? 0,
    worldHead,
    worldTail,
    screenHead,
    screenTail,
    alpha: local.alpha,
    size: local.size,
    visible,
  });
}

/**
 * Evaluate structured frame data headlessly for a single timestamp or range.
 *
 * When `previewId` is set, resolves the detached uncommitted preview chart via
 * `getPreviewTransactionChart` and evaluates it on a fresh `SceneAdapter` so
 * live scene caches are never disturbed.
 */
export function evaluatePreviewFrameData(
  request: PreviewFrameDataRequest | PreviewFrameDataSpec,
  options: EvaluatePreviewFrameDataOptions,
): PreviewFrameDataResult {
  const { signal } = options;
  if (signal?.aborted) {
    throw createAbortError(signal);
  }
  const maxTotalObjects =
    typeof options.maxTotalObjects === "number" &&
    Number.isFinite(options.maxTotalObjects) &&
    options.maxTotalObjects >= 1
      ? Math.floor(options.maxTotalObjects)
      : PREVIEW_FRAME_DATA_MAX_OBJECTS;
  const spec = normalizePreviewFrameDataRequest(request);
  const requestOwner = getPreviewRequestOwner(spec) ?? getPreviewRequestOwner(request);

  let chart: Chart;
  let tempo: TempoMap;
  let scene: SceneAdapter | null = null;
  if (spec.previewId !== undefined) {
    const previewChart = getPreviewTransactionChart(spec.previewId, {
      ...(options.session !== undefined ? { session: options.session } : {}),
      owner: requestOwner,
    });
    if (!previewChart) {
      throw new RangeError("Unknown or expired previewId");
    }
    chart = previewChart;
    tempo = new TempoMap(chart.BPMList);
  } else {
    chart = options.chart;
    tempo = options.tempo ?? new TempoMap(chart.BPMList);
  }

  const includeLines = spec.include.includes("lines");
  const includeNotes = spec.include.includes("notes");
  const includeEvents = spec.include.includes("events");
  const includeTiming = spec.include.includes("timing");

  const { samples, fromSeconds, toSeconds, requestedFrames } = resolveSampleTimestamps(spec, tempo);
  const bpmTable = includeTiming ? buildBpmTable(chart, tempo) : [];
  const targetLineIndices =
    includeLines || includeNotes || includeEvents ? resolveTargetLineIndices(chart, spec) : [];
  const minSampleBeat = samples.length > 0 ? samples[0].beatNum : 0;
  const maxSampleBeat = samples.length > 0 ? samples[samples.length - 1].beatNum : 0;
  const preparedEvents = includeEvents
    ? prepareEvents(chart, tempo, targetLineIndices, minSampleBeat, maxSampleBeat, signal)
    : [];
  const eventSampler = includeEvents ? new EventTrack<JudgeLineEvent>([], tempo, 0) : null;

  if (includeLines || includeNotes) {
    scene =
      spec.previewId !== undefined
        ? createMemorySceneAdapter()
        : (options.scene ?? createMemorySceneAdapter());
    scene.compile(chart, tempo);
  }

  const chartLines = chart.judgeLineList ?? [];
  const frames: PreviewFrameDataFrame[] = [];
  const visibleBuffer: NoteEntry[] = [];
  const activeEvents: PreparedEventRecord[] = [];
  let nextPreparedEvent = 0;
  let totalObjects = 0;
  let loopCounter = 0;

  const accountObject = (): void => {
    totalObjects += 1;
    if (totalObjects > maxTotalObjects) {
      throw createTooLargeError(maxTotalObjects);
    }
  };
  const checkAbortedPeriodically = (): void => {
    loopCounter += 1;
    if ((loopCounter & (ABORT_CHECK_INTERVAL - 1)) === 0 && signal?.aborted) {
      throw createAbortError(signal);
    }
  };

  for (const samplePoint of samples) {
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    const { seconds, beat, beatNum } = samplePoint;
    const sampleLine = scene ? scene.sampler(seconds) : null;

    const linesOut: PreviewFrameDataLine[] | undefined = includeLines ? [] : undefined;
    const notesOut: PreviewFrameDataNote[] | undefined = includeNotes ? [] : undefined;

    if (sampleLine && scene) {
      for (const lineIndex of targetLineIndices) {
        checkAbortedPeriodically();
        const runtime = scene.lines[lineIndex];
        const line = chartLines[lineIndex];
        if (!runtime || !line) {
          continue;
        }
        const state = sampleLine(lineIndex);
        const lineId = line.id ?? `line:${lineIndex}`;

        if (linesOut) {
          const visible = isLineVisible(line, state);
          if (!spec.visibleOnly || visible) {
            accountObject();
            const speed = runtime.speeds.reduce(
              (sum, track) => sum + (track.value(seconds) || 0),
              0,
            );
            const screen = worldToNormalizedScreen({ x: state.x, y: state.y });
            linesOut.push(
              Object.freeze({
                id: lineId,
                lineIndex,
                name: typeof line.Name === "string" ? line.Name : "",
                parentId: parentIdOf(chartLines, line, lineIndex),
                x: state.x,
                y: state.y,
                screenX: screen.x,
                screenY: screen.y,
                rotation: state.rotation,
                alpha: state.alpha,
                speed,
                scaleX: state.scaleX,
                scaleY: state.scaleY,
                color: Object.freeze([...state.color]),
                text: state.text,
                floor: state.floor,
                visible,
              }),
            );
          }
        }

        if (notesOut) {
          const radius = 1600 + Math.hypot(state.x, state.y);
          runtime.visibleNotes(seconds, state, radius, visibleBuffer);
          if (spec.visibleOnly) {
            if (visibleBuffer.length > 1) {
              visibleBuffer.sort((left, right) => (left.noteIndex ?? 0) - (right.noteIndex ?? 0));
            }
            for (let index = 0; index < visibleBuffer.length; index += 1) {
              checkAbortedPeriodically();
              const entry = visibleBuffer[index];
              const local = runtime.noteState(entry, state, seconds);
              if (local.alpha > 0 && local.size !== 0) {
                accountObject();
                notesOut.push(
                  buildNoteRecord(lineId, lineIndex, entry, index, state, local, seconds, true),
                );
              }
            }
          } else {
            const visibleSet = new Set(visibleBuffer);
            for (let index = 0; index < runtime.notes.length; index += 1) {
              checkAbortedPeriodically();
              const entry = runtime.notes[index];
              const local = runtime.noteState(entry, state, seconds);
              const visible = visibleSet.has(entry) && local.alpha > 0 && local.size !== 0;
              accountObject();
              notesOut.push(
                buildNoteRecord(lineId, lineIndex, entry, index, state, local, seconds, visible),
              );
            }
          }
        }
      }
    }

    let eventsOut: PreviewFrameDataEvent[] | undefined;
    if (includeEvents && eventSampler) {
      while (
        nextPreparedEvent < preparedEvents.length &&
        preparedEvents[nextPreparedEvent].startBeat <= beatNum + RANGE_EPSILON
      ) {
        checkAbortedPeriodically();
        const candidate = preparedEvents[nextPreparedEvent];
        nextPreparedEvent += 1;
        if (candidate.endBeat >= beatNum - RANGE_EPSILON) {
          activeEvents.push(candidate);
        }
      }
      let writeCursor = 0;
      for (let index = 0; index < activeEvents.length; index += 1) {
        checkAbortedPeriodically();
        const candidate = activeEvents[index];
        if (candidate.endBeat >= beatNum - RANGE_EPSILON) {
          activeEvents[writeCursor] = candidate;
          writeCursor += 1;
        }
      }
      activeEvents.length = writeCursor;
      if (activeEvents.length > 1) {
        activeEvents.sort((left, right) => left.order - right.order);
      }

      eventsOut = [];
      for (const record of activeEvents) {
        checkAbortedPeriodically();
        accountObject();
        const sampleSeconds = Math.max(record.startSeconds, Math.min(record.endSeconds, seconds));
        const evaluated = eventSampler.sample(
          {
            event: record.event,
            start: record.startSeconds,
            end: record.endSeconds,
          },
          sampleSeconds,
        );
        eventsOut.push(
          Object.freeze({
            id: record.id,
            lineId: record.lineId,
            lineIndex: record.lineIndex,
            eventLayer: record.eventLayer,
            eventType: record.eventType,
            eventIndex: record.eventIndex,
            startSeconds: record.startSeconds,
            endSeconds: record.endSeconds,
            startTime: record.startTime,
            endTime: record.endTime,
            start: record.start,
            end: record.end,
            value: frozenFrameDataEventValue(evaluated),
            easingType: record.easingType,
            easingLeft: record.easingLeft,
            easingRight: record.easingRight,
          }),
        );
      }
    }

    frames.push(
      Object.freeze({
        seconds,
        ...(includeTiming
          ? {
              beat: Object.freeze([...beat]) as Beat,
              beatValue: beatValue(beat),
              bpm: bpmAtSeconds(bpmTable, tempo, seconds),
            }
          : {}),
        ...(linesOut !== undefined ? { lines: Object.freeze(linesOut) } : {}),
        ...(notesOut !== undefined ? { notes: Object.freeze(notesOut) } : {}),
        ...(eventsOut !== undefined ? { events: Object.freeze(eventsOut) } : {}),
      }),
    );
  }

  return markPreviewFrameDataResultFrozen(
    Object.freeze({
      chartFingerprint: chartFingerprint(chart),
      viewport: CANONICAL_VIEWPORT,
      mode: spec.mode,
      sampling: Object.freeze({
        fromSeconds,
        toSeconds,
        fps: spec.fps,
        stepSeconds: spec.stepSeconds,
        stepBeats: spec.stepBeats,
        maxFrames: spec.maxFrames,
        requestedFrames,
      }),
      truncated: requestedFrames > frames.length,
      visibleOnly: spec.visibleOnly,
      include: Object.freeze([...spec.include]),
      frames: Object.freeze(frames),
    }),
  );
}
