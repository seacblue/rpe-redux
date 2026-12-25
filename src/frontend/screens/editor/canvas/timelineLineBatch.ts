/**
 * WebGL2 instanced rectangles for timeline grid lines and playheads.
 *
 * The batch owns only GPU resources and packed line instances. Text, labels,
 * hit testing, and Canvas2D fallback drawing remain outside this module.
 *
 * The GPU rasterizes a quad at pixel centres, so a fractional beat-line
 * thickness or playhead position would pop between neighbouring rows while the
 * timeline scrolls. `addRect` therefore splits each rect into backing-pixel
 * aligned slices weighted by their pixel-area overlap, which keeps thin lines
 * steady at fractional zoom and display scales without multisampling the whole
 * surface.
 */
import {
  FLAT_COLOR_FRAGMENT_SOURCE,
  InstancedQuadBatch,
  type InstanceBatchAttribute,
} from "./instancedBatch.ts";
import { renderProfileMark } from "../../../../core/diagnostics/renderMetrics.ts";

const INSTANCE_STRIDE = 8;

/** Instance attributes of the line shader, in binding order. */
const INSTANCE_ATTRIBUTES: readonly InstanceBatchAttribute[] = [
  { name: "a_rect", size: 4, offsetFloats: 0 },
  { name: "a_color", size: 4, offsetFloats: 4 },
];

/** Maximum pixel-aligned slices one axis of a rect can split into. */
const MAX_AXIS_SLICES = 3;

/** One backing-pixel aligned slice of a rect, with its 0–1 coverage weight. */
export interface CoveredLineRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly coverage: number;
}

/**
 * Cover the device-pixel interval `[from, to]` with pixel-aligned slices.
 *
 * A fractional end contributes one whole edge pixel with a partial weight, the
 * interior collapses into one whole-pixel run with weight 1, and the pixel
 * index, pixel count and per-pixel coverage weight are written into the
 * supplied scratch arrays. Returns the number of slices.
 */
function sliceAxis(
  from: number,
  to: number,
  starts: Float64Array,
  sizes: Float64Array,
  weights: Float64Array,
): number {
  if (!(to > from)) {
    return 0;
  }
  let count = 0;
  let cursor = from;
  const floorFrom = Math.floor(from);
  if (from > floorFrom) {
    const end = Math.min(to, floorFrom + 1);
    starts[count] = floorFrom;
    sizes[count] = 1;
    weights[count] = end - from;
    count += 1;
    cursor = end;
  }
  if (cursor < to) {
    const fullEnd = Math.floor(to);
    if (fullEnd > cursor) {
      starts[count] = cursor;
      sizes[count] = fullEnd - cursor;
      weights[count] = 1;
      count += 1;
      cursor = fullEnd;
    }
    if (to > cursor) {
      starts[count] = cursor;
      sizes[count] = 1;
      weights[count] = to - cursor;
      count += 1;
    }
  }
  return count;
}

/**
 * Split a logical-pixel rectangle into backing-pixel aligned slices.
 *
 * Each slice lies on whole device pixels and carries the fraction of its pixel
 * area that the original rectangle overlaps. Blending those slices reproduces
 * the linear coverage a box filter gives, instead of the point-sampled
 * zero-order result of rasterizing the unsplit quad. Aligned rectangles return
 * a single slice with coverage 1; empty or non-finite input returns no slices.
 */
export function splitRectCoverage(
  x: number,
  y: number,
  width: number,
  height: number,
  scaleX: number,
  scaleY: number,
): CoveredLineRect[] {
  if (
    !(width > 0) ||
    !(height > 0) ||
    !(scaleX > 0) ||
    !(scaleY > 0) ||
    ![x, y, width, height, scaleX, scaleY].every(Number.isFinite)
  ) {
    return [];
  }
  const xStarts = new Float64Array(MAX_AXIS_SLICES);
  const xSizes = new Float64Array(MAX_AXIS_SLICES);
  const xWeights = new Float64Array(MAX_AXIS_SLICES);
  const yStarts = new Float64Array(MAX_AXIS_SLICES);
  const ySizes = new Float64Array(MAX_AXIS_SLICES);
  const yWeights = new Float64Array(MAX_AXIS_SLICES);
  const xCount = sliceAxis(x * scaleX, (x + width) * scaleX, xStarts, xSizes, xWeights);
  const yCount = sliceAxis(y * scaleY, (y + height) * scaleY, yStarts, ySizes, yWeights);
  const slices: CoveredLineRect[] = [];
  for (let yi = 0; yi < yCount; yi += 1) {
    for (let xi = 0; xi < xCount; xi += 1) {
      const widthDev = xSizes[xi];
      const heightDev = ySizes[yi];
      slices.push({
        x: xStarts[xi] / scaleX,
        y: yStarts[yi] / scaleY,
        width: widthDev / scaleX,
        height: heightDev / scaleY,
        coverage: xWeights[xi] * yWeights[yi],
      });
    }
  }
  return slices;
}

