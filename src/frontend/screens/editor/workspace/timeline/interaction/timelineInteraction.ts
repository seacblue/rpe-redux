/**
 * Handles timeline gestures that change navigation or in-progress placement.
 *
 * The receiver owns session and redraw callbacks; these functions translate
 * pointer/wheel state into receiver operations. Hit testing, drawing, and
 * selection policy remain in their respective timeline modules.
 */
import {
  dragScrollDelta,
  previewChartForEventDrag,
  previewChartForNoteDrag,
} from "../../../../../../core/edit/timeline/dragPreview.ts";
import { eventPointerSeconds, syncEventDragPreview } from "../events/eventEdgeDrag.ts";
import { noteDragSeconds, syncNoteDragPreview } from "../notes/noteDragGeometry.ts";
import type {
  TimelineGestureReceiver,
  TimelineRuntimeSurface,
} from "../drawing/timelineReceiver.ts";

/**
 * Rebuild a live drag proposal from the beat under the pointer in the current viewport.
 *
 * Playback moves the viewport origin under a stationary pointer, so Z prekey
 * edges resample that row instead of accumulating only pointer travel and edge
 * scroll. Whole-object and plain edge drags keep their captured delta/origin.
 */
export function refreshDragPreview(this: TimelineRuntimeSurface): void {
  const session = this.getSession();
  const noteDrag = this.gestures.drag;
  if (noteDrag && ["move", "startTime", "endTime"].includes(noteDrag.kind)) {
    if (noteDrag.kind !== "move") {
      const seconds = noteDragSeconds(this, noteDrag);
      if (seconds === noteDrag.currentSeconds) {
        return;
      }
      noteDrag.currentSeconds = seconds;
      if (syncNoteDragPreview(this, session)) {
        session.notify("selection");
      }
    }
    this.setPreviewChart(previewChartForNoteDrag(session, (note) => this.movedNote(note)));
    return;
  }
  const eventDrag = this.gestures.eventInteraction.drag;
  if (eventDrag && ["move", "startTime", "endTime"].includes(eventDrag.kind)) {
    if (eventDrag.kind !== "move") {
      const seconds = eventPointerSeconds(this.viewport, eventDrag, eventDrag.current.y);
      if (seconds === eventDrag.currentSeconds) {
        return;
      }
      eventDrag.currentSeconds = seconds;
      if (syncEventDragPreview(this, eventDrag, this.gestures.eventInteraction.beatDelta())) {
        session.notify("selection");
      }
    }
    this.setPreviewChart(
      previewChartForEventDrag(session, eventDrag, this.gestures.eventInteraction.beatDelta()),
    );
    return;
  }
  this.setPreviewChart(null);
}

/** Cancel pending placement and redraw. */
export function cancelPlacement(this: TimelineGestureReceiver): void {
  this.gestures.cancelPlacement();
  this.changed();
}

/** Advance a live time drag when the pointer rests near the viewport edge. */
export function autoScroll(this: TimelineGestureReceiver, elapsed: number): void {
  const drag = this.gestures.drag ?? this.gestures.eventInteraction.drag;
  if (!drag || !["move", "startTime", "endTime"].includes(drag.kind)) {
    return;
  }
  const height = this.viewport.viewHeight();
  // T/U can temporarily hide both authoring canvases while the pointer drag
  // remains active. There is no meaningful edge to scroll in that layout.
  if (!Number.isFinite(height) || height <= 0) {
    return;
  }
  const delta = dragScrollDelta(drag.current.y, height, this.viewport.scale, elapsed);
  if (!delta) {
    return;
  }
  drag.scrolled = true;
  drag.scrollSeconds = (drag.scrollSeconds ?? 0) + delta;
  // Seeking moves the live viewport origin, which is what edge drags sample;
  // refresh after the seek so the preview follows the scrolled row this frame.
  this.gestures.onDragScroll?.(delta);
  this.gestures.dragPreviewRefresh?.();
  this.changed();
}
