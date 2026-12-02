/** Pure AST list operations shared by the script editor and its regression tests. */
export {
  insertStepAtTarget,
  insertionTargetAfter,
  insertionTargetsForStep,
} from "./scriptStepTreeModel.ts";

/** A location inside one of the public control-flow child lists. */
export type ScriptStepPathPart = {
  readonly branch: "root" | "then" | "else" | "steps";
  readonly index: number;
};

/** A path used only during one script-editor session. */
export type ScriptStepPath = readonly ScriptStepPathPart[];

/** A session-only insertion position; it is never serialized into a script. */
export type InsertionTarget = {
  readonly listOwner: string | null;
  readonly branch: ScriptStepPathPart["branch"];
  readonly index: number;
};

/** Return whether a pointer started inside the visible surface of this step. */
export function isStepSurfacePointerTarget(
  target: Pick<Element, "closest"> | null,
  currentTarget: Element,
): boolean {
  const surface = target?.closest(".redux-script-step-surface");
  return surface?.closest("[data-script-step-id]") === currentTarget;
}

/** A point in the editor's unbounded canvas coordinate system. */
export type CanvasPoint = {
  readonly x: number;
  readonly y: number;
};

/** A rectangle in the editor canvas coordinate system used for connector routing. */
export type CanvasRect = CanvasPoint & {
  readonly width: number;
  readonly height: number;
};

/** A rectangle measured in client coordinates. */
export type ClientRectLike = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

/** Return whether the available viewport became smaller in either dimension. */
export function viewportShrank(previous: ClientRectLike | null, next: ClientRectLike): boolean {
  if (!previous) {
    return false;
  }
  return next.width < previous.width - 0.5 || next.height < previous.height - 0.5;
}

/** The side of a rectangle used to attach the embedded editor connector. */
export type ConnectorSide = "right" | "left" | "bottom" | "top";

/** Choose the connector side from the relative rectangle positions. */
export function connectorSideForRects(
  source: ClientRectLike,
  target: ClientRectLike,
): ConnectorSide {
  const sourceCenterX = source.left + source.width / 2;
  const sourceCenterY = source.top + source.height / 2;
  const targetCenterX = target.left + target.width / 2;
  const targetCenterY = target.top + target.height / 2;
  if (target.left >= source.left + source.width) {
    return "right";
  }
  if (target.left + target.width <= source.left) {
    return "left";
  }
  if (target.top >= source.top + source.height) {
    return "bottom";
  }
  if (target.top + target.height <= source.top) {
    return "top";
  }
  return Math.abs(targetCenterX - sourceCenterX) >= Math.abs(targetCenterY - sourceCenterY)
    ? targetCenterX >= sourceCenterX
      ? "right"
      : "left"
    : targetCenterY >= sourceCenterY
      ? "bottom"
      : "top";
}

type ConnectorPoint = CanvasPoint;

/** Return the client-space endpoints used by the visual connector. */
function connectorEndpoints(
  source: ClientRectLike,
  target: ClientRectLike,
): { readonly start: ConnectorPoint; readonly end: ConnectorPoint } {
  const side = connectorSideForRects(source, target);
  const sourceCenterX = source.left + source.width / 2;
  const sourceCenterY = source.top + source.height / 2;
  const targetCenterX = target.left + target.width / 2;
  const targetCenterY = target.top + target.height / 2;
  switch (side) {
    case "right":
      return {
        start: { x: source.left + source.width, y: sourceCenterY },
        end: { x: target.left, y: targetCenterY },
      };
    case "left":
      return {
        start: { x: source.left, y: sourceCenterY },
        end: { x: target.left + target.width, y: targetCenterY },
      };
    case "bottom":
      return {
        start: { x: sourceCenterX, y: source.top + source.height },
        end: { x: targetCenterX, y: target.top },
      };
    case "top":
      return {
        start: { x: sourceCenterX, y: source.top },
        end: { x: targetCenterX, y: target.top + target.height },
      };
  }
}