/** GPU batch for horizontal and vertical timeline rectangles. */
export class TimelineLineBatch extends InstancedQuadBatch {
  private retainedKey: string | null = null;
  private readonly xSliceStarts = new Float64Array(MAX_AXIS_SLICES);
  private readonly xSliceSizes = new Float64Array(MAX_AXIS_SLICES);
  private readonly xSliceWeights = new Float64Array(MAX_AXIS_SLICES);
  private readonly ySliceStarts = new Float64Array(MAX_AXIS_SLICES);
  private readonly ySliceSizes = new Float64Array(MAX_AXIS_SLICES);
  private readonly ySliceWeights = new Float64Array(MAX_AXIS_SLICES);

  /** Create the line batch; Canvas2D remains the caller-owned fallback. */
  constructor(canvas: HTMLCanvasElement) {
    super(canvas, INSTANCE_STRIDE, INSTANCE_ATTRIBUTES);
    this.initializeBatch();
  }

  /** Drop only the queued instances before a new frame. */
  clear(): void {
    this.retainedKey = null;
    this.clearQueuedInstances();
  }

  /** Begin a static frame only when its geometry or surface dimensions changed. */
  beginRetained(width: number, height: number, key: string): boolean {
    if (this.retainedKey === key && this.isActive()) {
      return false;
    }
    this.retainedKey = key;
    renderProfileMark("timeline.line.begin");
    return super.begin(width, height);
  }

  /** Begin a non-retained frame and invalidate the static packet identity. */
  begin(width: number, height: number): boolean {
    this.retainedKey = null;
    renderProfileMark("timeline.line.begin");
    return super.begin(width, height);
  }

  /** Upload and draw one line batch, marking the real browser profile boundary. */
  finish(): void {
    renderProfileMark("timeline.line.finish.start");
    super.finish();
    renderProfileMark("timeline.line.finish.end");
  }

  /**
   * Queue one axis-aligned rectangle in CSS-pixel coordinates.
   *
   * The rect is sliced on backing-pixel boundaries and each slice receives its
   * pixel-area coverage as an alpha multiplier, so subpixel lines and fractional
   * display scales stay smooth instead of jumping between whole pixel rows.
   */
  addRect(x: number, y: number, width: number, height: number, color: string, alpha = 1): void {
    if (!this.isActive() || width <= 0 || height <= 0) {
      return;
    }
    const scaleX = this.canvas.width / Math.max(1, this.width);
    const scaleY = this.canvas.height / Math.max(1, this.height);
    if (!(scaleX > 0) || !(scaleY > 0) || ![x, y, width, height].every(Number.isFinite)) {
      return;
    }
    const xCount = sliceAxis(
      x * scaleX,
      (x + width) * scaleX,
      this.xSliceStarts,
      this.xSliceSizes,
      this.xSliceWeights,
    );
    const yCount = sliceAxis(
      y * scaleY,
      (y + height) * scaleY,
      this.ySliceStarts,
      this.ySliceSizes,
      this.ySliceWeights,
    );
    if (!xCount || !yCount) {
      return;
    }
    const channels = this.colorChannels(color);
    const baseAlpha = channels[3] * Math.max(0, Math.min(1, alpha));
    if (!(baseAlpha > 0)) {
      return;
    }
    for (let yi = 0; yi < yCount; yi += 1) {
      const sliceY = this.ySliceStarts[yi] / scaleY;
      const sliceHeight = this.ySliceSizes[yi] / scaleY;
      const yWeight = this.ySliceWeights[yi];
      for (let xi = 0; xi < xCount; xi += 1) {
        const offset = this.reserveInstance();
        const instances = this.instances;
        instances[offset] = this.xSliceStarts[xi] / scaleX;
        instances[offset + 1] = sliceY;
        instances[offset + 2] = this.xSliceSizes[xi] / scaleX;
        instances[offset + 3] = sliceHeight;
        instances[offset + 4] = channels[0];
        instances[offset + 5] = channels[1];
        instances[offset + 6] = channels[2];
        instances[offset + 7] = baseAlpha * this.xSliceWeights[xi] * yWeight;
      }
    }
  }

  protected vertexSource(): string {
    return `#version 300 es
          in vec2 a_corner;
          in vec4 a_rect;
          in vec4 a_color;
          uniform vec2 u_resolution;
          out vec4 v_color;
          void main() {
            vec2 pixel = a_rect.xy + a_corner * a_rect.zw;
            vec2 clip = pixel / u_resolution * 2.0 - 1.0;
            gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
            v_color = a_color;
          }
        `;
  }

  protected fragmentSource(): string {
    return FLAT_COLOR_FRAGMENT_SOURCE;
  }
}
