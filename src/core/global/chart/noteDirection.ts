/**
 * The single definition of a note's `above` direction flag.
 *
 * RPE places every note on one side of its judge line with `above`: `1` is the
 * upper side for every kind, a Hold on the lower side is `0`, and Tap, Drag and
 * Flick on the lower side are `2`. A missing flag reads as above, the format's
 * default. Readers and writers go through these helpers so no call site
 * re-invents the numeric comparison or the per-kind value domain.
 */
import { NOTE_TYPE_HOLD } from "./chartVocabulary.ts";

/** `above` value that places any note kind above its judge line. */
export const NOTE_ABOVE = 1;

/** `above` value that places a Hold below its judge line. */
export const NOTE_BELOW_HOLD = 0;

/** `above` value that places a Tap, Drag or Flick below its judge line. */
export const NOTE_BELOW = 2;

/** Every `above` value the chart format allows. */
export const NOTE_DIRECTION_VALUES = [NOTE_BELOW_HOLD, NOTE_ABOVE, NOTE_BELOW] as const;

/**
 * Whether a raw `above` value places the note above, in numeric or boolean form.
 *
 * A missing flag reads as above, which is the documented RPE default.
 */
export function isAboveFlag(above: unknown): boolean {
  return Number(above ?? NOTE_ABOVE) === NOTE_ABOVE;
}

/** Whether a note sits above its judge line. */
export function noteIsAbove(note: { above?: unknown }): boolean {
  return isAboveFlag(note.above);
}

/** The `above` value that places a note of `type` below its judge line. */
export function noteBelowValue(type: number): 0 | 2 {
  return type === NOTE_TYPE_HOLD ? NOTE_BELOW_HOLD : NOTE_BELOW;
}

/**
 * The canonical `above` value for a note of `type` on either side.
 *
 * Writes go through this helper so a Hold keeps its `0`/`1` domain while Tap,
 * Drag and Flick keep theirs of `1`/`2`.
 */
export function noteDirectionValue(type: number, above: boolean): 0 | 1 | 2 {
  return above ? NOTE_ABOVE : noteBelowValue(type);
}
