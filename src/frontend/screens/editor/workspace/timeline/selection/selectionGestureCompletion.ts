/** Owns the shared completion seam for selection gestures captured above the timeline. */
import type { Timeline } from "../surface/timeline.ts";

/** Whether a pointer event landed on an editable timeline field. */
export function isTimelineSelectionEndpoint(
  target: EventTarget | null,
  timeline: Pick<Timeline, "notesCanvas" | "eventsCanvas">,
): boolean {
  return target === timeline.notesCanvas || target === timeline.eventsCanvas;
}

/** Whether a Shift+left press landed on an editable timeline field. */
export function isShiftTimelineSelectionEndpoint(
  event: Pick<PointerEvent, "target" | "button" | "shiftKey">,
  timeline: Pick<Timeline, "notesCanvas" | "eventsCanvas">,
): boolean {
  return event.button === 0 && event.shiftKey && isTimelineSelectionEndpoint(event.target, timeline);
}

/** Finish a captured selection gesture and release its deferred selection notification. */
export function finishCapturedSelectionGesture(
  timeline: Pick<
    Timeline,
    "rectangleSelection" | "sweepSelection" | "finishRectangle" | "gestures" | "getSession"
  >,
  event: PointerEvent,
): boolean {
  if (!timeline.rectangleSelection() && !timeline.sweepSelection()) {
    return false;
  }
  if (!timeline.finishRectangle(event)) {
    return false;
  }
  timeline.gestures.finishSelectionHistory(timeline.getSession());
  return true;
}
