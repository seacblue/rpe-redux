/**
 * Pure geometry and drag math for direct stage transforms on native noise areas.
 *
 * Formulas mirror `NoiseAreaRuntime`'s clockwise rotation and `rotationAspect`
 * scaling so handle overlays and drag previews match runtime corners to float
 * precision without allocating on every pointer frame.
 */
import {
  blockAreaBounds,
  type BlockArea,
  type BlockAreaEvent,
  type BlockAreaPoint,
} from "../../global/chart/noise/blockArea.ts";
import { NoiseAreaRuntime, type NoiseAreaSample } from "../../global/chart/noise/noiseRuntime.ts";
import { EventTrack, type TempoSource, type TimedEvent } from "../../global/chart/timing/events.ts";

/** Interactive handles exposed around a selected noise area on the stage. */
export type NoiseTransformHandle =
  "move" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw" | "rotate";

/** Sampled transform pose decoupled from runtime event-track objects. */
export interface NoiseTransformPose {
  readonly x: number;
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotation: number;
  readonly baseWidth: number;
  readonly baseHeight: number;
  readonly anchorOffsetX: number;
  readonly anchorOffsetY: number;
}

/** Input describing one pointer drag delta over a transform handle. */
export interface NoiseTransformDragInput {
  readonly handle: NoiseTransformHandle;
  readonly startPoint: BlockAreaPoint;
  readonly currentPoint: BlockAreaPoint;
  readonly rotationAspect: number;
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly snap?: boolean;
  readonly snapGrid?: number;
  readonly rotationSnapDegrees?: number;
  readonly minSize?: number;
}

/** Pose paired with runtime activation state and sampled corner points. */
export interface SampledBlockAreaPose extends NoiseTransformPose {
  readonly state: NoiseAreaSample["state"];
  readonly activation: number;
  readonly invert: boolean;
  readonly corners: [BlockAreaPoint, BlockAreaPoint, BlockAreaPoint, BlockAreaPoint];
}

const DEFAULT_SNAP_GRID = 10;
const DEFAULT_ROTATION_SNAP_DEGREES = 15;
const DEFAULT_MIN_SIZE = 8;
const DEFAULT_ROTATE_HANDLE_DISTANCE = 42;
const TIME_EPSILON = 1e-9;

const HANDLE_SIGNS: Record<
  Exclude<NoiseTransformHandle, "move" | "rotate">,
  readonly [number, number]
> = {
  n: [0, 1],
  ne: [1, 1],
  e: [1, 0],
  se: [1, -1],
  s: [0, -1],
  sw: [-1, -1],
  w: [-1, 0],
  nw: [-1, 1],
};

/** Normalize `rotationAspect` to a positive finite scalar. */
function safeRotationAspect(aspect: number): number {
  return Number.isFinite(aspect) && aspect > TIME_EPSILON ? aspect : 1;
}

/** Remove signed negative zero after rounding or negation. */
function cleanZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

/** Round `value` to the nearest multiple of `step`. */
function snapToStep(value: number, step: number): number {
  return cleanZero(Math.round(value / step) * step);
}

/** Wrap an angle delta in degrees into `(-180, 180]`. */
function shortestAngleDeltaDegrees(delta: number): number {
  let wrapped = ((((delta + 180) % 360) + 360) % 360) - 180;
  if (wrapped === -180) {
    wrapped = 180;
  }
  return cleanZero(wrapped);
}

/** Project a local offset `(dx, dy)` into chart world offset matching `NoiseAreaRuntime`. */
function localToWorldOffset(
  dx: number,
  dy: number,
  rotationDegrees: number,
  aspect: number,
): BlockAreaPoint {
  const angle = (rotationDegrees * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: c * dx + s * dy * aspect,
    y: -(s * dx) / aspect + c * dy,
  };
}

/** Exact inverse projection from chart world offset `(wx, wy)` to local offset. */
function worldToLocalOffset(
  wx: number,
  wy: number,
  rotationDegrees: number,
  aspect: number,
): BlockAreaPoint {
  const angle = (rotationDegrees * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: c * wx - s * aspect * wy,
    y: (s / aspect) * wx + c * wy,
  };
}