/** Return the four control points for the fallback routed connector. */
function connectorControlPoints(
  start: ConnectorPoint,
  end: ConnectorPoint,
  bend: number,
): readonly [ConnectorPoint, ConnectorPoint, ConnectorPoint, ConnectorPoint] {
  if (Math.abs(end.y - start.y) > Math.abs(end.x - start.x)) {
    const controlOffset = Math.max(24, Math.min(Math.abs(end.y - start.y) * 0.5, bend));
    return [
      start,
      { x: start.x, y: start.y + controlOffset },
      { x: end.x, y: end.y - controlOffset },
      end,
    ];
  }
  const controlOffset = Math.max(24, Math.min(Math.abs(end.x - start.x) * 0.5, bend));
  return [
    start,
    { x: start.x + controlOffset, y: start.y },
    { x: end.x - controlOffset, y: end.y },
    end,
  ];
}

type ConnectorCurve = readonly [ConnectorPoint, ConnectorPoint, ConnectorPoint, ConnectorPoint];

/** Build a smooth two-segment route through a horizontal or vertical lane. */
function routedConnectorCurves(
  start: ConnectorPoint,
  end: ConnectorPoint,
  axis: "x" | "y",
  lane: number,
): readonly ConnectorCurve[] {
  const midpoint = axis === "x" ? (start.x + end.x) / 2 : (start.y + end.y) / 2;
  if (axis === "y") {
    const firstPoint = { x: start.x, y: lane };
    const secondPoint = { x: midpoint, y: lane };
    return [
      [start, firstPoint, secondPoint, secondPoint],
      [secondPoint, secondPoint, { x: end.x, y: lane }, end],
    ];
  }
  const firstPoint = { x: lane, y: start.y };
  const secondPoint = { x: lane, y: midpoint };
  return [
    [start, firstPoint, secondPoint, secondPoint],
    [secondPoint, secondPoint, { x: lane, y: end.y }, end],
  ];
}

/** Serialize the routed cubic segments used by the connector SVG. */
function connectorCurvesPath(curves: readonly ConnectorCurve[]): string {
  const [first] = curves;
  if (!first) {
    return "";
  }
  return [
    `M ${first[0].x} ${first[0].y}`,
    ...curves.map(
      (curve) =>
        `C ${curve[1].x} ${curve[1].y}, ${curve[2].x} ${curve[2].y}, ${curve[3].x} ${curve[3].y}`,
    ),
  ].join(" ");
}

/** Return whether any cubic segment enters an expanded routing obstacle. */
function connectorCurvesHitObstacles(
  curves: readonly ConnectorCurve[],
  obstacles: readonly CanvasRect[],
  clearance: number,
): boolean {
  return obstacles.some((obstacle) => {
    const expanded = {
      left: obstacle.x - clearance,
      top: obstacle.y - clearance,
      width: obstacle.width + clearance * 2,
      height: obstacle.height + clearance * 2,
    };
    return curves.some((curve) => cubicIntersectsRect(curve, expanded));
  });
}

/** Estimate a route length so the router prefers the least intrusive clear lane. */
function connectorCurvesLength(curves: readonly ConnectorCurve[]): number {
  return curves.reduce((total, curve) => {
    const controlLength = (from: ConnectorPoint, to: ConnectorPoint) =>
      Math.hypot(to.x - from.x, to.y - from.y);
    return (
      total +
      controlLength(curve[0], curve[1]) +
      controlLength(curve[1], curve[2]) +
      controlLength(curve[2], curve[3])
    );
  }, 0);
}

/** Evaluate one point on a cubic connector. */
function cubicPoint(
  points: readonly [ConnectorPoint, ConnectorPoint, ConnectorPoint, ConnectorPoint],
  t: number,
): ConnectorPoint {
  const inverse = 1 - t;
  return {
    x:
      inverse ** 3 * points[0].x +
      3 * inverse ** 2 * t * points[1].x +
      3 * inverse * t ** 2 * points[2].x +
      t ** 3 * points[3].x,
    y:
      inverse ** 3 * points[0].y +
      3 * inverse ** 2 * t * points[1].y +
      3 * inverse * t ** 2 * points[2].y +
      t ** 3 * points[3].y,
  };
}

