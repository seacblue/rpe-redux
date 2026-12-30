/**
 * Atomic chart commit for native noise-area stage transforms.
 *
 * Writes only the transform tracks that actually changed so an unrelated drag
 * (such as translation) preserves existing easing curves on other axes, and
 * emits a single `session.commitChart` entry for one-step undo/redo.
 */
import { t } from "../../../i18n/index.ts";
import { createChartObjectId } from "../../global/chart/identity.ts";
import {
  BLOCK_AREA_EVENT_TRACKS,
  blockAreaBounds,
  type BlockArea,
  type BlockAreaEvent,
  type BlockAreaEventTrackName,
} from "../../global/chart/noise/blockArea.ts";
import { NoiseAreaRuntime } from "../../global/chart/noise/noiseRuntime.ts";
import {
  beatCopy,
  beatValue,
  compareBeats,
  maxBeat,
  toBeat,
  type Beat,
} from "../../global/chart/timing/beat.ts";
import { EventTrack } from "../../global/chart/timing/events.ts";
import { tryCreateTempoMap } from "../../global/chart/timing/tempo.ts";
import type { TempoMap } from "../../global/chart/timing/tempo.ts";
import type { EditorSession } from "../session/session.ts";
import { resolveBlockAreaIndex } from "./blockAreaSelection.ts";
import type { NoiseTransformPose } from "./noiseTransformMath.ts";
import { endNoiseTransformDrag, type NoiseTransformCommitMode } from "./noiseTransformSession.ts";

/** Input describing one atomic transform commit onto a native noise area. */
export interface CommitNoiseTransformInput {
  readonly areaTarget: string | number;
  readonly beat: Beat;
  readonly pose: NoiseTransformPose;
  readonly originPose?: NoiseTransformPose;
  readonly mode: NoiseTransformCommitMode;
  readonly changedTracks?: readonly BlockAreaEventTrackName[];
  /** Chart-space rotation aspect used by the active preview; defaults to 1. */
  readonly rotationAspect?: number;
  readonly label?: string;
}

/** Result returned by {@link commitNoiseTransform} and {@link commitActiveNoiseTransformDrag}. */
export interface CommitNoiseTransformResult {
  readonly ok: boolean;
  readonly changed: boolean;
  readonly index: number;
}

const VALUE_EPSILON = 1e-6;

type PoseField = "x" | "y" | "rotation" | "scaleX" | "scaleY";

const TRACK_TO_FIELD: Record<BlockAreaEventTrackName, PoseField> = {
  moveXEvents: "x",
  moveYEvents: "y",
  rotateEvents: "rotation",
  scaleXEvents: "scaleX",
  scaleYEvents: "scaleY",
};

/** Create a constant linear transform event with a fresh object identity. */
function createConstantEvent(startTime: Beat, endTime: Beat, value: number): BlockAreaEvent {
  return {
    id: createChartObjectId(),
    startTime: beatCopy(startTime),
    endTime: beatCopy(endTime),
    start: value,
    end: value,
    easingType: 1,
    easingLeft: 0,
    easingRight: 1,
    bezier: 0,
    bezierPoints: [0, 0, 1, 1],
    linkgroup: 0,
  };
}

/** Evaluate a single numeric event at `beat`, using easing via `EventTrack` when available. */
function sampleEventAtBeat(event: BlockAreaEvent, beat: Beat, tempo: TempoMap | null): number {
  const startNum = Number(event.start);
  const endNum = Number(event.end);
  if (startNum === endNum) {
    return startNum;
  }
  if (tempo) {
    const track = new EventTrack([event], tempo);
    return Number(
      track.sample(
        {
          event,
          start: tempo.seconds(event.startTime),
          end: tempo.seconds(event.endTime),
        },
        tempo.seconds(beat),
      ),
    );
  }
  const s = beatValue(event.startTime);
  const e = beatValue(event.endTime);
  if (e <= s) {
    return endNum;
  }
  const progress = Math.max(0, Math.min(1, (beatValue(beat) - s) / (e - s)));
  return startNum + (endNum - startNum) * progress;
}

