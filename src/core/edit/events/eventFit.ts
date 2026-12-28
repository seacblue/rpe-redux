/**
 * Fits one numeric event track into the fewest eased event spans within a
 * tolerance, preserving gaps as constant linear carry segments.
 *
 * The module is deliberately chart-independent at the mutation seam: callers
 * provide the line, event kind, layer, and source list, and receive a sorted
 * replacement list. A gap never becomes an invented interpolation; it carries
 * the previous event's tail with `start === end` until the next authored event.
 */
import { beatValue } from "../../global/chart/timing/beat.ts";
import { createEvent, type JudgeLineEvent } from "../../global/chart/chart.ts";
import { easing } from "../../utils/easing.ts";

const EPSILON = 1e-8;
const MAX_EASING_TYPE = 19;

export interface FitEventListInput {
  lineIndex: number;
  eventType: string;
  layer: number;
  events: readonly JudgeLineEvent[];
  tolerance: number;
}

export interface FitEventListResult {
  lineIndex: number;
  eventType: string;
  layer: number;
  events: JudgeLineEvent[];
  bridgeCount: number;
}

interface FitSample {
  beat: readonly number[];
  time: number;
  value: number;
}

function validate(input: FitEventListInput): void {
  if (!Number.isInteger(input.lineIndex) || input.lineIndex < 0) {
    throw new Error("eventFit.line.invalid");
  }
  if (!input.eventType.trim()) {
    throw new Error("eventFit.type.invalid");
  }
  if (!Number.isInteger(input.layer) || input.layer < 0 || input.layer > 3) {
    throw new Error("eventFit.layer.invalid");
  }
  if (!Number.isFinite(input.tolerance) || input.tolerance <= 0) {
    throw new Error("eventFit.tolerance.invalid");
  }
}

function numericValue(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("eventFit.numericOnly");
  }
  return value;
}

function sample(event: JudgeLineEvent, edge: "start" | "end"): FitSample {
  const beat = edge === "start" ? event.startTime : event.endTime;
  return {
    beat,
    time: beatValue(beat),
    value: numericValue(edge === "start" ? event.start : event.end),
  };
}

function fits(
  samples: readonly FitSample[],
  first: number,
  last: number,
  type: number,
  tolerance: number,
): boolean {
  const start = samples[first];
  const end = samples[last];
  const duration = end.time - start.time;
  if (!start || !end || duration <= EPSILON) {
    return false;
  }
  const change = end.value - start.value;
  for (let index = first + 1; index < last; index += 1) {
    const current = samples[index];
    const progress = (current.time - start.time) / duration;
    const expected = start.value + change * easing(Math.max(0, Math.min(1, progress)), type);
    if (Math.abs(expected - current.value) > tolerance) {
      return false;
    }
  }
  return true;
}

function fitRun(samples: readonly FitSample[], tolerance: number): JudgeLineEvent[] {
  if (samples.length < 2) {
    return [];
  }
  const pending: Array<[number, number]> = [[0, samples.length - 1]];
  const pieces: Array<{ first: number; last: number; easingType: number }> = [];
  while (pending.length) {
    const range = pending.pop();
    if (!range) {
      break;
    }
    const [first, last] = range;
    let easingType = 1;
    for (; easingType <= MAX_EASING_TYPE; easingType += 1) {
      if (fits(samples, first, last, easingType, tolerance)) {
        break;
      }
    }
    if (easingType <= MAX_EASING_TYPE) {
      pieces.push({ first, last, easingType });
      continue;
    }
    const middle = Math.floor((first + last) / 2);
    if (middle <= first || middle >= last) {
      pieces.push({ first, last, easingType: 1 });
      continue;
    }
    pending.push([middle, last], [first, middle]);
  }
  return pieces
    .sort((left, right) => left.first - right.first)
    .map((piece) => {
      const first = samples[piece.first];
      const last = samples[piece.last];
      const event = createEvent(first.value, last.value, first.beat, last.beat);
      event.easingType = piece.easingType;
      return event;
    });
}

/** Fits one numeric line/type/layer list and inserts constant gap bridges. */
export function fitEventList(input: FitEventListInput): FitEventListResult {
  validate(input);
  const ordered = [...input.events].sort(
    (left, right) => beatValue(left.startTime) - beatValue(right.startTime),
  );
  if (!ordered.length) {
    return { ...input, events: [], bridgeCount: 0 };
  }

  const result: JudgeLineEvent[] = [];
  let run: FitSample[] = [];
  let bridgeCount = 0;
  const flush = () => {
    result.push(...fitRun(run, input.tolerance));
    run = [];
  };

  for (let index = 0; index < ordered.length; index += 1) {
    const current = ordered[index];
    const next = ordered[index + 1];
    const currentStart = sample(current, "start");
    const currentEnd = sample(current, "end");
    if (!run.length) {
      run.push(currentStart);
    }
    run.push(currentEnd);
    if (!next) {
      break;
    }
    const nextStart = sample(next, "start");
    const touching = Math.abs(currentEnd.time - nextStart.time) <= EPSILON;
    const valuesConnect = Math.abs(currentEnd.value - nextStart.value) <= input.tolerance;
    if (!touching || !valuesConnect) {
      flush();
      if (!touching) {
        const bridge = createEvent(
          currentEnd.value,
          currentEnd.value,
          current.endTime,
          next.startTime,
        );
        bridge.easingType = 1;
        result.push(bridge);
        bridgeCount += 1;
      }
    }
  }
  flush();
  result.sort((left, right) => beatValue(left.startTime) - beatValue(right.startTime));
  return {
    lineIndex: input.lineIndex,
    eventType: input.eventType,
    layer: input.layer,
    events: result,
    bridgeCount,
  };
}