/** Return the orientation of three points for segment intersection tests. */
function orientation(a: ConnectorPoint, b: ConnectorPoint, c: ConnectorPoint): number {
  return (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
}

/** Return whether a point lies on a segment, including its endpoints. */
function pointOnSegment(a: ConnectorPoint, b: ConnectorPoint, point: ConnectorPoint): boolean {
  return (
    point.x >= Math.min(a.x, b.x) - 0.001 &&
    point.x <= Math.max(a.x, b.x) + 0.001 &&
    point.y >= Math.min(a.y, b.y) - 0.001 &&
    point.y <= Math.max(a.y, b.y) + 0.001
  );
}

/** Return whether two line segments intersect. */
function segmentsIntersect(
  firstStart: ConnectorPoint,
  firstEnd: ConnectorPoint,
  secondStart: ConnectorPoint,
  secondEnd: ConnectorPoint,
): boolean {
  const first = orientation(firstStart, firstEnd, secondStart);
  const second = orientation(firstStart, firstEnd, secondEnd);
  const third = orientation(secondStart, secondEnd, firstStart);
  const fourth = orientation(secondStart, secondEnd, firstEnd);
  if (
    ((first > 0 && second < 0) || (first < 0 && second > 0)) &&
    ((third > 0 && fourth < 0) || (third < 0 && fourth > 0))
  ) {
    return true;
  }
  return (
    (Math.abs(first) < 0.001 && pointOnSegment(firstStart, firstEnd, secondStart)) ||
    (Math.abs(second) < 0.001 && pointOnSegment(firstStart, firstEnd, secondEnd)) ||
    (Math.abs(third) < 0.001 && pointOnSegment(secondStart, secondEnd, firstStart)) ||
    (Math.abs(fourth) < 0.001 && pointOnSegment(secondStart, secondEnd, firstEnd))
  );
}

/** Return whether a sampled cubic segment enters a rectangle. */
function cubicIntersectsRect(
  points: readonly [ConnectorPoint, ConnectorPoint, ConnectorPoint, ConnectorPoint],
  rect: ClientRectLike,
): boolean {
  const edges: readonly [ConnectorPoint, ConnectorPoint][] = [
    [
      { x: rect.left, y: rect.top },
      { x: rect.left + rect.width, y: rect.top },
    ],
    [
      { x: rect.left + rect.width, y: rect.top },
      { x: rect.left + rect.width, y: rect.top + rect.height },
    ],
    [
      { x: rect.left + rect.width, y: rect.top + rect.height },
      { x: rect.left, y: rect.top + rect.height },
    ],
    [
      { x: rect.left, y: rect.top + rect.height },
      { x: rect.left, y: rect.top },
    ],
  ];
  let previous = points[0];
  for (let index = 1; index <= 24; index += 1) {
    const next = cubicPoint(points, index / 24);
    const inside = (point: ConnectorPoint) =>
      point.x >= rect.left &&
      point.x <= rect.left + rect.width &&
      point.y >= rect.top &&
      point.y <= rect.top + rect.height;
    if (
      inside(previous) ||
      inside(next) ||
      edges.some(([start, end]) => segmentsIntersect(previous, next, start, end))
    ) {
      return true;
    }
    previous = next;
  }
  return false;
}

/** Count the other rectangles crossed by the connector preview for a card position. */
export function connectorObstacleCount(
  source: ClientRectLike,
  target: ClientRectLike,
  obstacles: readonly ClientRectLike[],
  bend = 72,
  clearance = 16,
): number {
  const { start, end } = connectorEndpoints(source, target);
  const points = connectorControlPoints(start, end, bend);
  return obstacles.filter((obstacle) => {
    if (
      obstacle.left === source.left &&
      obstacle.top === source.top &&
      obstacle.width === source.width &&
      obstacle.height === source.height
    ) {
      return false;
    }
    const expanded = {
      left: obstacle.left - clearance,
      top: obstacle.top - clearance,
      width: obstacle.width + clearance * 2,
      height: obstacle.height + clearance * 2,
    };
    return cubicIntersectsRect(points, expanded);
  }).length;
}

/** Geometry for one visible insertion position in the native step graph. */
export type DropSlotGeometry = {
  readonly listKey: string;
  readonly pathPrefix: ScriptStepPath;
  readonly branch: ScriptStepPathPart["branch"];
  readonly index: number;
  readonly rect: ClientRectLike;
  readonly depth: number;
  readonly empty: boolean;
  /** True when this slot is the explicit end boundary of a traversal body. */
  readonly end?: boolean;
};

function pathContains(outer: ScriptStepPath, inner: ScriptStepPath): boolean {
  return (
    outer.length <= inner.length &&
    outer.every(
      (part, index) => part.branch === inner[index]?.branch && part.index === inner[index]?.index,
    )
  );
}

/** Pick the stable insertion slot under a pointer, including empty bodies. */
export function chooseDropSlotGeometry(
  slots: readonly DropSlotGeometry[],
  clientX: number,
  clientY: number,
  sourcePath: ScriptStepPath,
): DropSlotGeometry | null {
  const sourceListDepth = Math.max(0, sourcePath.length - 1);
  const candidates = slots
    .filter((slot) => {
      if (pathContains(sourcePath, slot.pathPrefix)) {
        return false;
      }
      const horizontal = clientX >= slot.rect.left && clientX <= slot.rect.left + slot.rect.width;
      const verticalPadding = slot.end ? 0 : Math.max(8, Math.min(20, slot.rect.height / 2));
      const vertical =
        clientY >= slot.rect.top - verticalPadding &&
        clientY <= slot.rect.top + slot.rect.height + verticalPadding;
      return horizontal && vertical;
    })
    .map((slot) => {
      const center = slot.rect.top + slot.rect.height / 2;
      return {
        slot,
        // At the boundary between a nested list and its parent list, their
        // vertical hit areas overlap. The slot whose left edge is closest to
        // the pointer is the one in the indentation column the user is using.
        horizontalDistance: Math.abs(clientX - slot.rect.left),
        distance: Math.abs(clientY - center),
      };
    });
  candidates.sort((left, right) => {
    const sameBoundary =
      Math.abs(left.slot.rect.top - right.slot.rect.top) <= 1 &&
      Boolean(left.slot.end) !== Boolean(right.slot.end);
    if (sameBoundary) {
      // A nested end and the parent list's next slot can occupy the exact
      // same Y boundary. Keep the current list by default; moving into the
      // other indentation column is an explicit request to cross levels.
      const indentation = Math.max(
        8,
        Math.min(24, Math.abs(left.slot.rect.left - right.slot.rect.left)),
      );
      const leftAligned = left.horizontalDistance <= indentation;
      const rightAligned = right.horizontalDistance <= indentation;
      if (leftAligned !== rightAligned) {
        return leftAligned ? -1 : 1;
      }
      const leftAtSourceDepth = left.slot.depth === sourceListDepth;
      const rightAtSourceDepth = right.slot.depth === sourceListDepth;
      if (leftAtSourceDepth !== rightAtSourceDepth) {
        return leftAtSourceDepth ? -1 : 1;
      }
    }
    return (
      left.horizontalDistance - right.horizontalDistance ||
      left.distance - right.distance ||
      Number(Boolean(right.slot.end)) - Number(Boolean(left.slot.end)) ||
      right.slot.depth - left.slot.depth ||
      left.slot.rect.width * left.slot.rect.height - right.slot.rect.width * right.slot.rect.height
    );
  });
  return candidates[0]?.slot ?? null;
}

/** A session-only position for the embedded node editor. */
export type EmbeddedEditorPosition = CanvasPoint & {
  readonly detached: boolean;
};

/** A transform applied to the unbounded script flow surface. */
export type CanvasTransform = CanvasPoint & {
  readonly scale: number;
};

/** Center the visible flow content horizontally and place it below the top edge. */
export function fitFlowContentToViewport(
  viewport: ClientRectLike,
  surface: ClientRectLike,
  content: ClientRectLike,
  current: CanvasTransform,
  padding = 32,
  minScale = 0.55,
  maxScale = 1,
): CanvasTransform {
  const safeCurrentScale = Number.isFinite(current.scale) && current.scale > 0 ? current.scale : 1;
  const surfaceOriginLeft = surface.left - current.x;
  const surfaceOriginTop = surface.top - current.y;
  const contentWorld = {
    left: (content.left - surface.left) / safeCurrentScale,
    top: (content.top - surface.top) / safeCurrentScale,
    width: content.width / safeCurrentScale,
    height: content.height / safeCurrentScale,
  };
  const availableWidth = Math.max(1, viewport.width - padding * 2);
  const availableHeight = Math.max(1, viewport.height - padding * 2);
  const nextScale = Math.min(
    maxScale,
    Math.max(
      minScale,
      Math.min(
        availableWidth / Math.max(1, contentWorld.width),
        availableHeight / Math.max(1, contentWorld.height),
      ),
    ),
  );
  return {
    scale: nextScale,
    x:
      viewport.left +
      (viewport.width - contentWorld.width * nextScale) / 2 -
      surfaceOriginLeft -
      contentWorld.left * nextScale,
    y: viewport.top + padding - surfaceOriginTop - contentWorld.top * nextScale,
  };
}

/** Convert a client rectangle's top-left point into canvas world coordinates. */
export function clientRectToCanvasPoint(
  rect: ClientRectLike,
  surfaceRect: ClientRectLike,
  scale: number,
): CanvasPoint {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return {
    x: (rect.left - surfaceRect.left) / safeScale,
    y: (rect.top - surfaceRect.top) / safeScale,
  };
}

/** Place an embedded editor to the right of a CFG node and supplied obstacles. */
export function positionEditorBesideNode(
  nodeRect: ClientRectLike,
  surfaceRect: ClientRectLike,
  scale: number,
  gap = 32,
  obstacleRects: readonly ClientRectLike[] = [],
): EmbeddedEditorPosition {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const right = Math.max(
    nodeRect.left + nodeRect.width,
    ...obstacleRects.map((rect) => rect.left + rect.width),
  );
  const point = clientRectToCanvasPoint(
    { left: right, top: nodeRect.top, width: 0, height: 0 },
    surfaceRect,
    safeScale,
  );
  return { ...point, x: point.x + gap, detached: false };
}

/** Stack the connected card below its node when both cannot fit side by side. */
export function positionEditorInViewport(
  preferred: EmbeddedEditorPosition,
  node: ClientRectLike,
  surface: ClientRectLike,
  viewport: ClientRectLike,
  cardWidth: number,
  scale: number,
  cardHeight?: number,
  obstacleRects: readonly ClientRectLike[] = [],
): EmbeddedEditorPosition {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const cardWidthPx = Math.max(1, cardWidth) * safeScale;
  // Keep the old compact-inspector fallback for callers that do not yet have
  // a measured card height. The browser needs one layout pass before the
  // obstacle-aware candidates can be evaluated.
  if (cardHeight === undefined) {
    const rightSpace = viewport.left + viewport.width - (surface.left + preferred.x * safeScale);
    if (rightSpace >= cardWidthPx + 16) {
      return preferred;
    }
    const left = Math.max(
      viewport.left + 16,
      Math.min(node.left, viewport.left + viewport.width - cardWidthPx - 16),
    );
    const point = clientRectToCanvasPoint(
      {
        left,
        top: node.top + node.height + 24,
        width: 0,
        height: 0,
      },
      surface,
      safeScale,
    );
    return { ...point, detached: false };
  }

  const cardHeightPx = Math.max(1, cardHeight) * safeScale;
  const gap = 24;
  const viewportPadding = 16;
  const horizontalViewportPadding = viewportPadding;
  const nodeRight = node.left + node.width;
  const nodeBottom = node.top + node.height;
  const viewportRight = viewport.left + viewport.width;
  const viewportBottom = viewport.top + viewport.height;
  const preferredLeft = surface.left + preferred.x * safeScale;
  const preferredTop = surface.top + preferred.y * safeScale;
  const clamp = (value: number, minimum: number, maximum: number) =>
    Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
  const clampLeft = (left: number) =>
    clamp(
      left,
      viewport.left + horizontalViewportPadding,
      viewportRight - cardWidthPx - horizontalViewportPadding,
    );
  const clampTop = (top: number) =>
    clamp(top, viewport.top + viewportPadding, viewportBottom - cardHeightPx - viewportPadding);
  const obstacleRight = Math.max(nodeRight, ...obstacleRects.map((rect) => rect.left + rect.width));
  const obstacleBottom = Math.max(
    nodeBottom,
    ...obstacleRects.map((rect) => rect.top + rect.height),
  );
  const obstacleTop = Math.min(node.top, ...obstacleRects.map((rect) => rect.top));
  const rawCandidates = [
    { left: preferredLeft, top: preferredTop },
    // Last-resort outer lanes remain collision-free; the camera can move to them.
    { left: obstacleRight + gap, top: obstacleTop - cardHeightPx - gap },
    { left: obstacleRight + gap, top: obstacleBottom + gap },
    // Keep right-hand lanes in world space; the camera moves after placement.
    { left: nodeRight + gap, top: node.top },
    // Escape lanes are deliberately outside the current viewport; the final
    // camera fit will bring the card back while preserving zero collisions.
    {
      left: nodeRight + gap,
      top: Math.min(node.top, ...obstacleRects.map((rect) => rect.top)) - cardHeightPx - gap,
    },
    {
      left: nodeRight + gap,
      top: Math.max(nodeBottom, ...obstacleRects.map((rect) => rect.top + rect.height)) + gap,
    },
    { left: node.left - cardWidthPx - gap, top: node.top },
    { left: node.left, top: nodeBottom + gap },
    { left: node.left, top: node.top - cardHeightPx - gap },
    ...obstacleRects.flatMap((obstacle) => [
      { left: obstacle.left + obstacle.width + gap, top: obstacle.top },
      { left: obstacle.left - cardWidthPx - gap, top: obstacle.top },
      { left: obstacle.left, top: obstacle.top + obstacle.height + gap },
      { left: obstacle.left, top: obstacle.top - cardHeightPx - gap },
    ]),
  ];
  const candidates = rawCandidates.map(({ left, top }) => ({
    left: clampLeft(left),
    top: clampTop(top),
    width: cardWidthPx,
    height: cardHeightPx,
  }));
  const worldCandidates = rawCandidates.map(({ left, top }) => ({
    left,
    top,
    width: cardWidthPx,
    height: cardHeightPx,
  }));
  const intersects = (candidate: ClientRectLike, obstacle: ClientRectLike) =>
    candidate.left < obstacle.left + obstacle.width &&
    candidate.left + candidate.width > obstacle.left &&
    candidate.top < obstacle.top + obstacle.height &&
    candidate.top + candidate.height > obstacle.top;
  const overlapArea = (candidate: ClientRectLike, obstacle: ClientRectLike) => {
    if (!intersects(candidate, obstacle)) {
      return 0;
    }
    const width =
      Math.min(candidate.left + candidate.width, obstacle.left + obstacle.width) -
      Math.max(candidate.left, obstacle.left);
    const height =
      Math.min(candidate.top + candidate.height, obstacle.top + obstacle.height) -
      Math.max(candidate.top, obstacle.top);
    return Math.max(0, width) * Math.max(0, height);
  };
  const preferredDistance = (candidate: ClientRectLike) =>
    Math.abs(candidate.left - preferredLeft) + Math.abs(candidate.top - preferredTop);
  const placementObstacles = [node, ...obstacleRects];
  const candidateScore = (candidate: ClientRectLike) => {
    const cardOverlap = placementObstacles.reduce(
      (total, obstacle) => total + overlapArea(candidate, obstacle),
      0,
    );
    const connectorCollisions = connectorObstacleCount(node, candidate, [node, ...obstacleRects]);
    // A connector crossing is a hard visual collision. Prefer a farther clear
    // lane over a nearby lane whose curve enters another Step.
    return connectorCollisions * 1_000_000 + cardOverlap;
  };
  const isClearCandidate = (candidate: ClientRectLike) =>
    placementObstacles.every((obstacle) => !intersects(candidate, obstacle)) &&
    connectorObstacleCount(node, candidate, [node, ...obstacleRects]) === 0;
  const clampedClearCandidates = candidates.filter(isClearCandidate);
  const worldClearCandidates = worldCandidates.filter(isClearCandidate);
  const candidatesToRank =
    clampedClearCandidates.length > 0
      ? clampedClearCandidates
      : worldClearCandidates.length > 0
        ? worldClearCandidates
        : worldCandidates;
  const chosen = candidatesToRank.reduce((best, candidate) => {
    const candidateScoreValue = candidateScore(candidate);
    const bestScoreValue = candidateScore(best);
    if (candidateScoreValue !== bestScoreValue) {
      return candidateScoreValue < bestScoreValue ? candidate : best;
    }
    return preferredDistance(candidate) < preferredDistance(best) ? candidate : best;
  });
  const point = clientRectToCanvasPoint(
    { left: chosen.left, top: chosen.top, width: 0, height: 0 },
    surface,
    safeScale,
  );
  return { ...point, detached: false };
}

/** Build the ordinary connector with the same cubic geometry used by routed paths. */
function roundedConnectorPath(start: ConnectorPoint, end: ConnectorPoint, bend = 72): string {
  return connectorCurvesPath([connectorControlPoints(start, end, bend)]);
}

/** Build a routed connector without corner primitives so route changes stay visually continuous. */
function roundedRoutedConnectorPath(
  start: ConnectorPoint,
  end: ConnectorPoint,
  axis: "x" | "y",
  lane: number,
): string {
  return connectorCurvesPath(routedConnectorCurves(start, end, axis, lane));
}

/** Select whether a connector may change topology to route around obstacles. */
export type ConnectorPathMode = "avoid-obstacles" | "direct";

/** Build a compact rounded connector that routes around visible Step rectangles. */
export function editorConnectorPath(
  start: CanvasPoint,
  end: CanvasPoint,
  bend = 72,
  obstacles: readonly CanvasRect[] = [],
  mode: ConnectorPathMode = "avoid-obstacles",
): string {
  const routeObstacles = mode === "direct" ? [] : obstacles;
  const directCurves: readonly ConnectorCurve[] = [connectorControlPoints(start, end, bend)];
  if (mode === "direct") {
    return roundedConnectorPath(start, end);
  }
  if (!connectorCurvesHitObstacles(directCurves, routeObstacles, 8)) {
    return roundedConnectorPath(start, end);
  }

  const clearance = 24;
  const minimumLane = 8;
  const minimumX = Math.min(start.x, end.x);
  const maximumX = Math.max(start.x, end.x);
  const minimumY = Math.min(start.y, end.y);
  const maximumY = Math.max(start.y, end.y);
  const routeCandidates = [
    routedConnectorCurves(start, end, "y", Math.max(minimumLane, minimumY - clearance)),
    routedConnectorCurves(start, end, "y", maximumY + clearance),
    routedConnectorCurves(start, end, "x", Math.max(minimumLane, minimumX - clearance)),
    routedConnectorCurves(start, end, "x", maximumX + clearance),
  ];
  const clearRoutes = routeCandidates.filter(
    (candidate) => !connectorCurvesHitObstacles(candidate, routeObstacles, 8),
  );
  const chosen = (clearRoutes.length > 0 ? clearRoutes : routeCandidates).reduce(
    (best, candidate) =>
      connectorCurvesLength(candidate) < connectorCurvesLength(best) ? candidate : best,
  );
  const chosenAxis = routeCandidates.indexOf(chosen) < 2 ? "y" : "x";
  const chosenLane = chosenAxis === "y" ? chosen[0][1].y : chosen[0][1].x;
  return roundedRoutedConnectorPath(start, end, chosenAxis, chosenLane);
}
