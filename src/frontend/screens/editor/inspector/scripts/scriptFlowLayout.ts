/** Auto-placement for yellow procedure groups: clear spacing with a square-leaning procedure bounds. */

export interface FlowRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface FlowPlacementRequest {
  readonly width: number;
  readonly height: number;
  /** Every already positioned group, including the red main flow, acts as an obstacle. */
  readonly obstacles: readonly FlowRect[];
  /** Existing procedure rectangles only; their union shapes the aspect-ratio preference. */
  readonly procedures: readonly FlowRect[];
  readonly gap?: number;
}

export interface FlowPlacement {
  readonly left: number;
  readonly top: number;
}

function separated(a: FlowRect, b: FlowRect, gap: number): boolean {
  return (
    a.left >= b.left + b.width + gap ||
    a.left + a.width + gap <= b.left ||
    a.top >= b.top + b.height + gap ||
    a.top + a.height + gap <= b.top
  );
}

function bounds(rects: readonly FlowRect[]): FlowRect {
  if (rects.length === 0) {
    return { left: 0, top: 0, width: 0, height: 0 };
  }
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const rect of rects) {
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.left + rect.width);
    bottom = Math.max(bottom, rect.top + rect.height);
  }
  return { left, top, width: right - left, height: bottom - top };
}

function gapDistance(a: FlowRect, b: FlowRect): number {
  const dx = Math.max(b.left - (a.left + a.width), a.left - (b.left + b.width), 0);
  const dy = Math.max(b.top - (a.top + a.height), a.top - (b.top + b.height), 0);
  return Math.hypot(dx, dy);
}

/** Choose a non-overlapping position with at least `gap` clearance from every existing group. */
export function placeFlowGroup(request: FlowPlacementRequest): FlowPlacement {
  const gap = request.gap ?? 64;
  const { width, height, obstacles, procedures } = request;
  const candidatesX = new Set<number>([0]);
  const candidatesY = new Set<number>([0]);
  for (const rect of obstacles) {
    candidatesX.add(rect.left);
    candidatesX.add(rect.left + rect.width / 2 - width / 2);
    candidatesX.add(rect.left + rect.width - width);
    candidatesX.add(rect.left + rect.width + gap);
    candidatesX.add(rect.left - gap - width);
    candidatesY.add(rect.top);
    candidatesY.add(rect.top + rect.height / 2 - height / 2);
    candidatesY.add(rect.top + rect.height - height);
    candidatesY.add(rect.top + rect.height + gap);
    candidatesY.add(rect.top - gap - height);
  }
  const main = obstacles[0];
  if (main && procedures.length === 0) {
    const rightOfMain: FlowRect = {
      left: main.left + main.width + gap,
      top: main.top,
      width,
      height,
    };
    if (obstacles.every((rect) => separated(rightOfMain, rect, gap))) {
      return { left: rightOfMain.left, top: rightOfMain.top };
    }
  }
  let best: { left: number; top: number; score: number } | null = null;
  for (const left of candidatesX) {
    for (const top of candidatesY) {
      const candidate: FlowRect = { left, top, width, height };
      if (!obstacles.every((rect) => separated(candidate, rect, gap))) {
        continue;
      }
      const procedureBounds = bounds([...procedures, candidate]);
      const aspect =
        procedureBounds.width > 0 && procedureBounds.height > 0
          ? procedureBounds.width / procedureBounds.height
          : 1;
      const aspectPenalty = Math.abs(Math.log(aspect));
      const compactness = procedureBounds.width * procedureBounds.height;
      const distanceFromMain = main ? gapDistance(candidate, main) : 0;
      const alignPenalty = main
        ? Math.abs(top - main.top) * 0.01 + Math.abs(left - (main.left + main.width + gap)) * 0.001
        : 0;
      const score = aspectPenalty * 1_000_000 + compactness + distanceFromMain * 2 + alignPenalty;
      if (!best || score < best.score) {
        best = { left, top, score };
      }
    }
  }
  if (best) {
    return { left: best.left, top: best.top };
  }
  const occupied = bounds(obstacles);
  return { left: occupied.left + occupied.width + gap, top: occupied.top };
}
