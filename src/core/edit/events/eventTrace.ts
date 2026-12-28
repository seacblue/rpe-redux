/**
 * Derives a speed event from one selected X/Y displacement event.
 *
 * The module owns the numerical rule only: it samples the selected movement at
 * the target speed event's boundaries, divides displacement by real seconds,
 * and returns a replacement without mutating the chart.
 */
import { beatValue } from "../../global/chart/timing/beat.ts";
import type { JudgeLineEvent } from "../../global/chart/chart.ts";
import { trajectoryEventValue } from "../../global/chart/trajectory/curveTrajectory.ts";
import { bezier, easing } from "../../utils/easing.ts";

const SAMPLE_DELTA = 0.0001;
const EPSILON = 1e-9;

export type TraceMovementAxis = "moveXEvents" | "moveYEvents";

export interface TraceSelectionEntry {
  type: string;
  index: number;
  lineIndex: number;
  layer: number;
  event: JudgeLineEvent;
}

export interface TraceSelection {
  lineIndex: number;
  layer: number;
  axis: TraceMovementAxis;
  movement: TraceSelectionEntry;
  speed: TraceSelectionEntry;
}

export interface TraceMovementToSpeedInput {
  lineIndex: number;
  layer: number;
  axis: TraceMovementAxis;
  movementEvent: JudgeLineEvent;
  speedEvent: JudgeLineEvent;
  secondsAt: (beat: number) => number;
}

export interface TraceMovementToSpeedResult {
  lineIndex: number;
  layer: number;
  axis: TraceMovementAxis;
  event: JudgeLineEvent;
  startSpeed: number;
  endSpeed: number;
  changed: boolean;
}

/** Validates and resolves the one movement plus one speed selection contract. */
export function selectTracePair(entries: readonly TraceSelectionEntry[]): TraceSelection {
  if (entries.length !== 2) {
    throw new Error("eventTrace.selection.count");
  }
  const lineIndices = new Set(entries.map((entry) => entry.lineIndex));
  if (lineIndices.size !== 1) {
    throw new Error("eventTrace.selection.line");
  }
  const layers = new Set(entries.map((entry) => entry.layer));
  if (layers.size !== 1) {
    throw new Error("eventTrace.selection.layer");
  }
  const movements = entries.filter(
    (entry): entry is TraceSelectionEntry & { type: TraceMovementAxis } =>
      entry.type === "moveXEvents" || entry.type === "moveYEvents",
  );
  const speeds = entries.filter((entry) => entry.type === "speedEvents");
  if (movements.length !== 1) {
    throw new Error("eventTrace.selection.movement");
  }
  if (speeds.length !== 1) {
    throw new Error("eventTrace.selection.speed");
  }
  return {
    lineIndex: entries[0].lineIndex,
    layer: entries[0].layer,
    axis: movements[0].type,
    movement: movements[0],
    speed: speeds[0],
  };
}

function validate(input: TraceMovementToSpeedInput): void {
  if (!Number.isInteger(input.lineIndex) || input.lineIndex < 0) {
    throw new Error("eventTrace.line.invalid");
  }
  if (!Number.isInteger(input.layer) || input.layer < 0 || input.layer > 3) {
    throw new Error("eventTrace.layer.invalid");
  }
  if (input.axis !== "moveXEvents" && input.axis !== "moveYEvents") {
    throw new Error("eventTrace.axis.invalid");
  }
  if (typeof input.secondsAt !== "function") {
    throw new Error("eventTrace.tempo.invalid");
  }
}

function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function movementValueAt(event: JudgeLineEvent, time: number): number | null {
  const start = beatValue(event.startTime);
  const end = beatValue(event.endTime);
  const progress = end <= start ? 1 : Math.max(0, Math.min(1, (time - start) / (end - start)));
  if (event.trajectory) {
    return numeric(trajectoryEventValue(event, progress));
  }
  const from = numeric(event.start);
  const to = numeric(event.end);
  if (from === null || to === null) {
    return null;
  }
  const amount = event.bezier
    ? bezier(progress, event.bezierPoints ?? [])
    : easing(progress, event.easingType ?? 1, event.easingLeft ?? 0, event.easingRight ?? 1);
  return from + (to - from) * amount;
}

function rateAt(
  input: TraceMovementToSpeedInput,
  time: number,
  edge: "start" | "end",
): number | null {
  const movementStart = beatValue(input.movementEvent.startTime);
  const movementEnd = beatValue(input.movementEvent.endTime);
  const delta = Math.min(SAMPLE_DELTA, Math.max(0, (movementEnd - movementStart) / 2));
  const left = edge === "start" ? time : time - delta;
  const right = edge === "start" ? time + delta : time;
  if (left < movementStart - EPSILON || right > movementEnd + EPSILON) {
    return null;
  }
  const leftValue = movementValueAt(input.movementEvent, left);
  const rightValue = movementValueAt(input.movementEvent, right);
  const leftSeconds = input.secondsAt(left);
  const rightSeconds = input.secondsAt(right);
  const duration = rightSeconds - leftSeconds;
  if (
    leftValue === null ||
    rightValue === null ||
    !Number.isFinite(leftSeconds) ||
    !Number.isFinite(rightSeconds) ||
    duration <= EPSILON
  ) {
    return null;
  }
  return (rightValue - leftValue) / duration;
}

/** Derives speed-event endpoint values from one selected displacement event. */
export function traceMovementToSpeed(input: TraceMovementToSpeedInput): TraceMovementToSpeedResult {
  validate(input);
  const speedStart = beatValue(input.speedEvent.startTime);
  const speedEnd = beatValue(input.speedEvent.endTime);
  const originalStart = numeric(input.speedEvent.start);
  const originalEnd = numeric(input.speedEvent.end);
  if (originalStart === null || originalEnd === null) {
    throw new Error("eventTrace.speed.numericOnly");
  }
  const startSpeed = rateAt(input, speedStart, "start") ?? originalStart;
  const endSpeed = rateAt(input, speedEnd, "end") ?? originalEnd;
  const event = {
    ...input.speedEvent,
    start: startSpeed,
    end: endSpeed,
  };
  return {
    lineIndex: input.lineIndex,
    layer: input.layer,
    axis: input.axis,
    event,
    startSpeed,
    endSpeed,
    changed: startSpeed !== originalStart || endSpeed !== originalEnd,
  };
}

/** Replaces only selected speed-event objects, including legacy events without ids. */
export function replaceSelectedTraceEvents(
  track: readonly JudgeLineEvent[],
  selected: readonly JudgeLineEvent[],
  replacements: readonly JudgeLineEvent[],
): JudgeLineEvent[] {
  const byObject = new Map<JudgeLineEvent, JudgeLineEvent>();
  for (let index = 0; index < selected.length; index += 1) {
    const replacement = replacements[index];
    if (replacement) {
      byObject.set(selected[index], replacement);
    }
  }
  return track.map((event) => byObject.get(event) ?? event);
}