/** Compute the clockwise bearing in degrees of `point` relative to `center`. */
function bearingDegrees(
  point: BlockAreaPoint,
  centerX: number,
  centerY: number,
  aspect: number,
): number {
  return (Math.atan2(point.x - centerX, (point.y - centerY) * aspect) * 180) / Math.PI;
}

/** Binary-search a compiled track using `NoiseAreaRuntime`'s `seconds + 1e-9` rule. */
function sampleTrackAtSeconds(
  track: EventTrack<BlockAreaEvent>,
  entries: readonly TimedEvent<BlockAreaEvent>[],
  seconds: number,
  fallback: number,
): number {
  let low = 0;
  let high = entries.length;
  const threshold = seconds + TIME_EPSILON;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (entries[middle].start <= threshold) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const selected = entries[low - 1];
  return selected ? Number(track.sample(selected, seconds)) : fallback;
}

/**
 * Write the four transformed world corners into `out` in place:
 * bottom-left, bottom-right, top-right, top-left.
 *
 * Existing point objects in `out` are reused so hot frame paths perform zero
 * heap allocations once `out` has length 4.
 */
export function computeNoiseTransformCornersInto(
  pose: NoiseTransformPose,
  rotationAspect: number,
  out: BlockAreaPoint[],
): BlockAreaPoint[] {
  const aspect = safeRotationAspect(rotationAspect);
  const cx = pose.x + pose.anchorOffsetX;
  const cy = pose.y + pose.anchorOffsetY;
  const halfW = (pose.scaleX * pose.baseWidth) / 2;
  const halfH = (pose.scaleY * pose.baseHeight) / 2;
  const angle = (pose.rotation * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const sAspect = s * aspect;
  const sOverAspect = s / aspect;

  const p0 = out[0] ?? (out[0] = { x: 0, y: 0 });
  p0.x = cx + c * -halfW + sAspect * -halfH;
  p0.y = cy - sOverAspect * -halfW + c * -halfH;

  const p1 = out[1] ?? (out[1] = { x: 0, y: 0 });
  p1.x = cx + c * halfW + sAspect * -halfH;
  p1.y = cy - sOverAspect * halfW + c * -halfH;

  const p2 = out[2] ?? (out[2] = { x: 0, y: 0 });
  p2.x = cx + c * halfW + sAspect * halfH;
  p2.y = cy - sOverAspect * halfW + c * halfH;

  const p3 = out[3] ?? (out[3] = { x: 0, y: 0 });
  p3.x = cx + c * -halfW + sAspect * halfH;
  p3.y = cy - sOverAspect * -halfW + c * halfH;

  out.length = 4;
  return out;
}

/**
 * Sample a noise area's pose, activation state, and world corners at `seconds`.
 *
 * The anchor offset is derived from the runtime corner centroid minus the
 * sampled translation tracks, guaranteeing that
 * {@link computeNoiseTransformCornersInto} reproduces anchored transforms
 * identically.
 */
export function sampleBlockAreaPose(
  area: BlockArea,
  tempo: TempoSource,
  seconds: number,
  rotationAspect = 1,
): SampledBlockAreaPose {
  const aspect = safeRotationAspect(rotationAspect);
  const bounds = blockAreaBounds(area);
  const runtime = new NoiseAreaRuntime(area, tempo, aspect);
  const sample = runtime.sample(seconds);

  const moveXTrack = new EventTrack(area.moveXEvents, tempo);
  const moveYTrack = new EventTrack(area.moveYEvents, tempo);
  const rotateTrack = new EventTrack(area.rotateEvents, tempo);
  const scaleXTrack = new EventTrack(area.scaleXEvents, tempo);
  const scaleYTrack = new EventTrack(area.scaleYEvents, tempo);

  const x = sampleTrackAtSeconds(moveXTrack, moveXTrack.events, seconds, bounds.centerX);
  const y = sampleTrackAtSeconds(moveYTrack, moveYTrack.events, seconds, bounds.centerY);
  const rotation = sampleTrackAtSeconds(rotateTrack, rotateTrack.events, seconds, 0);
  const scaleX = sampleTrackAtSeconds(scaleXTrack, scaleXTrack.events, seconds, 1);
  const scaleY = sampleTrackAtSeconds(scaleYTrack, scaleYTrack.events, seconds, 1);

  const corners: [BlockAreaPoint, BlockAreaPoint, BlockAreaPoint, BlockAreaPoint] = [
    { x: sample.points[0]?.x ?? 0, y: sample.points[0]?.y ?? 0 },
    { x: sample.points[1]?.x ?? 0, y: sample.points[1]?.y ?? 0 },
    { x: sample.points[2]?.x ?? 0, y: sample.points[2]?.y ?? 0 },
    { x: sample.points[3]?.x ?? 0, y: sample.points[3]?.y ?? 0 },
  ];
  const centroidX = (corners[0].x + corners[1].x + corners[2].x + corners[3].x) / 4;
  const centroidY = (corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4;

  return {
    x,
    y,
    scaleX,
    scaleY,
    rotation,
    baseWidth: bounds.right - bounds.left,
    baseHeight: bounds.top - bounds.bottom,
    anchorOffsetX: centroidX - x,
    anchorOffsetY: centroidY - y,
    state: sample.state,
    activation: sample.activation,
    invert: sample.invert,
    corners,
  };
}

/** Compute world-space positions for all ten transform handles of `pose`. */
export function computeNoiseTransformHandlePoints(
  pose: NoiseTransformPose,
  rotationAspect: number,
  rotateHandleDistance = DEFAULT_ROTATE_HANDLE_DISTANCE,
): Record<NoiseTransformHandle, BlockAreaPoint> {
  const aspect = safeRotationAspect(rotationAspect);
  const cx = pose.x + pose.anchorOffsetX;
  const cy = pose.y + pose.anchorOffsetY;
  const halfW = (pose.scaleX * pose.baseWidth) / 2;
  const halfH = (pose.scaleY * pose.baseHeight) / 2;
  const angle = (pose.rotation * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const sAspect = s * aspect;
  const sOverAspect = s / aspect;

  const project = (dx: number, dy: number): BlockAreaPoint => ({
    x: cx + c * dx + sAspect * dy,
    y: cy - sOverAspect * dx + c * dy,
  });

  return {
    move: { x: cx, y: cy },
    n: project(0, halfH),
    ne: project(halfW, halfH),
    e: project(halfW, 0),
    se: project(halfW, -halfH),
    s: project(0, -halfH),
    sw: project(-halfW, -halfH),
    w: project(-halfW, 0),
    nw: project(-halfW, halfH),
    rotate: project(0, Math.abs(halfH) + rotateHandleDistance),
  };
}

/**
 * Apply one pointer drag gesture relative to `origin` and return the next pose.
 *
 * Edge/corner drags anchor the opposite edge or corner by default (`alt: false`)
 * and scale symmetrically around the centre when `alt` is held. Holding `Shift`
 * temporarily bypasses grid/angle snapping and keeps corner resizing proportional.
 */
export function applyNoiseTransformDrag(
  origin: NoiseTransformPose,
  input: NoiseTransformDragInput,
): NoiseTransformPose {
  const aspect = safeRotationAspect(input.rotationAspect);
  const snapGrid =
    typeof input.snapGrid === "number" && Number.isFinite(input.snapGrid) && input.snapGrid > 0
      ? input.snapGrid
      : DEFAULT_SNAP_GRID;
  const minSize =
    typeof input.minSize === "number" && Number.isFinite(input.minSize) && input.minSize > 0
      ? input.minSize
      : DEFAULT_MIN_SIZE;
  const rotationSnap =
    typeof input.rotationSnapDegrees === "number" &&
    Number.isFinite(input.rotationSnapDegrees) &&
    input.rotationSnapDegrees > 0
      ? input.rotationSnapDegrees
      : DEFAULT_ROTATION_SNAP_DEGREES;
  const shift = Boolean(input.shift);
  const alt = Boolean(input.alt);
  const snap = Boolean(input.snap);

  const cx0 = origin.x + origin.anchorOffsetX;
  const cy0 = origin.y + origin.anchorOffsetY;

  if (input.handle === "move") {
    let nextCx = cx0 + (input.currentPoint.x - input.startPoint.x);
    let nextCy = cy0 + (input.currentPoint.y - input.startPoint.y);
    if (snap && !shift) {
      nextCx = snapToStep(nextCx, snapGrid);
      nextCy = snapToStep(nextCy, snapGrid);
    }
    return {
      ...origin,
      x: cleanZero(nextCx - origin.anchorOffsetX),
      y: cleanZero(nextCy - origin.anchorOffsetY),
    };
  }

  if (input.handle === "rotate") {
    const startDist = Math.hypot(input.startPoint.x - cx0, (input.startPoint.y - cy0) * aspect);
    const currentDist = Math.hypot(
      input.currentPoint.x - cx0,
      (input.currentPoint.y - cy0) * aspect,
    );
    if (startDist <= TIME_EPSILON || currentDist <= TIME_EPSILON) {
      return origin;
    }
    const startAngle = bearingDegrees(input.startPoint, cx0, cy0, aspect);
    const currentAngle = bearingDegrees(input.currentPoint, cx0, cy0, aspect);
    let rotation = origin.rotation + shortestAngleDeltaDegrees(currentAngle - startAngle);
    if (snap && !shift && input.rotationSnapDegrees !== undefined) {
      rotation = snapToStep(rotation, rotationSnap);
    }
    return {
      ...origin,
      rotation: cleanZero(rotation),
    };
  }

  const [hx, hy] = HANDLE_SIGNS[input.handle];
  const signX = origin.scaleX < 0 ? -1 : 1;
  const signY = origin.scaleY < 0 ? -1 : 1;
  const dirX = hx * signX;
  const dirY = hy * signY;
  const w0 = Math.abs(origin.scaleX * origin.baseWidth);
  const h0 = Math.abs(origin.scaleY * origin.baseHeight);
  const canScaleX = hx !== 0 && origin.baseWidth > TIME_EPSILON;
  const canScaleY = hy !== 0 && origin.baseHeight > TIME_EPSILON;
  if (!canScaleX && !canScaleY) {
    return origin;
  }

  const localDelta = worldToLocalOffset(
    input.currentPoint.x - input.startPoint.x,
    input.currentPoint.y - input.startPoint.y,
    origin.rotation,
    aspect,
  );
  const factor = alt ? 2 : 1;
  let newW = canScaleX ? w0 + factor * dirX * localDelta.x : w0;
  let newH = canScaleY ? h0 + factor * dirY * localDelta.y : h0;

  if (snap && !shift) {
    if (canScaleX) {
      newW = snapToStep(newW, snapGrid);
    }
    if (canScaleY) {
      newH = snapToStep(newH, snapGrid);
    }
  }

  if (canScaleX && canScaleY && shift && w0 > TIME_EPSILON && h0 > TIME_EPSILON) {
    const ratioX = newW / w0;
    const ratioY = newH / h0;
    const driver = Math.abs(ratioX - 1) >= Math.abs(ratioY - 1) ? ratioX : ratioY;
    const minRatio = Math.max(minSize / w0, minSize / h0);
    const ratio = Math.max(minRatio, driver);
    newW = w0 * ratio;
    newH = h0 * ratio;
  } else {
    if (canScaleX) {
      newW = Math.max(minSize, newW);
    }
    if (canScaleY) {
      newH = Math.max(minSize, newH);
    }
  }

  let shiftWorldX = 0;
  let shiftWorldY = 0;
  if (!alt) {
    const shiftLocalX = canScaleX ? (dirX * (newW - w0)) / 2 : 0;
    const shiftLocalY = canScaleY ? (dirY * (newH - h0)) / 2 : 0;
    const shiftWorld = localToWorldOffset(shiftLocalX, shiftLocalY, origin.rotation, aspect);
    shiftWorldX = shiftWorld.x;
    shiftWorldY = shiftWorld.y;
  }

  return {
    ...origin,
    x: cleanZero(origin.x + shiftWorldX),
    y: cleanZero(origin.y + shiftWorldY),
    scaleX: canScaleX ? cleanZero((signX * newW) / origin.baseWidth) : origin.scaleX,
    scaleY: canScaleY ? cleanZero((signY * newH) / origin.baseHeight) : origin.scaleY,
  };
}

/** Return absolute rendered width/height and world centre for HUD readouts. */
export function noiseTransformPoseDisplaySize(pose: NoiseTransformPose): {
  readonly width: number;
  readonly height: number;
  readonly centerX: number;
  readonly centerY: number;
} {
  return {
    width: Math.abs(pose.scaleX * pose.baseWidth),
    height: Math.abs(pose.scaleY * pose.baseHeight),
    centerX: pose.x + pose.anchorOffsetX,
    centerY: pose.y + pose.anchorOffsetY,
  };
}
