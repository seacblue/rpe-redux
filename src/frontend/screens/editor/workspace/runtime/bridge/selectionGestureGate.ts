/**
 * Decides whether a batch preview may be replanned right now.
 *
 * A sweep or a marquee publishes a new selection on every pointer move, and a
 * replan costs the whole batch: the ghost chart, its paint order, and the plan
 * for every selected object. The panel is not readable mid-gesture, and the
 * gesture publishes once more after it releases the pointer, so the plan belongs
 * on the final selection instead of on each intermediate one.
 */

/** The live-gesture queries a timeline exposes to the publication bridge. */
export interface SelectionGestureSource {
  /** The marquee drag while one owns the pointer, otherwise null. */
  rectangleSelection(): unknown;
  /** The freehand sweep while one owns the pointer, otherwise null. */
  sweepSelection(): unknown;
}

/** True while a marquee or sweep is still choosing the selection. */
export function selectionGestureActive(source: SelectionGestureSource): boolean {
  return Boolean(source.rectangleSelection() || source.sweepSelection());
}