/** Sort a shallow copy of a track by `startTime` ascending. */
function sortedTrackCopy(events: readonly BlockAreaEvent[] | undefined): BlockAreaEvent[] {
  return [...(events ?? [])].sort((a, b) => compareBeats(a.startTime, b.startTime));
}

/** Return the index of the last event starting at or before `beat`, or `-1`. */
function findActiveEventIndex(events: readonly BlockAreaEvent[], beat: Beat): number {
  let activeIndex = -1;
  for (let index = 0; index < events.length; index += 1) {
    if (compareBeats(events[index].startTime, beat) <= 0) {
      activeIndex = index;
    } else {
      break;
    }
  }
  return activeIndex;
}

/** Keep the previous segment's endpoint aligned with an edited boundary value. */
function alignPreviousEndpoint(
  events: BlockAreaEvent[],
  index: number,
  beat: Beat,
  targetValue: number,
): boolean {
  const previous = index > 0 ? events[index - 1] : undefined;
  if (
    !previous ||
    compareBeats(previous.endTime, beat) !== 0 ||
    typeof previous.end !== "number" ||
    Math.abs(previous.end - targetValue) <= VALUE_EPSILON
  ) {
    return false;
  }
  events[index - 1] = { ...previous, end: targetValue };
  return true;
}

/** Sample the fallback value of a track when no event is active at `beat`. */
function trackFallback(trackName: BlockAreaEventTrackName, area: BlockArea): number {
  if (trackName === "moveXEvents") {
    return blockAreaBounds(area).centerX;
  }
  if (trackName === "moveYEvents") {
    return blockAreaBounds(area).centerY;
  }
  if (trackName === "rotateEvents") {
    return 0;
  }
  return 1;
}

/** Sample the effective track value at `beat` for change detection. */
function sampleTrackAtBeat(
  events: readonly BlockAreaEvent[],
  trackName: BlockAreaEventTrackName,
  area: BlockArea,
  beat: Beat,
  tempo: TempoMap | null,
): number {
  const activeIndex = findActiveEventIndex(events, beat);
  if (activeIndex < 0) {
    return trackFallback(trackName, area);
  }
  return sampleEventAtBeat(events[activeIndex], beat, tempo);
}

/** Apply a `"current"` segment edit onto `events`, returning `null` if unchanged. */
function applyCurrentSegmentEdit(
  events: readonly BlockAreaEvent[],
  beat: Beat,
  targetValue: number,
  disappearTime: Beat,
  tempo: TempoMap | null,
): BlockAreaEvent[] | null {
  const nextEvents = sortedTrackCopy(events);
  const activeIndex = findActiveEventIndex(nextEvents, beat);
  if (activeIndex < 0) {
    const nextEvent = nextEvents[0];
    const endTime = nextEvent
      ? beatCopy(nextEvent.startTime)
      : maxBeat(beatCopy(beat), disappearTime);
    nextEvents.unshift(createConstantEvent(beat, endTime, targetValue));
    return nextEvents;
  }
  const current = nextEvents[activeIndex];
  const startNum = Number(current.start);
  const endNum = Number(current.end);
  if (startNum === endNum) {
    const currentChanged = Math.abs(startNum - targetValue) > VALUE_EPSILON;
    const previousChanged = alignPreviousEndpoint(nextEvents, activeIndex, beat, targetValue);
    if (!currentChanged && !previousChanged) {
      return null;
    }
    if (currentChanged) {
      nextEvents[activeIndex] = { ...current, start: targetValue, end: targetValue };
    }
    return nextEvents;
  }
  if (compareBeats(beat, current.endTime) >= 0) {
    if (Math.abs(endNum - targetValue) <= VALUE_EPSILON) {
      return null;
    }
    nextEvents[activeIndex] = { ...current, end: targetValue };
    return nextEvents;
  }
  if (compareBeats(beat, current.startTime) === 0) {
    const currentChanged = Math.abs(startNum - targetValue) > VALUE_EPSILON;
    const previousChanged = alignPreviousEndpoint(nextEvents, activeIndex, beat, targetValue);
    if (!currentChanged && !previousChanged) {
      return null;
    }
    if (currentChanged) {
      nextEvents[activeIndex] = { ...current, start: targetValue };
    }
    return nextEvents;
  }
  const sampled = sampleEventAtBeat(current, beat, tempo);
  const delta = targetValue - sampled;
  if (Math.abs(delta) <= VALUE_EPSILON) {
    return null;
  }
  nextEvents[activeIndex] = {
    ...current,
    start: startNum + delta,
    end: endNum + delta,
  };
  return nextEvents;
}

