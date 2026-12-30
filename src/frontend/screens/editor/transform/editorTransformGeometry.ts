/** Shared screen-space geometry for editor transform frames and their handles. */

/** A point in the editor overlay's local CSS-pixel coordinate space. */
export interface TransformScreenPoint {
  readonly x: number;
  readonly y: number;
}

/** The eight resize grips shared by curve and noise editing. */
export type TransformBoxHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** Resize grips in paint order, with corners last in hit-test consumers. */
export const TRANSFORM_BOX_HANDLES: readonly TransformBoxHandle[] = [
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
];

/** The four grips that represent corners rather than edges. */
export const TRANSFORM_CORNER_HANDLES: ReadonlySet<TransformBoxHandle> = new Set([
  "nw",
  "ne",
  "se",
  "sw",
]);

/** Shared screen-space gap between the frame's top edge and rotation handle. */
export const TRANSFORM_ROTATE_HANDLE_GAP_PX = 28;

/** An axis-aligned screen-space rectangle used to build an editor frame. */
export interface TransformScreenBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Complete screen-space frame geometry consumed by `EditorTransformGizmo`. */
export interface EditorTransformBox {
  readonly corners: readonly [
    TransformScreenPoint,
    TransformScreenPoint,
    TransformScreenPoint,
    TransformScreenPoint,
  ];
  readonly center: TransformScreenPoint;
  readonly rotationStemStart: TransformScreenPoint;
  readonly rotationHandle: TransformScreenPoint;
  readonly handles: Readonly<Record<TransformBoxHandle, TransformScreenPoint>>;
}

const HANDLE_BASE_ANGLES: Record<TransformBoxHandle, number> = {
  n: 0,
  ne: 45,
  e: 90,
  se: 135,
  s: 180,
  sw: 225,
  w: 270,
  nw: 315,
};

/**
 * Build one consistent frame, eight grips, and the top rotation stem from a
 * screen-space rectangle. `padding` is the gap between content bounds and the
 * visible frame; `rotationGap` is measured in CSS pixels.
 */
export function buildAxisAlignedTransformBox(
  bounds: TransformScreenBounds,
  padding = 6,
  rotationGap = TRANSFORM_ROTATE_HANDLE_GAP_PX,
): EditorTransformBox {
  const left = Math.min(bounds.left, bounds.right) - padding;
  const right = Math.max(bounds.left, bounds.right) + padding;
  const top = Math.min(bounds.top, bounds.bottom) - padding;
  const bottom = Math.max(bounds.top, bounds.bottom) + padding;
  const center = { x: (left + right) / 2, y: (top + bottom) / 2 };
  const topCenter = { x: center.x, y: top };
  const handles: Record<TransformBoxHandle, TransformScreenPoint> = {
    nw: { x: left, y: top },
    n: { x: center.x, y: top },
    ne: { x: right, y: top },
    e: { x: right, y: center.y },
    se: { x: right, y: bottom },
    s: { x: center.x, y: bottom },
    sw: { x: left, y: bottom },
    w: { x: left, y: center.y },
  };
  return {
    corners: [handles.nw, handles.ne, handles.se, handles.sw],
    center,
    rotationStemStart: topCenter,
    rotationHandle: { x: center.x, y: top - rotationGap },
    handles,
  };
}

/** Resolve the cursor for a resize grip after the frame has rotated. */
export function cursorForTransformResizeHandle(
  handle: TransformBoxHandle,
  rotationDegrees: number,
): string {
  const angle = (((HANDLE_BASE_ANGLES[handle] + rotationDegrees) % 180) + 180) % 180;
  if (angle < 22.5 || angle >= 157.5) {
    return "ns-resize";
  }
  if (angle < 67.5) {
    return "nesw-resize";
  }
  if (angle < 112.5) {
    return "ew-resize";
  }
  return "nwse-resize";
}

/** Return a stable key for a curve node or control point. */
export function transformPointKey(segmentIndex: number, field: string): string {
  return `${segmentIndex}:${field}`;
}
