/** Shared pointer-state comparisons used to avoid redundant timeline invalidation. */
import type { TimelineArea, TimelinePoint } from "../../../../../../core/edit/timeline/types.ts";

/** The pointer-state transition for a pending or active note drag. */
export type PointerDragDisposition = "ignore" | "cancel" | "armed" | "dragging";

/** Return whether a pointer interaction changed any state visible to the timeline. */
export function pointerInteractionChanged(
  previousCursor: TimelinePoint | null | undefined,
  nextCursor: TimelinePoint | null | undefined,
  previousCursorLineIndex: number | undefined,
  nextCursorLineIndex: number | undefined,
  previousHoverArea: TimelineArea | undefined,
  nextHoverArea: TimelineArea | undefined,
): boolean {
  return (
    previousCursor?.x !== nextCursor?.x ||
    previousCursor?.y !== nextCursor?.y ||
    previousCursorLineIndex !== nextCursorLineIndex ||
    previousHoverArea !== nextHoverArea
  );
}

/** Return whether the button that owns a pointer drag remains pressed. */
export function pointerButtonIsPressed(buttons: number | undefined, button = 0): boolean {
  if (buttons === undefined) {
    return false;
  }
  const mask = button === 0 ? 1 : button === 1 ? 4 : button === 2 ? 2 : 0;
  return mask !== 0 && (buttons & mask) !== 0;
}

/** Return whether a pointer moved far enough to activate a drag gesture. */
export function pointerDragThresholdCrossed(
  start: TimelinePoint,
  current: TimelinePoint,
  threshold = 4,
): boolean {
  return Math.hypot(current.x - start.x, current.y - start.y) > threshold;
}

/** Classify one pointer move without mutating timeline or chart state. */
export function pointerDragDisposition({
  ownerPointerId,
  eventPointerId,
  buttons,
  button,
  start,
  current,
  armed,
}: {
  ownerPointerId: number | undefined;
  eventPointerId: number;
  buttons: number | undefined;
  button: number | undefined;
  start: TimelinePoint;
  current: TimelinePoint;
  armed: boolean | undefined;
}): PointerDragDisposition {
  if (ownerPointerId === undefined || ownerPointerId !== eventPointerId) {
    return "ignore";
  }
  if (!pointerButtonIsPressed(buttons, button)) {
    return "cancel";
  }
  if (armed && !pointerDragThresholdCrossed(start, current)) {
    return "armed";
  }
  return "dragging";
}
