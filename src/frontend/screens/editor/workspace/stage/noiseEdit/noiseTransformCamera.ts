/**
 * Shared ownership handoff for the free camera borrowed by the noise-transform
 * overlay.
 *
 * The lifecycle is module-owned rather than a React ref so another surface can
 * release the overlay's saved view synchronously before borrowing the camera.
 */
import {
  borrowFreeCamera,
  releaseFreeCamera,
  type FreeCameraState,
} from "../freeCamera/freeCamera.ts";

let savedView: FreeCameraState | null = null;

/** Borrow the shared camera once for the active noise-transform overlay. */
export function acquireNoiseTransformCamera(): void {
  if (!savedView) {
    savedView = borrowFreeCamera();
  }
}

/** Return the view captured by the noise-transform overlay, if any. */
export function releaseNoiseTransformCamera(): void {
  const view = savedView;
  savedView = null;
  if (view) {
    releaseFreeCamera(view);
  }
}
