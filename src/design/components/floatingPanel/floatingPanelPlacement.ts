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
  const safeLeft = Number.isFinite(left) ? left : 0;
  const safeTopInput = Number.isFinite(top) ? top : 0;
  const minimumTop = Math.max(0, Number.isFinite(safeTop) ? safeTop : 0);
  const maxLeft = Math.max(0, viewport.width - size.width);
  const maxTop = Math.max(minimumTop, viewport.height - size.height);
  return {
    left: Math.min(Math.max(0, safeLeft), maxLeft),
    top: Math.min(Math.max(minimumTop, safeTopInput), maxTop),
  };
}

/** Clamp a panel size to its configured bounds and the current viewport. */
export function clampFloatingPanelSize(
  size: FloatingPanelSize,
  bounds: FloatingPanelSizeBounds,
  viewport: FloatingPanelViewport,
): FloatingPanelSize {
  const effectiveMinWidth =
    viewport.width > 0 ? Math.min(bounds.min.width, viewport.width) : bounds.min.width;
  const effectiveMinHeight =
    viewport.height > 0 ? Math.min(bounds.min.height, viewport.height) : bounds.min.height;
  const maxWidth = Math.max(
    effectiveMinWidth,
    Math.min(bounds.max?.width ?? viewport.width, viewport.width),
  );
  const maxHeight = Math.max(
    effectiveMinHeight,
    Math.min(bounds.max?.height ?? viewport.height, viewport.height),
  );
  return {
    width: Math.min(Math.max(effectiveMinWidth, size.width), maxWidth),
    height: Math.min(Math.max(effectiveMinHeight, size.height), maxHeight),
  };
}

/**
 * Clamp a resize while keeping the panel's top-left anchor fixed. This is the
 * lower-right resize contract: reaching the viewport edge freezes the size
 * instead of moving the opposite edge back into view.
 */
export function clampFloatingPanelSizeAtPosition(
  size: FloatingPanelSize,
  bounds: FloatingPanelSizeBounds,
  position: { left: number; top: number },
  safeTop: number,
  viewport: FloatingPanelViewport,
): FloatingPanelSize {
  const available = {
    width: Math.max(0, viewport.width - Math.max(0, position.left)),
    height: Math.max(0, viewport.height - Math.max(safeTop, position.top)),
  };
  return clampFloatingPanelSize(size, bounds, {
    width: Math.min(viewport.width, available.width),
    height: Math.min(viewport.height, available.height),
  });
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
