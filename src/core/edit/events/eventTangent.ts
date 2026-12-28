/**
 * Computes rotation-event tangents from the movement tracks on one judge line.
 *
 * The module owns the numerical rule only. It samples X/Y positions around the
 * rotation event's two boundaries, keeps stationary boundaries unchanged,
 * unwraps the resulting line angle against the previous rotation event, and
 * clears linkgroup on every selected event processed by this tool.
 */
import { beatValue } from "../../global/chart/timing/beat.ts";
import type { JudgeLineEvent } from "../../global/chart/chart.ts";
import { trajectoryEventValue } from "../../global/chart/trajectory/curveTrajectory.ts";
import { bezier, easing } from "../../utils/easing.ts";

const SAMPLE_DELTA = 0.0001;
const EPSILON = 1e-9;
const ANGLE_PERIOD = 180;

export interface TangentRotationInput {
  lineIndex: number;
  layer: number;
  selectedRotationEvents: readonly JudgeLineEvent[];
  rotationTrack: readonly JudgeLineEvent[];
  moveXEvents: readonly JudgeLineEvent[];
  moveYEvents: readonly JudgeLineEvent[];
}

export interface TangentRotationResult {
  lineIndex: number;
  layer: number;
  events: JudgeLineEvent[];
  changed: number;
  skipped: number;
}

function validate(input: TangentRotationInput): void {
  if (!Number.isInteger(input.lineIndex) || input.lineIndex < 0) {
    throw new Error("eventTangent.line.invalid");
  }
  if (!Number.isInteger(input.layer) || input.layer < 0 || input.layer > 3) {
    throw new Error("eventTangent.layer.invalid");
  }
}

function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function valueAt(event: JudgeLineEvent, time: number): number | null {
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

/** Samples a movement track while holding the last authored value through a gap. */
export function numericTrackValueAt(
  events: readonly JudgeLineEvent[],
  time: number,
): number | null {
  const ordered = [...events].sort(
    (left, right) => beatValue(left.startTime) - beatValue(right.startTime),
  );
  let previous: JudgeLineEvent | undefined;
  for (const event of ordered) {
    const start = beatValue(event.startTime);
    const end = beatValue(event.endTime);
    if (time < start) {
      break;
    }
    previous = event;
    if (time <= end) {
      return valueAt(event, time);
    }
  }
  if (previous) {
    return numeric(previous.end);
  }
  return ordered[0] ? numeric(ordered[0].start) : null;
}

function tangentAngle(dx: number | null, dy: number | null): number | null {
  if (dx === null || dy === null || Math.hypot(dx, dy) <= EPSILON) {
    return null;
  }
  const angle = (-Math.atan2(dy, dx) * 180) / Math.PI;
  return Object.is(angle, -0) ? 0 : angle;
}

/** Chooses the line-angle equivalent closest to the previous rotation value. */
export function unwrapTangentAngle(angle: number, reference: number): number {
  const candidate = angle + ANGLE_PERIOD * Math.round((reference - angle) / ANGLE_PERIOD);
  // At an exact 90-degree tie the raw atan2 result carries the documented
  // vertical sign convention, so do not flip it to the other equivalent line.
  return Math.abs(candidate - reference) < Math.abs(angle - reference) ? candidate : angle;
}

/** Replaces only selected event objects, including legacy events without ids. */
export function replaceSelectedTangentEvents(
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

function angleAt(
  xEvents: readonly JudgeLineEvent[],
  yEvents: readonly JudgeLineEvent[],
  first: number,
  second: number,
): number | null {
  const xFirst = numericTrackValueAt(xEvents, first);
  const xSecond = numericTrackValueAt(xEvents, second);
  const yFirst = numericTrackValueAt(yEvents, first);
  const ySecond = numericTrackValueAt(yEvents, second);
  return tangentAngle(
    xFirst === null || xSecond === null ? null : xSecond - xFirst,
    yFirst === null || ySecond === null ? null : ySecond - yFirst,
  );
}

/** Computes tangent angles for the selected rotation events without mutating a chart. */
export function tangentRotationEvents(input: TangentRotationInput): TangentRotationResult {
  validate(input);
  const orderedRotation = [...input.rotationTrack].sort(
    (left, right) => beatValue(left.startTime) - beatValue(right.startTime),
  );
  let changed = 0;
  let skipped = 0;
  const events = input.selectedRotationEvents.map((event) => {
    const start = beatValue(event.startTime);
    const end = beatValue(event.endTime);
    const previous = orderedRotation
      .filter(
        (candidate) =>
          candidate !== event &&
          candidate.id !== event.id &&
          beatValue(candidate.endTime) <= start + EPSILON,
      )
      .at(-1);
    const originalStart = numeric(event.start);
    const originalEnd = numeric(event.end);
    if (originalStart === null || originalEnd === null) {
      skipped += 1;
      return event;
    }
    const reference = numeric(previous?.end) ?? originalStart;
    const startAngle = angleAt(
      input.moveXEvents,
      input.moveYEvents,
      start + SAMPLE_DELTA,
      start + SAMPLE_DELTA * 2,
    );
    const endAngle = angleAt(input.moveXEvents, input.moveYEvents, end - SAMPLE_DELTA, end);
    if (startAngle === null && endAngle === null) {
      if (Number(event.linkgroup ?? 0) !== 0) {
        changed += 1;
        return { ...event, linkgroup: 0 };
      }
      skipped += 1;
      return event;
    }
    const nextStart =
      startAngle === null ? originalStart : unwrapTangentAngle(startAngle, reference);
    const nextEnd = endAngle === null ? originalEnd : unwrapTangentAngle(endAngle, reference);
    const next: JudgeLineEvent = {
      ...event,
      start: nextStart,
      end: nextEnd,
      linkgroup: 0,
    };
    if (
      next.start !== event.start ||
      next.end !== event.end ||
      Number(event.linkgroup ?? 0) !== 0
    ) {
      changed += 1;
      return next;
    }
    skipped += 1;
    return event;
  });
  return {
    lineIndex: input.lineIndex,
    layer: input.layer,
    events,
    changed,
    skipped,
  };
}
