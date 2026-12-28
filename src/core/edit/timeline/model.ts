/**
 * The timeline's readers: the questions the drawing and interaction code asks
 * about the shapes `types.ts` declares.
 *
 * They live here rather than in the type file because a type file cannot hold
 * behaviour, and they live together because they are all *pure readings* — no
 * canvas, no session, no clock. `interaction.ts` owns the readers that only
 * mean something during a gesture; everything that reads a chart into the
 * timeline's view shape is here.
 */

import type { JudgeLineNote, LineEventLayer, LineEventValue } from "../../global/chart/chart.ts";
import { beatValue } from "../../global/chart/timing/beat.ts";
import type { TimelineEventLayer, TimelineNote } from "./types.ts";

/** The time projection used when a timeline object has no positive duration. */
export interface TimelineRenderRange {
  start: number;
  end: number;
  invalid: boolean;
}

/**
 * Projects an event or hold into a drawable positive range.
 *
 * Positive ranges keep their exact endpoints. A zero-length or reversed range
 * starts at the stored start beat and receives one horizontal-grid division;
 * `invalid` marks it, so the chart-error filter draws it as rejected.
 */
export function timelineRenderRange(
  startTime: readonly number[],
  endTime: readonly number[],
  gridCount: number,
): TimelineRenderRange {
  return timelineRenderRangeInto(startTime, endTime, gridCount, {
    start: 0,
    end: 0,
    invalid: false,
  });
}

/** Fill a reusable render range to keep dense timeline drawing allocation-free. */
export function timelineRenderRangeInto(
  startTime: readonly number[],
  endTime: readonly number[],
  gridCount: number,
  target: TimelineRenderRange,
): TimelineRenderRange {
  const start = beatValue(startTime);
  const end = beatValue(endTime);
  target.start = start;
  target.end = end;
  target.invalid = false;
  if (end > start) {
    return target;
  }
  const divisions = Number.isFinite(gridCount) ? Math.max(1, Math.round(gridCount)) : 1;
  target.end = start + 1 / divisions;
  target.invalid = true;
  return target;
}

/** Whether an exact chart range has no forward duration. */
export function hasNonPositiveRange(
  startTime: readonly number[],
  endTime: readonly number[],
): boolean {
  return beatValue(endTime) <= beatValue(startTime);
}

/**
 * Read a dense beat triple as a finite numeric beat, or `null` when malformed.
 *
 * Rejects sparse array holes and prototype-inherited indices so malformed chart
 * payloads cannot leak `NaN` or inherited values into timeline indexes.
 */
export function readTimelineBeatValue(value: unknown): number | null {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    !Object.hasOwn(value, 0) ||
    !Object.hasOwn(value, 1) ||
    !Object.hasOwn(value, 2)
  ) {
    return null;
  }
  const whole = value[0];
  const numerator = value[1];
  const denominator = value[2];
  if (
    !Number.isSafeInteger(whole) ||
    !Number.isSafeInteger(numerator) ||
    !Number.isSafeInteger(denominator) ||
    denominator <= 0
  ) {
    return null;
  }
  return whole + numerator / denominator;
}

/**
 * Fill a reusable render range for one timeline note without mutating it.
 *
 * Non-Hold notes (`Number(note.type) !== 2`) project as point notes
 * (`end = start`, `invalid = false`) and never read `note.endTime`. Hold notes
 * (`Number(note.type) === 2`) project through the same positive-span rule as
 * {@link timelineRenderRangeInto}, giving zero-length and reversed Holds a
 * one-division invalid-range stub. Returns `false` and writes a zeroed invalid
 * range when the note or a required beat tuple is malformed.
 */
export function timelineNoteRenderRangeInto(
  note:
    | { readonly type?: unknown; readonly startTime?: unknown; readonly endTime?: unknown }
    | null
    | undefined,
  gridCount: number,
  target: TimelineRenderRange,
): boolean {
  if (!note || typeof note !== "object") {
    target.start = 0;
    target.end = 0;
    target.invalid = true;
    return false;
  }
  const start = readTimelineBeatValue(note.startTime);
  if (start === null) {
    target.start = 0;
    target.end = 0;
    target.invalid = true;
    return false;
  }
  if (Number(note.type) !== 2) {
    target.start = start;
    target.end = start;
    target.invalid = false;
    return true;
  }
  const end = readTimelineBeatValue(note.endTime);
  if (end === null) {
    target.start = 0;
    target.end = 0;
    target.invalid = true;
    return false;
  }
  target.start = start;
  target.end = end;
  target.invalid = false;
  if (end > start) {
    return true;
  }
  const divisions = Number.isFinite(gridCount) ? Math.max(1, Math.round(gridCount)) : 1;
  target.end = start + 1 / divisions;
  target.invalid = true;
  return true;
}

/**
 * Whether a note is allowed to reach the timeline renderer.
 *
 * Non-Hold notes (`Number(note.type) !== 2`) require only a valid dense
 * `startTime` and never read `note.endTime`. Hold notes (`Number(note.type) === 2`)
 * require valid dense `startTime` and `endTime`, keeping reversed and
 * zero-length Holds renderable so the timeline can paint their error hatch.
 */
export function isTimelineNoteRenderable(
  note:
    | { readonly type?: unknown; readonly startTime?: unknown; readonly endTime?: unknown }
    | null
    | undefined,
): boolean {
  if (!note || typeof note !== "object") {
    return false;
  }
  if (readTimelineBeatValue(note.startTime) === null) {
    return false;
  }
  if (Number(note.type) === 2) {
    return readTimelineBeatValue(note.endTime) !== null;
  }
  return true;
}

/** The note as the timeline draws it: the owned position lives on the view. */
/** Narrows a note to the timeline shape, which requires a finite `positionX`. */
function assertTimelineNote(note: JudgeLineNote): asserts note is TimelineNote {
  if (!note || typeof note !== "object" || !Number.isFinite(note.positionX)) {
    throw new TypeError("Timeline notes require a finite positionX");
  }
}

/** Narrows every present note in an array to the timeline shape, skipping holes. */
function assertTimelineNotes(notes: JudgeLineNote[]): asserts notes is TimelineNote[] {
  for (let index = 0; index < notes.length; index += 1) {
    if (!Object.hasOwn(notes, index)) {
      continue;
    }
    const note = notes[index];
    if (note === null || note === undefined) {
      continue;
    }
    assertTimelineNote(note);
  }
}

/** Returns the note as a timeline note after checking its position. */
export function checkedNote(note: JudgeLineNote): TimelineNote {
  assertTimelineNote(note);
  return note;
}

/** Returns the notes as timeline notes after checking every position. */
export function checkedNotes(notes: JudgeLineNote[]): TimelineNote[] {
  assertTimelineNotes(notes);
  return notes;
}

/** Reads a chart event layer as the timeline's view shape; null becomes empty. */
export function eventLayerOf(layer: LineEventLayer | null | undefined): TimelineEventLayer {
  return (layer ?? {}) as TimelineEventLayer;
}

/** A non-numeric event value has no height on the track; `NaN` says so. */
export function eventValueNumber(value: LineEventValue): number {
  return typeof value === "number" ? value : Number.NaN;
}

// The hooked flag is chart data, so the predicate lives beside `JudgeLineEvent`
// and is re-exported here for the timeline's own readers.
export { isHookedEvent } from "../../global/chart/chart.ts";
