/**
 * Pure drag-preview geometry for timeline notes and events.
 *
 * The functions read drag state and the tempo grid only, so the same numbers
 * can be drawn, read back, or committed without a canvas or chart mutation.
 */

import {
  addBeats,
  compareBeats,
  normalizeBeat,
  subtractBeats,
  toBeat,
  type Beat,
} from "../../global/chart/timing/beat.ts";
import { snapTime, verticalGrid, type TempoGrid } from "../../global/chart/editing/editGrid.ts";
import { checkedNotes } from "./model.ts";
import { NOTE_X_MAX, NOTE_X_MIN, NOTE_X_SPAN } from "./timelineCoordinates.ts";
import type { EditorSession } from "../session/session.ts";
import { editCapturedSelection } from "../selection/edits.ts";
import { captureSelection } from "../selection/snapshot.ts";
import type { TimelineDrag, TimelineEventDrag, TimelineNote } from "./types.ts";

/** Zero as a beat: the identity `subtractBeats`/`addBeats` compare against. */
const ZERO_BEAT: Beat = [0, 0, 1];

/** Geometry and snap settings for one note drag preview. */
export interface NoteMotionContext {
  readonly tempo: TempoGrid;
  readonly origin: number;
  readonly scale: number;
  readonly division: number;
  readonly panelWidth: number;
  readonly inset: number;
  readonly gridCount: number;
  readonly snapX: boolean;
  readonly snapY: boolean;
  /** The visible panel's factor; merged multi-line notes share the active line. */
  readonly factor: number;
}

/** The anchor index only `MoveDrag` carries; the other drag kinds have no such field. */
export function dragAnchor(drag: TimelineDrag | null): number | undefined {
  return drag && "anchor" in drag ? drag.anchor : undefined;
}

/** Compute a drag preview without reading a canvas or mutating the chart. */
export function moveTimelineNote(
  note: TimelineNote,
  drag: TimelineDrag | null,
  session: Pick<EditorSession, "chart" | "lineIndex">,
  context: NoteMotionContext,
): TimelineNote {
  if (!drag || !["move", "startTime", "endTime"].includes(drag.kind) || !("anchor" in drag)) {
    return note;
  }
  if (
    Math.hypot(drag.current.x - drag.start.x, drag.current.y - drag.start.y) <= 4 &&
    !drag.scrolled &&
    !drag.prekey
  ) {
    return note;
  }
  const lineIndex =
    typeof drag.lineIndex === "number" && Number.isInteger(drag.lineIndex)
      ? drag.lineIndex
      : session.lineIndex;
  const line = session.chart.judgeLineList?.[lineIndex];
  const anchor = checkedNotes(line?.notes ?? [])[drag.anchor];
  if (!anchor || !Number.isFinite(anchor.positionX)) {
    return note;
  }
  const { tempo, division, scale } = context;
  const key = drag.kind === "endTime" ? "endTime" : "startTime";
  const scroll = drag.scrollSeconds ?? 0;
  // The Z prekey can start a Hold edge drag anywhere inside the bar. For an
  // edge drag the pointer row, not the pointer's travel distance, is the time
  // the moved edge must land on.
  const seconds =
    drag.kind !== "move" && drag.currentSeconds !== undefined
      ? drag.currentSeconds
      : tempo.seconds(anchor[key]) + (drag.start.y - drag.current.y) / scale + scroll;
  // Snap once, then move the triple exactly: the delta is a rational difference
  // of two beats, not a float that gets re-rounded on the way into the chart.
  const targetBeat = context.snapY
    ? snapTime(seconds, division, tempo)
    : toBeat(tempo.beat(seconds));
  const deltaBeat = subtractBeats(targetBeat, anchor[key]);
  const rawDeltaX =
    ((drag.current.x - drag.start.x) / Math.max(1, context.panelWidth - context.inset * 2)) *
    NOTE_X_SPAN;
  const spacing = verticalGrid(context.gridCount).spacing;
  // X snapping is a relative movement grid. Keeping the original offset means
  // a dragged note does not jump onto a lane just because snapping is enabled.
  const deltaX =
    context.snapX && Number.isFinite(spacing) && spacing > 0
      ? Math.round(rawDeltaX / spacing) * spacing
      : rawDeltaX;
  if (drag.kind !== "move") {
    if (note.type !== 2) {
      return note;
    }
    const moved = addBeats(note[key], deltaBeat);
    // An end cannot pass its start, a start cannot pass its end, and neither
    // may leave the chart before beat zero.
    const bounded =
      drag.kind === "endTime"
        ? compareBeats(moved, note.startTime) < 0
          ? normalizeBeat(note.startTime)
          : moved
        : compareBeats(moved, ZERO_BEAT) < 0
          ? ZERO_BEAT
          : compareBeats(moved, note.endTime) > 0
            ? normalizeBeat(note.endTime)
            : moved;
    return {
      ...note,
      positionX: Math.max(NOTE_X_MIN, Math.min(NOTE_X_MAX, note.positionX + deltaX)),
      [key]: bounded,
    };
  }
  // A note may be dragged up to beat zero, and no further.
  const mostNegative = subtractBeats(ZERO_BEAT, note.startTime);
  const boundedBeat = compareBeats(deltaBeat, mostNegative) < 0 ? mostNegative : deltaBeat;
  return {
    ...note,
    positionX: Math.max(NOTE_X_MIN, Math.min(NOTE_X_MAX, note.positionX + deltaX)),
    startTime: addBeats(note.startTime, boundedBeat),
    endTime: addBeats(note.endTime, boundedBeat),
  };
}

