/** Owns the geometry snapshot that keeps a note drag stable across relayouts. */
import type {
  TimelineDrag,
  TimelineDragGeometry,
  TimelinePoint,
  TimelineNote,
} from "../../../../../../core/edit/timeline/types.ts";
import type { EditorSession } from "../../../../../../core/edit/session/session.ts";
import { setTimelineDragPreview } from "../../../../../../core/edit/timeline/dragPreviewState.ts";
import type { TimelineNoteInteractionReceiver } from "../drawing/timelineReceiver.ts";

/** Publish the live edge of a prekey Hold drag for the inspector. */
export function syncNoteDragPreview(
  receiver: TimelineNoteInteractionReceiver,
  session: EditorSession,
): boolean {
  const drag = receiver.gestures.drag;
  const entry = drag?.prekey ? session.selectedNoteEntries()[0] : undefined;
  if (!entry) {
    return false;
  }
  return setTimelineDragPreview({
    kind: "note",
    lineIndex: entry.lineIndex,
    index: entry.index,
    // A prekey drag previews both the Hold edge time and its horizontal move.
    note: receiver.movedNote(entry.note as TimelineNote),
  });
}

/** Capture the note viewport geometry that a pointer drag must keep using. */
export function captureNoteDragGeometry(
  receiver: TimelineNoteInteractionReceiver,
): TimelineDragGeometry {
  const rectangle = receiver.notesCanvas.getBoundingClientRect();
  const width = receiver.notesCanvas.clientWidth;
  return {
    left: rectangle.left,
    top: rectangle.top,
    width,
    panelWidth: receiver.viewport.panelWidth(width, "notes"),
    scale: receiver.viewport.scaleForArea("notes"),
    viewHeight: receiver.viewport.viewHeight(),
  };
}

/** Return the width retained by a drag, or the live canvas width for a hover. */
export function noteDragWidth(drag: TimelineDrag | null, fallback: number): number {
  return drag?.geometry?.width ?? fallback;
}

/** Project a pointer through the drag's retained canvas origin when one exists. */
export function noteDragPoint(
  receiver: TimelineNoteInteractionReceiver,
  event: PointerEvent,
  drag: TimelineDrag | null,
): TimelinePoint {
  return receiver.viewport.point(event, receiver.notesCanvas, drag?.geometry);
}

/**
 * Convert the current pointer row using the drag's retained vertical geometry.
 *
 * A Z prekey edge reads the live viewport origin because playback moves the
 * timeline under a stationary pointer; the edge must keep landing on the beat
 * under that row. A plain edge drag keeps its captured origin and explicit
 * edge-scroll offset so its small-click threshold stays meaningful.
 */
export function noteDragSeconds(
  receiver: TimelineNoteInteractionReceiver,
  drag: TimelineDrag,
): number {
  const row =
    ((drag.geometry?.viewHeight ?? receiver.viewport.viewHeight()) -
      receiver.viewport.judgementOffset -
      drag.current.y) /
    (drag.geometry?.scale ?? receiver.viewport.scaleForArea("notes"));
  if (drag.prekey === true) {
    return receiver.viewport.tempo.seconds(receiver.viewport.origin) + row;
  }
  const originSeconds =
    "originSeconds" in drag && drag.originSeconds !== undefined
      ? drag.originSeconds
      : receiver.viewport.tempo.seconds(receiver.viewport.origin);
  return originSeconds + row + (drag.scrollSeconds ?? 0);
}
