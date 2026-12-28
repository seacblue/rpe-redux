/**
 * Shell panel sizes.
 *
 * Each adjustable region stores one unitless scale, presented as a percentage:
 * 1 is 100%, the authored desktop size. A region's box and its contents multiply
 * the same authored pixels by that factor, so resizing a panel never leaves empty
 * space around fixed-size controls. The settings range, the drag seam, and the
 * stylesheet all read this one definition.
 *
 * The authored baseline is the whole size mapping: display density, host, and
 * window size never change a panel behind the user's chosen percentage. A larger
 * window gives its extra room to the workspace. A width panel still stops at its
 * viewport ceiling so the workspace keeps room on a narrow window, and its
 * contents scale down with the box.
 */

/** A shell region whose size the user adjusts. */
export type LayoutRegionId = "toolbar" | "statusbar" | "inspector" | "sidebar" | "progress";

/** Setting key that hides the trailing sidebar rail while keeping its saved size. */
export const LAYOUT_SIDEBAR_HIDDEN_KEY = "layout-sidebar-hidden";

/** One region's setting key, authored size, and the range it may occupy. */
export interface LayoutRegionDefinition {
  /** Settings key that stores the scale as a decimal string. */
  readonly key: string;
  /** Viewport axis the region is measured against. */
  readonly axis: "width" | "height";
  /** The scale a fresh profile starts with, which paints the authored size. */
  readonly defaultScale: number;
  /** The scale the range control and the drag gesture accept. */
  readonly minScale: number;
  readonly maxScale: number;
  /** The size the region and its contents were authored for, in CSS pixels. */
  readonly basePixels: number;
  /** Optional viewport ceiling, in CSS pixels. */
  readonly maxViewportShare?: number;
}

/** A viewport size in CSS pixels. */
export interface LayoutViewport {
  width: number;
  height: number;
}

/** The smallest selectable scale: 25% of the authored size. */
export const MIN_LAYOUT_SCALE = 0.25;

/** The largest selectable scale: 200% of the authored size. */
export const MAX_LAYOUT_SCALE = 2;

/** The scale a fresh profile starts with: 100% of the authored size. */
export const DEFAULT_LAYOUT_SCALE = 1;

/** The reference window width the timeline note scale is authored against. */
export const LAYOUT_REFERENCE_WIDTH = 1440;

/** Every adjustable shell region. The title bar stays a fixed caption row. */
export const LAYOUT_REGIONS: Readonly<Record<LayoutRegionId, LayoutRegionDefinition>> = {
  toolbar: {
    key: "layout-toolbar-scale",
    axis: "height",
    defaultScale: DEFAULT_LAYOUT_SCALE,
    minScale: MIN_LAYOUT_SCALE,
    maxScale: MAX_LAYOUT_SCALE,
    // Two 36px rows, the gap between them, the frame's vertical padding, the row
    // padding, and the 1px frame border. The border does not scale with the rest,
    // so the authored height carries a pixel of slack: at the smallest scale the
    // two rows still fit inside the frame instead of clipping by a fraction of a
    // pixel.
    basePixels: 96,
  },
  statusbar: {
    key: "layout-statusbar-scale",
    axis: "height",
    defaultScale: DEFAULT_LAYOUT_SCALE,
    minScale: MIN_LAYOUT_SCALE,
    maxScale: MAX_LAYOUT_SCALE,
    basePixels: 36,
  },
  inspector: {
    key: "layout-inspector-scale",
    axis: "width",
    defaultScale: DEFAULT_LAYOUT_SCALE,
    minScale: MIN_LAYOUT_SCALE,
    maxScale: MAX_LAYOUT_SCALE,
    basePixels: 400,
    // A wide panel never takes more than this share of the window, so the
    // workspace keeps room at any scale the user picks.
    maxViewportShare: 0.57,
  },
  sidebar: {
    key: "layout-sidebar-scale",
    axis: "width",
    defaultScale: DEFAULT_LAYOUT_SCALE,
    minScale: MIN_LAYOUT_SCALE,
    maxScale: MAX_LAYOUT_SCALE,
    basePixels: 56,
  },
  progress: {
    key: "layout-progress-scale",
    axis: "width",
    defaultScale: DEFAULT_LAYOUT_SCALE,
    minScale: MIN_LAYOUT_SCALE,
    maxScale: MAX_LAYOUT_SCALE,
    // The width the transport card was authored for; the column it sits in is this
    // plus its two inline insets.
    basePixels: 480,
    // The card shares its row with the two toolbar rows, so a wide card leaves
    // nothing for the commands. Half the window is the widest it may claim.
    maxViewportShare: 0.5,
  },
};