/** Apply a `"keyframe"` insertion or split onto `events`, returning `null` if unchanged. */
function applyKeyframeEdit(
  events: readonly BlockAreaEvent[],
  beat: Beat,
  targetValue: number,
  disappearTime: Beat,
): BlockAreaEvent[] | null {
  const nextEvents = sortedTrackCopy(events);
  let exactIndex = -1;
  for (let index = 0; index < nextEvents.length; index += 1) {
    if (compareBeats(nextEvents[index].startTime, beat) === 0) {
      exactIndex = index;
    }
  }
  if (exactIndex >= 0) {
    const current = nextEvents[exactIndex];
    const startNum = Number(current.start);
    const endNum = Number(current.end);
    const isFlatOrZero =
      startNum === endNum || compareBeats(current.startTime, current.endTime) === 0;
    const startChanged = Math.abs(startNum - targetValue) > VALUE_EPSILON;
    const endChanged = isFlatOrZero && Math.abs(endNum - targetValue) > VALUE_EPSILON;
    const currentChanged = startChanged || endChanged;
    const previousChanged = alignPreviousEndpoint(nextEvents, exactIndex, beat, targetValue);
    if (!currentChanged && !previousChanged) {
      return null;
    }
    if (currentChanged) {
      nextEvents[exactIndex] = isFlatOrZero
        ? { ...current, start: targetValue, end: targetValue }
        : { ...current, start: targetValue };
    }
    return nextEvents;
  }

  let previousIndex = -1;
  for (let index = 0; index < nextEvents.length; index += 1) {
    if (compareBeats(nextEvents[index].startTime, beat) < 0) {
      previousIndex = index;
    } else {
      break;
    }
  }
  if (previousIndex >= 0 && compareBeats(nextEvents[previousIndex].endTime, beat) > 0) {
    const current = nextEvents[previousIndex];
    const isFlat = Number(current.start) === Number(current.end);
    const firstPart: BlockAreaEvent = {
      ...current,
      endTime: beatCopy(beat),
      end: targetValue,
    };
    const secondPart: BlockAreaEvent = {
      ...current,
      id: createChartObjectId(),
      startTime: beatCopy(beat),
      start: targetValue,
      end: isFlat ? targetValue : current.end,
    };
    nextEvents.splice(previousIndex, 1, firstPart, secondPart);
    return nextEvents;
  }

  const nextEvent = nextEvents.find((event) => compareBeats(event.startTime, beat) > 0);
  const endTime = nextEvent
    ? beatCopy(nextEvent.startTime)
    : maxBeat(beatCopy(beat), disappearTime);
  nextEvents.push(createConstantEvent(beat, endTime, targetValue));
  nextEvents.sort((a, b) => compareBeats(a.startTime, b.startTime));
  return nextEvents;
}

/**
 * Commit a stage transform pose to the target native noise area in one undo step.
 *
 * When `changedTracks` is omitted, only tracks whose pose value differs from
 * `originPose` (or the current track sample at `beat`) by more than `1e-6` are
 * rewritten.
 */
