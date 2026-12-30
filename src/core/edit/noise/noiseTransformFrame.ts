/** Pure identity comparison for the stage frame used by the noise transform overlay. */

/** Minimal frame shape needed to decide whether the stage overlay must repaint. */
export interface NoiseTransformFrameSnapshot {
  readonly chart: unknown;
  readonly contentRevision: number;
  readonly playing: boolean;
  readonly draftVersion: number;
  readonly seconds: number;
  readonly stageWidth: number;
  readonly stageHeight: number;
  readonly originX: number;
  readonly originY: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

/** Return true when two stage frames have the same rendered content. */
export function sameNoiseTransformFrame(
  left: NoiseTransformFrameSnapshot | null,
  right: NoiseTransformFrameSnapshot,
): boolean {
  if (!left) {
    return false;
  }
  return (
    left.chart === right.chart &&
    left.contentRevision === right.contentRevision &&
    left.playing === right.playing &&
    left.draftVersion === right.draftVersion &&
    Math.abs(left.seconds - right.seconds) < 1e-4 &&
    Math.abs(left.stageWidth - right.stageWidth) < 0.25 &&
    Math.abs(left.stageHeight - right.stageHeight) < 0.25 &&
    Math.abs(left.originX - right.originX) < 0.25 &&
    Math.abs(left.originY - right.originY) < 0.25 &&
    Math.abs(left.scaleX - right.scaleX) < 1e-4 &&
    Math.abs(left.scaleY - right.scaleY) < 1e-4
  );
}
