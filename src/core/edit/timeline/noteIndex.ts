/**
 * The per-line interval index the timeline queries by beat, and the rule for
 * when it has to be rebuilt: only when the owning line replaced its note array.
 * An edit that mutates the same array keeps the index, which is what makes a
 * drag cheap; a reload that swaps the array invalidates it.
 */

import { IntervalIndex } from "../../utils/intervalIndex.ts";
import { readTimelineBeatValue } from "./model.ts";
import type { NoteIndex, TimelineNote } from "./types.ts";

/** Materialize sparse array holes to `undefined` while returning dense arrays untouched. */
export function denseNoteArray(notes: TimelineNote[]): TimelineNote[] {
  for (let index = 0; index < notes.length; index += 1) {
    if (!Object.hasOwn(notes, index)) {
      const dense = new Array<TimelineNote>(notes.length);
      for (let slot = 0; slot < notes.length; slot += 1) {
        dense[slot] = Object.hasOwn(notes, slot)
          ? notes[slot]
          : (undefined as unknown as TimelineNote);
      }
      return dense;
    }
  }
  return notes;
}

/** Lower beat bound for one timeline note; unrenderable notes sort out of finite range. */
function noteIndexStart(note: TimelineNote | null | undefined): number {
  if (!note || typeof note !== "object") {
    return Number.POSITIVE_INFINITY;
  }
  const start = readTimelineBeatValue(note.startTime);
  if (start === null) {
    return Number.POSITIVE_INFINITY;
  }
  if (Number(note.type) === 2 && readTimelineBeatValue(note.endTime) === null) {
    return Number.POSITIVE_INFINITY;
  }
  return start;
}

/** Upper beat bound for one timeline note without reading non-Hold `endTime`. */
function noteIndexEnd(note: TimelineNote | null | undefined): number {
  if (!note || typeof note !== "object") {
    return Number.NEGATIVE_INFINITY;
  }
  const start = readTimelineBeatValue(note.startTime);
  if (start === null) {
    return Number.NEGATIVE_INFINITY;
  }
  if (Number(note.type) !== 2) {
    return start;
  }
  const end = readTimelineBeatValue(note.endTime);
  if (end === null) {
    return Number.NEGATIVE_INFINITY;
  }
  return Math.max(start, end);
}

/** Rebuilds a line's interval index only when its note array identity changed. */
export function refreshNoteIndex(
  indexes: Map<number, NoteIndex>,
  lineIndex: number,
  notes: TimelineNote[],
): void {
  const cached = indexes.get(lineIndex);
  if (cached?.notes === notes) {
    return;
  }
  const indexedNotes = denseNoteArray(notes);
  if (cached) {
    cached.index.replaceItems(indexedNotes);
    cached.notes = notes;
    return;
  }
  indexes.set(lineIndex, {
    notes,
    index: new IntervalIndex(indexedNotes, noteIndexStart, noteIndexEnd),
  });
}