/** Build a transient chart for the selected notes while a timeline drag is active. */
export function previewChartForNoteDrag(
  session: EditorSession,
  move: (note: TimelineNote) => TimelineNote,
): EditorSession["chart"] | null {
  const snapshot = captureSelection(session);
  if (!snapshot.notes.length) {
    return null;
  }
  const replacements = new Map<TimelineNote, TimelineNote>();
  let changed = false;
  for (const entry of snapshot.notes) {
    const next = move(entry.note as TimelineNote);
    replacements.set(entry.note as TimelineNote, next);
    changed ||= next !== entry.note;
  }
  if (!changed) {
    return null;
  }
  return editCapturedSelection(snapshot, {
    note: (note) => replacements.get(note as TimelineNote) ?? (note as TimelineNote),
  }).chart;
}

/** Build a transient chart for the selected event edges while a timeline drag is active. */
export function previewChartForEventDrag(
  session: EditorSession,
  drag: Pick<TimelineEventDrag, "kind"> | null,
  delta: Beat,
): EditorSession["chart"] | null {
  if (
    !drag ||
    !["move", "startTime", "endTime"].includes(drag.kind) ||
    compareBeats(delta, ZERO_BEAT) === 0
  ) {
    return null;
  }
  const snapshot = captureSelection(session);
  if (!snapshot.events.length) {
    return null;
  }
  const change = (event: (typeof snapshot.events)[number]["event"]): typeof event => {
    if (drag.kind === "startTime") {
      const moved = addBeats(event.startTime, delta);
      const startTime =
        compareBeats(moved, ZERO_BEAT) < 0
          ? ZERO_BEAT
          : compareBeats(moved, event.endTime) > 0
            ? normalizeBeat(event.endTime)
            : normalizeBeat(moved);
      return { ...event, startTime };
    }
    if (drag.kind === "endTime") {
      const moved = addBeats(event.endTime, delta);
      const endTime =
        compareBeats(moved, event.startTime) < 0 ? event.startTime : normalizeBeat(moved);
      return { ...event, endTime };
    }
    return {
      ...event,
      startTime: addBeats(event.startTime, delta),
      endTime: addBeats(event.endTime, delta),
    };
  };
  return editCapturedSelection(snapshot, { event: change }).chart;
}

/** How many beats an event drag has moved, snapped to the division grid. */
export function eventDragDelta(
  drag: TimelineEventDrag | null,
  context: Pick<NoteMotionContext, "tempo" | "origin" | "scale" | "division" | "snapY">,
  factor: number,
): Beat {
  if (!drag || !("anchor" in drag) || !drag.anchor) {
    return ZERO_BEAT;
  }
  const { tempo, scale, division } = context;
  const scroll = drag.scrollSeconds ?? 0;
  const seconds = tempo.seconds(drag.anchor) + (drag.start.y - drag.current.y) / scale + scroll;
  const targetBeat = context.snapY
    ? snapTime(seconds, division, tempo)
    : toBeat(tempo.beat(seconds));
  return subtractBeats(targetBeat, drag.anchor);
}

/**
 * How far an event edge must move to land on the pointer's current beat.
 *
 * An edge drag is anchored on the edge itself, but the pointer can start
 * anywhere inside the bar (the Z prekey) and must still place that edge under
 * the row it points at. The pointer time is sampled from the live viewport, so
 * it already includes playback scrolling and explicit edge auto-scroll; adding
 * either again would move the edge past the pointer row.
 */
export function eventEdgePointerDelta(
  drag: TimelineEventDrag | null,
  context: Pick<NoteMotionContext, "tempo" | "origin" | "scale" | "division" | "snapY">,
  factor: number,
): Beat {
  if (
    !drag ||
    !("anchor" in drag) ||
    !drag.anchor ||
    !["startTime", "endTime"].includes(drag.kind) ||
    drag.currentSeconds === undefined
  ) {
    return ZERO_BEAT;
  }
  const pointerSeconds = drag.currentSeconds;
  const targetBeat = context.snapY
    ? snapTime(pointerSeconds, context.division, context.tempo)
    : toBeat(context.tempo.beat(pointerSeconds));
  return subtractBeats(targetBeat, drag.anchor);
}

/** How far a drag that has left the panel should scroll it, per elapsed fraction. */
export function dragScrollDelta(y: number, height: number, scale: number, elapsed: number): number {
  const overflow = y < 0 ? -y : y > height ? height - y : 0;
  return !overflow
    ? 0
    : ((Math.sign(overflow) * Math.min(900, 120 + Math.abs(overflow) * 4)) / scale) *
        Math.min(0.05, elapsed);
}
