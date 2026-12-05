/** Pure viewport geometry shared by draggable floating panels and their tests. */

/** Measured size of a floating panel. */
export interface FloatingPanelSize {
  width: number;
  height: number;
}

/** Viewport dimensions used to clamp a panel position. */
export interface FloatingPanelViewport {
  width: number;
  height: number;
}

/** Minimum and maximum dimensions accepted by a resizable floating panel. */
export interface FloatingPanelSizeBounds {
  min: FloatingPanelSize;
  max?: FloatingPanelSize;
}

/** Clamp a panel's top-left point below the host chrome and inside the viewport. */
export function clampFloatingPanelPosition(
  left: number,
  top: number,
  size: FloatingPanelSize,
  safeTop: number,
  viewport: FloatingPanelViewport,
): { left: number; top: number } {
  const minimumTop = Math.max(0, safeTop);
  const maxLeft = Math.max(0, viewport.width - size.width);
  const maxTop = Math.max(minimumTop, viewport.height - size.height);
  return {
    left: Math.min(Math.max(0, left), maxLeft),
    top: Math.min(Math.max(minimumTop, top), maxTop),
  };
}

/** Clamp a panel size to its configured bounds and the current viewport. */
export function clampFloatingPanelSize(
  size: FloatingPanelSize,
  bounds: FloatingPanelSizeBounds,
  viewport: FloatingPanelViewport,
): FloatingPanelSize {
  const maxWidth = Math.max(
    bounds.min.width,
    Math.min(bounds.max?.width ?? viewport.width, viewport.width),
  );
  const maxHeight = Math.max(
    bounds.min.height,
    Math.min(bounds.max?.height ?? viewport.height, viewport.height),
  );
  return {
    width: Math.min(Math.max(bounds.min.width, size.width), maxWidth),
    height: Math.min(Math.max(bounds.min.height, size.height), maxHeight),
  };
}

/** Place a panel in the centre of the usable viewport before the first drag. */
export function centerFloatingPanel(
  size: FloatingPanelSize,
  safeTop: number,
  viewport: FloatingPanelViewport,
): { left: number; top: number } {
  return clampFloatingPanelPosition(
    (viewport.width - size.width) / 2,
    safeTop + (viewport.height - safeTop - size.height) / 2,
    size,
    safeTop,
    viewport,
  );
}
