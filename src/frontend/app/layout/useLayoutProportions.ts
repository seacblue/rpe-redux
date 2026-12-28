/**
 * React binding for the shell's panel sizes.
 *
 * The stored scale values and the factors their contents actually paint at are
 * published on the document root, so the stylesheet can derive every panel size
 * without a layout pass in JavaScript. The content factor is the stored scale,
 * reduced only when a width panel meets its viewport ceiling; the box and
 * everything inside it read that one number.
 *
 * The seam on each panel edits painted pixels and stores the equivalent scale,
 * which is what keeps a drag and the settings slider writing one value.
 */
import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";
import { values } from "../../../core/state/values.ts";
import { useSetting } from "../../screens/settings/useSetting.ts";
import {
  LAYOUT_REGIONS,
  formatScale,
  regionBounds,
  regionPixels,
  regionScale,
  scaleForPixels,
  type LayoutRegionId,
  type LayoutViewport,
} from "../../../core/shell/layoutProportions.ts";

/** Subscribe to window size changes that can move a width panel's viewport ceiling. */
function subscribeViewport(listener: () => void): () => void {
  window.addEventListener("resize", listener);
  return () => {
    window.removeEventListener("resize", listener);
  };
}

/** Read the viewport size React re-renders against. */
export function useViewportSize(): LayoutViewport {
  const width = useSyncExternalStore(
    subscribeViewport,
    () => window.innerWidth,
    () => window.innerWidth,
  );
  const height = useSyncExternalStore(
    subscribeViewport,
    () => window.innerHeight,
    () => window.innerHeight,
  );
  return { width, height };
}

/** One region's live size and the write its seam performs. */
export interface LayoutRegionController {
  /** The painted size in CSS pixels. */
  value: number;
  min: number;
  max: number;
  /** The painted size restored by a double click. */
  defaultValue: number;
  /** The factor the region's own contents paint at. */
  contentScale: number;
  /** Store a proposed painted pixel size as the equivalent scale. */
  setPixels(pixels: number): void;
}

/**
 * Publish every region's stored scale and its painted content factor.
 *
 * One pair of custom properties per region carries the numbers: the stylesheet
 * multiplies the authored size by the content factor, so the box and its contents
 * cannot drift apart. The stored scale stays published for the settings row and
 * for the fallback the stylesheet uses before this effect runs.
 */
export function useLayoutProportions(): void {
  const toolbar = useSetting<string>(
    LAYOUT_REGIONS.toolbar.key,
    formatScale(LAYOUT_REGIONS.toolbar.defaultScale),
  );
  const statusbar = useSetting<string>(
    LAYOUT_REGIONS.statusbar.key,
    formatScale(LAYOUT_REGIONS.statusbar.defaultScale),
  );
  const inspector = useSetting<string>(
    LAYOUT_REGIONS.inspector.key,
    formatScale(LAYOUT_REGIONS.inspector.defaultScale),
  );
  const sidebar = useSetting<string>(
    LAYOUT_REGIONS.sidebar.key,
    formatScale(LAYOUT_REGIONS.sidebar.defaultScale),
  );
  const progress = useSetting<string>(
    LAYOUT_REGIONS.progress.key,
    formatScale(LAYOUT_REGIONS.progress.defaultScale),
  );
  const { width, height } = useViewportSize();
  useLayoutEffect(() => {
    const viewport = { width, height };
    const style = document.documentElement.style;
    const publish = (id: LayoutRegionId, stored: string) => {
      const region = LAYOUT_REGIONS[id];
      style.setProperty(`--layout-${id}-scale`, stored);
      style.setProperty(
        `--layout-${id}-content-scale`,
        formatScale(regionScale(region, Number(stored), viewport)),
      );
    };
    publish("toolbar", toolbar);
    publish("statusbar", statusbar);
    publish("inspector", inspector);
    publish("sidebar", sidebar);
    publish("progress", progress);
    return () => {
      for (const id of Object.keys(LAYOUT_REGIONS) as LayoutRegionId[]) {
        style.removeProperty(`--layout-${id}-scale`);
        style.removeProperty(`--layout-${id}-content-scale`);
      }
    };
  }, [width, height, toolbar, statusbar, inspector, sidebar, progress]);
}

/**
 * Read one region's scale as the live controller its splitter edits.
 *
 * The stored scale is shown as a percentage in the settings row; a drag maps
 * its painted pixels back to the same value.
 */
export function useLayoutRegion(
  id: LayoutRegionId,
  viewport: LayoutViewport,
): LayoutRegionController {
  const region = LAYOUT_REGIONS[id];
  const stored = useSetting<string>(region.key, formatScale(region.defaultScale));
  const scale = Number(stored);
  const { min, max } = regionBounds(region, viewport);
  const { width, height } = viewport;
  const setPixels = useCallback(
    (pixels: number) => {
      const next = scaleForPixels(region, pixels, { width, height });
      values.byId.set(region.key, formatScale(next));
    },
    [region, width, height],
  );
  return {
    value: regionPixels(region, scale, viewport),
    min,
    max,
    defaultValue: regionPixels(region, region.defaultScale, viewport),
    contentScale: regionScale(region, scale, viewport),
    setPixels,
  };
}