export function commitNoiseTransform(
  session: EditorSession,
  input: CommitNoiseTransformInput,
): CommitNoiseTransformResult {
  const index = resolveBlockAreaIndex(session.chart, input.areaTarget);
  if (index < 0 || !session.editable) {
    return { ok: false, changed: false, index };
  }
  const areas = session.chart.blockAreaList;
  const area = areas?.[index];
  if (!areas || !area) {
    return { ok: false, changed: false, index: -1 };
  }

  const beat = toBeat(input.beat);
  const tempo = tryCreateTempoMap(session.chart.BPMList);

  const requestedTracks: readonly BlockAreaEventTrackName[] = input.changedTracks
    ? [...new Set(input.changedTracks)].filter((track) => BLOCK_AREA_EVENT_TRACKS.includes(track))
    : BLOCK_AREA_EVENT_TRACKS;

  let nextArea: BlockArea | null = null;
  for (const trackName of requestedTracks) {
    const field = TRACK_TO_FIELD[trackName];
    const targetValue = input.pose[field];
    if (!Number.isFinite(targetValue)) {
      continue;
    }
    const existingEvents = sortedTrackCopy(area[trackName]);
    if (!input.changedTracks) {
      const reference = input.originPose
        ? input.originPose[field]
        : sampleTrackAtBeat(existingEvents, trackName, area, beat, tempo);
      if (Math.abs(targetValue - reference) <= VALUE_EPSILON) {
        continue;
      }
    }
    const updatedTrack =
      input.mode === "keyframe"
        ? applyKeyframeEdit(existingEvents, beat, targetValue, area.disappearTime)
        : applyCurrentSegmentEdit(existingEvents, beat, targetValue, area.disappearTime, tempo);
    if (!updatedTrack) {
      continue;
    }
    if (!nextArea) {
      nextArea = { ...area };
    }
    nextArea[trackName] = updatedTrack;
  }

  if (!nextArea) {
    return { ok: true, changed: false, index };
  }

  // Anchored/chained scale and rotation events pivot around their authored
  // anchors rather than the visual centroid. Correct the translation tracks
  // after those values change so the committed runtime pose matches the
  // stage preview at the drag beat.
  if (tempo) {
    try {
      const sample = new NoiseAreaRuntime(nextArea, tempo, input.rotationAspect ?? 1).sample(
        tempo.seconds(beat),
      );
      let centroidX = 0;
      let centroidY = 0;
      for (const point of sample.points) {
        centroidX += point.x;
        centroidY += point.y;
      }
      const count = Math.max(1, sample.points.length);
      centroidX /= count;
      centroidY /= count;
      const targetX = input.pose.x + input.pose.anchorOffsetX;
      const targetY = input.pose.y + input.pose.anchorOffsetY;
      const corrections: readonly [BlockAreaEventTrackName, number][] = [
        ["moveXEvents", targetX - centroidX],
        ["moveYEvents", targetY - centroidY],
      ];
      for (const [trackName, delta] of corrections) {
        if (Math.abs(delta) <= VALUE_EPSILON) {
          continue;
        }
        const existingEvents = sortedTrackCopy(nextArea[trackName]);
        const currentValue = sampleTrackAtBeat(existingEvents, trackName, nextArea, beat, tempo);
        const targetValue = currentValue + delta;
        const updatedTrack =
          input.mode === "keyframe"
            ? applyKeyframeEdit(existingEvents, beat, targetValue, nextArea.disappearTime)
            : applyCurrentSegmentEdit(
                existingEvents,
                beat,
                targetValue,
                nextArea.disappearTime,
                tempo,
              );
        if (updatedTrack) {
          nextArea[trackName] = updatedTrack;
        }
      }
    } catch {
      // Malformed legacy tracks remain editable through the direct raw values.
    }
  }

  const nextAreas = [...areas];
  nextAreas[index] = nextArea;
  const label = input.label ?? t("editorPanels.noiseTransform.dockLabel");
  const committed = session.commitChart(label, {
    ...session.chart,
    blockAreaList: nextAreas,
  });
  return { ok: committed, changed: committed, index };
}

/** Finalize the active transient drag draft and commit it in one undo step. */
export function commitActiveNoiseTransformDrag(
  session: EditorSession,
  options?: {
    readonly label?: string;
    readonly mode?: NoiseTransformCommitMode;
    readonly rotationAspect?: number;
  },
): CommitNoiseTransformResult {
  const snapshot = endNoiseTransformDrag();
  if (!snapshot) {
    return { ok: true, changed: false, index: -1 };
  }
  return commitNoiseTransform(session, {
    areaTarget: snapshot.areaKey,
    beat: snapshot.beat,
    pose: snapshot.pose,
    originPose: snapshot.originPose,
    mode: options?.mode ?? snapshot.commitMode,
    rotationAspect: options?.rotationAspect,
    label: options?.label,
  });
}