/** The viewport dimension a region is measured against. */
function axisSize(region: LayoutRegionDefinition, viewport: LayoutViewport): number {
  return region.axis === "width" ? viewport.width : viewport.height;
}

/** A stored scale's painted value, with unreadable input falling back to the default. */
function requestedScale(region: LayoutRegionDefinition, scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) {
    return region.defaultScale;
  }
  return Math.min(Math.max(scale, region.minScale), region.maxScale);
}

/**
 * The painted pixel range a region may occupy at the current viewport.
 *
 * The range is the region's explicit percentage range. A width panel's maximum
 * is also capped by its share of the viewport so the workspace keeps room on a
 * narrow window.
 */
export function regionBounds(
  region: LayoutRegionDefinition,
  viewport: LayoutViewport,
): { min: number; max: number } {
  const ceiling =
    region.maxViewportShare === undefined
      ? Number.POSITIVE_INFINITY
      : axisSize(region, viewport) * region.maxViewportShare;
  const max = Math.round(Math.min(region.basePixels * region.maxScale, ceiling) * 100) / 100;
  const min = Math.round(Math.min(region.basePixels * region.minScale, max) * 100) / 100;
  return { min: Math.max(min, 0), max: Math.max(max, 0) };
}

/**
 * The painted pixels one scale paints at this viewport.
 *
 * This is the box the stylesheet draws, so the seam and the assistive readout use
 * the same number. A width panel that would cross its viewport ceiling lands on
 * the ceiling instead, and its contents scale down with it.
 */
export function regionPixels(
  region: LayoutRegionDefinition,
  scale: number,
  viewport: LayoutViewport,
): number {
  const requested = region.basePixels * requestedScale(region, scale);
  const { min, max } = regionBounds(region, viewport);
  return Math.min(Math.max(Math.round(requested * 100) / 100, min), max);
}

/**
 * The scale the contents actually paint at.
 *
 * The stored scale is used directly unless the viewport ceiling holds the
 * painted box smaller. The stylesheet publishes this factor as the region's
 * content scale, so the box and everything inside it share one number.
 */
export function regionScale(
  region: LayoutRegionDefinition,
  scale: number,
  viewport: LayoutViewport,
): number {
  if (!(region.basePixels > 0)) {
    return 1;
  }
  const pixels = regionPixels(region, scale, viewport);
  return Math.round((pixels / region.basePixels) * 10000) / 10000;
}

/**
 * The stored scale that paints one pixel size.
 *
 * The result is bounded by the explicit percentage range and the current painted
 * viewport bounds, which keeps a drag at the viewport ceiling from writing a
 * value the control would reject.
 */
export function scaleForPixels(
  region: LayoutRegionDefinition,
  pixels: number,
  viewport: LayoutViewport,
): number {
  if (!(region.basePixels > 0) || !Number.isFinite(pixels)) {
    return region.defaultScale;
  }
  const { min, max } = regionBounds(region, viewport);
  const bounded = Math.min(Math.max(pixels, min), max);
  return Math.min(Math.max(bounded / region.basePixels, region.minScale), region.maxScale);
}

/** A scale as the decimal string the value store and CSS both read. */
export function formatScale(scale: number): string {
  return String(Number(scale.toFixed(4)));
}
