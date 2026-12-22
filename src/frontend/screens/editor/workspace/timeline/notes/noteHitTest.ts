/** Answers which notes the field shows and which one the pointer is over. */
import {
  HOLD_EDGE_MIN_GRIP,
  hitTimelineNote,
  holdPartAt,
  NOTE_HIT_PADDING,
  timelineNoteCandidates,
} from "../../../../../../core/edit/timeline/hitTest.ts";
import type { HoldPart } from "../../../../../../core/edit/timeline/hitTest.ts";
import type {
  TimelineNoteEntry,
  TimelinePoint,
} from "../../../../../../core/edit/timeline/types.ts";
import type { NoteOverlapRanks } from "../../../../../../core/edit/timeline/noteOverlap.ts";
import type { TimelineNoteHitTestReceiver } from "../drawing/timelineReceiver.ts";
import { noteOverlapRotation } from "./noteRotation.ts";
import { pointerTimingEnd, pointerTimingStart } from "../interaction/timelineGestures.ts";

/** Refresh one line's cached note index from the chart. */
export function refreshIndex(
  this: TimelineNoteHitTestReceiver,
  lineIndex: number = this.getSession().lineIndex,
): void {
  const session = this.getSession();
  this.cache.setNoteChangeHints(session.lastNoteChangeHints);
  this.cache.refreshNotes(lineIndex, session.chart.judgeLineList?.[lineIndex]?.notes ?? []);
}

/** The notes currently inside the viewport on one line. */
export function visible(
  this: TimelineNoteHitTestReceiver,
  lineIndex: number = this.getSession().lineIndex,
): TimelineNoteEntry[] {
  this.refreshIndex(lineIndex);
  const [bottom, top] = this.viewport.noteBeatRangeForLine(lineIndex);
  return this.cache.visibleNotes(lineIndex, bottom, top);
}

/**
 * The judge lines one pointer position can hit.
 *
 * A merged note field paints every selected line in one panel, so the pointer
 * there belongs to all of them; a split field owns one line per panel, and the
 * panel under the pointer is the only one it can reach.
 */
function hitLineIndices(
  this: TimelineNoteHitTestReceiver,
  position: TimelinePoint,
): readonly number[] {
  const session = this.getSession();
  if (
    session.multiLineActive &&
    session.multiLineMode === "notes" &&
    this.viewport.panelCount("notes") === 1
  ) {
    return session.targetLineIndices;
  }
  return [this.viewport.lineIndexAt(position.x, this.notesCanvas.clientWidth, "notes")];
}

/** Notes under `position` across every panel a merged note view can hit. */
function candidates(
  this: TimelineNoteHitTestReceiver,
  position: TimelinePoint,
): TimelineNoteEntry[] {
  const lineIndices = hitLineIndices.call(this, position);
  const entries = lineIndices.flatMap((lineIndex) => this.visible(lineIndex));
  const rotations = noteRotations.call(this, lineIndices);
  return timelineNoteCandidates(
    entries,
    position,
    {
      horizontal: (note, lineIndex) => {
        const horizontal = this.viewport.noteHorizontal(note.positionX, lineIndex);
        return (
          this.viewport.clampNoteHorizontal(
            horizontal,
            this.viewport.noteWidth(note),
            this.notesCanvas.clientWidth,
            lineIndex,
          ) ?? horizontal
        );
      },
      width: (note) => this.viewport.noteWidth(note),
      halfHeight: (note, width) => {
        const skin = this.appearance.skin;
        const texture =
          note.type === 2 ? skin?.holdHeadTexture(false) : skin?.noteTexture(note.type, false);
        return texture && texture.bounds.width > 0
          ? (width * texture.bounds.height) / texture.bounds.width / 2
          : 4;
      },
      visible: (horizontal, width, lineIndex) =>
        this.viewport.clampNoteHorizontal(
          horizontal,
          width,
          this.notesCanvas.clientWidth,
          lineIndex,
        ) !== null,
      vertical: (beat, lineIndex) => this.viewport.noteVerticalForLine(beat, lineIndex),
      rotation: (index, lineIndex) => noteOverlapRotation(rotations.get(lineIndex)?.get(index)),
    },
    true,
  );
}

/** Cached overlap ranks for every line a merged note hit test can reach. */
function noteRotations(
  this: TimelineNoteHitTestReceiver,
  lineIndices: readonly number[],
): Map<number, NoteOverlapRanks> {
  const rotations = new Map<number, NoteOverlapRanks>();
  for (const lineIndex of lineIndices) {
    const notes = this.cache.noteIndex(lineIndex)?.notes;
    if (!notes) {
      continue;
    }
    rotations.set(lineIndex, this.cache.noteOverlapRanks(notes, this.appearance.overlapThreshold));
  }
  return rotations;
}

/** The topmost note under `position`. */
export function hit(
  this: TimelineNoteHitTestReceiver,
  position: TimelinePoint,
): TimelineNoteEntry | undefined {
  const lineIndices = hitLineIndices.call(this, position);
  const visibleStarted = pointerTimingStart();
  const entries = lineIndices.flatMap((lineIndex) => this.visible(lineIndex));
  pointerTimingEnd(visibleStarted, "hitVisibleQuery");
  const overlapStarted = pointerTimingStart();
  const rotations = noteRotations.call(this, lineIndices);
  pointerTimingEnd(overlapStarted, "hitOverlapRanks");
  return hitTimelineNote(entries, position, {
    horizontal: (note, lineIndex) => this.viewport.noteHorizontal(note.positionX, lineIndex),
    width: (note) => this.viewport.noteWidth(note),
    visible: (horizontal, width, lineIndex) =>
      this.viewport.clampNoteHorizontal(
        horizontal,
        width,
        this.notesCanvas.clientWidth,
        lineIndex,
      ) !== null,
    vertical: (beat, lineIndex) => this.viewport.noteVerticalForLine(beat, lineIndex),
    rotation: (index, lineIndex) => noteOverlapRotation(rotations.get(lineIndex)?.get(index)),
  });
}

/** Resolve the visible Hold cap or body under a note-field pointer. */
export function holdPart(
  this: TimelineNoteHitTestReceiver,
  entry: TimelineNoteEntry,
  position: TimelinePoint,
): HoldPart | null {
  if (entry.item.type !== 2) {
    return null;
  }
  const width = this.viewport.noteWidth(entry.item);
  const skin = this.appearance.skin;
  const head = skin?.holdHeadTexture(false);
  const tail = skin?.holdEndTexture(false);
  const headLength =
    head && head.bounds.width > 0 ? width * (head.bounds.height / head.bounds.width) : 8;
  const tailLength =
    tail && tail.bounds.width > 0 ? width * (tail.bounds.height / tail.bounds.width) : 8;
  return holdPartAt(
    entry.item,
    this.viewport.noteVerticalForLine(entry.start, entry.lineIndex),
    this.viewport.noteVerticalForLine(entry.end, entry.lineIndex),
    position.y,
    headLength,
    tailLength,
    HOLD_EDGE_MIN_GRIP,
    NOTE_HIT_PADDING,
  );
}

/** Every note under `position`, used for the overlap picker. */
export function hits(
  this: TimelineNoteHitTestReceiver,
  position: TimelinePoint,
): TimelineNoteEntry[] {
  return candidates.call(this, position);
}
