/**
 * Shared backing-store sizing for Canvas2D and WebGL editor surfaces.
 *
 * Both backends cap device-pixel ratios and convert logical CSS measurements to
 * physical canvas pixels through this module. Each backend keeps its own
 * transform, viewport, and surface lifetime rules.
 */

/** Highest device-pixel ratio used for a canvas backing store. */
export const MAX_CANVAS_PIXEL_RATIO = 2;

/** Logical CSS-pixel dimensions shared by both backends. */
export interface CanvasMeasurement {
  readonly width: number;
  readonly height: number;
}

/** Physical backing-store dimensions plus the capped ratio that produced them. */
export interface CanvasBackingStore extends CanvasMeasurement {
  readonly ratio: number;
}

/**
 * Cap a device-pixel ratio for a canvas backing store.
 *
 * Non-finite and non-positive inputs fall back to 1 before the shared upper
 * bound applies, so a misreported display ratio never allocates an invalid or
 * oversized surface.
 */
export function canvasPixelRatio(ratio = globalThis.devicePixelRatio || 1): number {
  const value = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  return Math.min(MAX_CANVAS_PIXEL_RATIO, value);
}

/**
 * Compute the physical backing-store size for one logical measurement.
 *
 * The ratio is capped by `canvasPixelRatio`, and every axis keeps at least one
 * physical pixel so a zero-sized layout never produces an invalid store.
 */
export function canvasBackingStoreSize(
  measurement: CanvasMeasurement,
  ratio = canvasPixelRatio(),
): CanvasBackingStore {
  const capped = canvasPixelRatio(ratio);
  return {
    width: Math.max(1, Math.round(measurement.width * capped)),
    height: Math.max(1, Math.round(measurement.height * capped)),
    ratio: capped,
  };
}

/**
 * Apply a capped backing-store size without touching the rendering transform.
 *
 * An explicit ratio lets adaptive GPU layers reduce pixel work without changing
 * their logical CSS geometry. The canvas dimensions are only reassigned when a
 * physical axis changes.
 */
export function sizeCanvasBackingStore(
  canvas: HTMLCanvasElement,
  measurement: CanvasMeasurement,
  ratio = canvasPixelRatio(),
): CanvasBackingStore {
  const size = canvasBackingStoreSize(measurement, ratio);
  if (canvas.width !== size.width || canvas.height !== size.height) {
    canvas.width = size.width;
    canvas.height = size.height;
  }
  return size;
}
