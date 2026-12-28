// The performance HUD resize math: stable pointer deltas, viewport clamping,
// and corner resizing that never depends on a partially-rendered DOM frame.

import type { PerformanceHudPosition, PerformanceHudSize } from "./performanceHud.ts";

const MIN_PANEL_WIDTH = 360;
const MIN_PANEL_HEIGHT = 220;

export type PerformanceHudResizeEdge =
  "top" | "right" | "bottom" | "left" | "top-left" | "top-right" | "bottom-left" | "bottom-right";

export interface PerformanceHudResizeInput {
  edge: PerformanceHudResizeEdge;
  startX: number;
  startY: number;
  startSize: PerformanceHudSize;
  startPosition: PerformanceHudPosition;
}

interface PerformanceHudResizeAvailability {
  width: number;
  height: number;
}

/** Returns whether an edge changes the corresponding axis from its origin. */
function hasResizeEdge(
  edge: PerformanceHudResizeEdge,
  side: "left" | "right" | "top" | "bottom",
): boolean {
  return edge === side || edge.startsWith(`${side}-`) || edge.endsWith(`-${side}`);
}

/** Keeps a HUD position inside the viewport using the size being rendered. */
export function clampPerformanceHudPosition(
  position: PerformanceHudPosition,
  viewport: { width: number; height: number },
  size: PerformanceHudSize,
): PerformanceHudPosition {
  return {
    x: Math.min(Math.max(0, position.x), Math.max(0, viewport.width - size.width)),
    y: Math.min(Math.max(0, position.y), Math.max(0, viewport.height - size.height)),
  };
}

/** Keeps a user-resized HUD inside the viewport's practical bounds. */
export function clampPerformanceHudSize(
  size: PerformanceHudSize,
  viewport: { width: number; height: number },
  aspectRatio: number,
  available?: PerformanceHudResizeAvailability,
): PerformanceHudSize {
  const ratio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1.5;
  const maxWidth = Math.max(
    MIN_PANEL_WIDTH,
    Math.min(viewport.width - 32, available?.width ?? Number.POSITIVE_INFINITY),
  );
  const maxHeight = Math.max(
    MIN_PANEL_HEIGHT,
    Math.min(viewport.height - 16, available?.height ?? Number.POSITIVE_INFINITY),
  );
  const minWidth = Math.min(MIN_PANEL_WIDTH, maxWidth, maxHeight * ratio);
  const minHeight = Math.min(MIN_PANEL_HEIGHT, maxHeight, maxWidth / ratio);
  let nextWidth = Math.min(Math.max(minWidth, size.width), maxWidth);
  let nextHeight = nextWidth / ratio;
  if (nextHeight > maxHeight) {
    nextHeight = maxHeight;
    nextWidth = nextHeight * ratio;
  }
  if (nextHeight < minHeight) {
    nextHeight = minHeight;
    nextWidth = nextHeight * ratio;
  }
  return { width: nextWidth, height: nextHeight };
}

/**
 * Calculates one resize frame from the original pointer and panel rectangles.
 * Corner drags use the larger normalized delta continuously, so tiny pointer
 * noise cannot switch the active axis and make the border jump.
 */
export function resizePerformanceHud(
  input: PerformanceHudResizeInput,
  pointer: { x: number; y: number },
  viewport: { width: number; height: number },
): { size: PerformanceHudSize; position: PerformanceHudPosition } {
  const deltaX = pointer.x - input.startX;
  const deltaY = pointer.y - input.startY;
  const growsLeft = hasResizeEdge(input.edge, "left");
  const growsTop = hasResizeEdge(input.edge, "top");
  const changesHorizontal = hasResizeEdge(input.edge, "left") || hasResizeEdge(input.edge, "right");
  const changesVertical = hasResizeEdge(input.edge, "top") || hasResizeEdge(input.edge, "bottom");
  const proposedWidth = input.startSize.width + (growsLeft ? -deltaX : deltaX);
  const proposedHeight = input.startSize.height + (growsTop ? -deltaY : deltaY);
  const aspectRatio = input.startSize.width / input.startSize.height;
  const verticalAsWidthDelta = (proposedHeight - input.startSize.height) * aspectRatio;
  const horizontalDelta = proposedWidth - input.startSize.width;
  const available = {
    width: growsLeft
      ? input.startPosition.x + input.startSize.width
      : viewport.width - input.startPosition.x,
    height: growsTop
      ? input.startPosition.y + input.startSize.height
      : viewport.height - input.startPosition.y,
  };
  const primary =
    changesHorizontal && changesVertical
      ? input.startSize.width +
        (horizontalDelta * verticalAsWidthDelta >= 0
          ? Math.abs(horizontalDelta) >= Math.abs(verticalAsWidthDelta)
            ? horizontalDelta
            : verticalAsWidthDelta
          : (horizontalDelta + verticalAsWidthDelta) / 2)
      : changesHorizontal
        ? proposedWidth
        : proposedHeight * aspectRatio;
  const size = clampPerformanceHudSize(
    { width: primary, height: primary / aspectRatio },
    viewport,
    aspectRatio,
    available,
  );
  const nextPosition = {
    x: growsLeft
      ? input.startPosition.x + input.startSize.width - size.width
      : input.startPosition.x,
    y: growsTop
      ? input.startPosition.y + input.startSize.height - size.height
      : input.startPosition.y,
  };
  return {
    size,
    position: clampPerformanceHudPosition(nextPosition, viewport, size),
  };
}
