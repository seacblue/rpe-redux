/** Pure AST list operations shared by the script editor and its regression tests. */
/* eslint-disable max-lines -- placement and connector routing share one canvas geometry contract. */
export {
  deduplicateStepBindings,
  insertStepAtTarget,
  insertionTargetAfter,
  insertionTargetsForStep,
} from "./scriptStepTreeModel.ts";
import type { DropAnchor } from "./scriptEditorTypes.ts";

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

/** Return whether a pointer started inside the visible draggable surface of this step. */
export function isStepSurfacePointerTarget(
  target: Pick<Element, "closest"> | null,
  currentTarget: Element,
): boolean {
  if (target?.closest("[data-script-non-draggable='true']")) {
    return false;
  }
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

/** The side of a rectangle used to attach the embedded editor connector. */
export type ConnectorSide = "right" | "left" | "bottom" | "top";
type ConnectorPoint = CanvasPoint;

/** Shared geometry constants for the editor-card connector and its obstacle router. */
const CONNECTOR_HANDLE_MIN = 24;
export const EMBEDDED_EDITOR_CONNECTOR_BEND = 72;
const CONNECTOR_HANDLE_MAX = EMBEDDED_EDITOR_CONNECTOR_BEND;
const CONNECTOR_ROUTE_HANDLE_MAX = 48;
const CONNECTOR_OBSTACLE_CLEARANCE = 8;
const CONNECTOR_ROUTE_CLEARANCE = 24;
const CONNECTOR_ROUTE_TURN_MARGIN = CONNECTOR_ROUTE_CLEARANCE + CONNECTOR_ROUTE_HANDLE_MAX;
// The router only needs enough samples to catch entry into the expanded
// rectangles.  The bounding-box rejection below handles the broad phase;
// keeping the narrow phase small prevents routing from blocking interaction.
const CONNECTOR_CURVE_SAMPLES = 16;
/** The selected sides are carried into path construction so the tangent leaves the step correctly. */
export type ConnectorEndpointSelection = {
  readonly start: ConnectorPoint;
  readonly end: ConnectorPoint;
  readonly startSide: ConnectorSide;
  readonly endSide: ConnectorSide;
};
/** Return the geometric midpoint of one rectangle edge. */
function attachmentPoint(rect: ClientRectLike, side: ConnectorSide): ConnectorPoint {
  switch (side) {
    case "right":
      return {
        x: rect.left + rect.width,
        y: rect.top + rect.height / 2,
      };
    case "left":
      return {
        x: rect.left,
        y: rect.top + rect.height / 2,
      };
    case "bottom":
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height,
      };
    case "top":
      return {
        x: rect.left + rect.width / 2,
        y: rect.top,
      };
  }
}
/** Return a control point that leaves an attached edge along its outward normal. */
function controlAfterPoint(
  point: ConnectorPoint,
  side: ConnectorSide,
  distance: number,
): ConnectorPoint {
  if (side === "left" || side === "right") {
    return { x: point.x + (side === "right" ? 1 : -1) * distance, y: point.y };
  }
  return { x: point.x, y: point.y + (side === "bottom" ? 1 : -1) * distance };
}
/** Return a control point that approaches an attached target edge normally. */
function controlBeforePoint(
  point: ConnectorPoint,
  side: ConnectorSide,
  distance: number,
): ConnectorPoint {
  switch (side) {
    case "left":
      return { x: point.x - distance, y: point.y };
    case "right":
      return { x: point.x + distance, y: point.y };
    case "top":
      return { x: point.x, y: point.y - distance };
    case "bottom":
      return { x: point.x, y: point.y + distance };
  }
}

/** Return the fallback control point for one side of a routed lane. */
function routedLaneControl(
  point: ConnectorPoint,
  axis: "x" | "y",
  lane: number,
  terminal: boolean,
): ConnectorPoint {
  const coordinate = axis === "y" ? point.y : point.x;
  const offset =
    Math.sign(lane - coordinate) *
    Math.min(CONNECTOR_ROUTE_HANDLE_MAX, Math.abs(lane - coordinate));
  if (axis === "y") {
    return { x: point.x, y: point.y + (terminal ? -offset : offset) };
  }
  return { x: point.x + (terminal ? -offset : offset), y: point.y };
}
/** Return the outward unit normal vector for one rectangle edge. */
function sideNormal(side: ConnectorSide): ConnectorPoint {
  switch (side) {
    case "right":
      return { x: 1, y: 0 };
    case "left":
      return { x: -1, y: 0 };
    case "bottom":
      return { x: 0, y: 1 };
    case "top":
      return { x: 0, y: -1 };
  }
}

/** Return true when two connector sides are directly opposing faces. */
function areOppositeSides(first: ConnectorSide, second: ConnectorSide): boolean {
  return (
    (first === "right" && second === "left") ||
    (first === "left" && second === "right") ||
    (first === "bottom" && second === "top") ||
    (first === "top" && second === "bottom")
  );
}

/** Return the shortest non-folding endpoints across all four sides of source and target. */
export function connectorEndpoints(
  source: ClientRectLike,
  target: ClientRectLike,
  obstacles: readonly ClientRectLike[] = [],
): ConnectorEndpointSelection {
  void obstacles;
  const sourceSides: readonly ConnectorSide[] = ["right", "left", "bottom", "top"];
  const targetSides: readonly ConnectorSide[] = ["left", "right", "top", "bottom"];
  let bestCandidate: ConnectorEndpointSelection | null = null;
  let bestPenalty = Number.POSITIVE_INFINITY;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestRank = Number.POSITIVE_INFINITY;
  for (let sourceIndex = 0; sourceIndex < sourceSides.length; sourceIndex += 1) {
    const startSide = sourceSides[sourceIndex];
    const start = attachmentPoint(source, startSide);
    const startNormal = sideNormal(startSide);
    for (let targetIndex = 0; targetIndex < targetSides.length; targetIndex += 1) {
      const endSide = targetSides[targetIndex];
      const end = attachmentPoint(target, endSide);
      const endNormal = sideNormal(endSide);
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const startDot = dx * startNormal.x + dy * startNormal.y;
      const endDot = -dx * endNormal.x - dy * endNormal.y;
      const penalty = (startDot < -4 ? 1 : 0) + (endDot < -4 ? 1 : 0);
      const opposingBonus =
        penalty === 0 && areOppositeSides(startSide, endSide) && startDot >= 0 && endDot >= 0
          ? 24
          : 0;
      const score = Math.hypot(dx, dy) - opposingBonus;
      const rank = sourceIndex * targetSides.length + targetIndex;
      const better =
        penalty < bestPenalty ||
        (penalty === bestPenalty &&
          (Math.abs(score - bestScore) > 0.5 ? score < bestScore : rank < bestRank));
      if (better) {
        bestCandidate = { start, end, startSide, endSide };
        bestPenalty = penalty;
        bestScore = score;
        bestRank = rank;
      }
    }
  }
  return (
    bestCandidate ?? {
      start: attachmentPoint(source, "right"),
      end: attachmentPoint(target, "left"),
      startSide: "right",
      endSide: "left",
    }
  );
}

/** Rebuild endpoint coordinates while preserving a previously chosen topology. */
export function connectorEndpointsForSides(
  source: ClientRectLike,
  target: ClientRectLike,
  sides: Pick<ConnectorEndpointSelection, "startSide" | "endSide">,
): ConnectorEndpointSelection {
  return {
    start: attachmentPoint(source, sides.startSide),
    end: attachmentPoint(target, sides.endSide),
    startSide: sides.startSide,
    endSide: sides.endSide,
  };
}
/** Return the four control points for the fallback routed connector. */
function connectorControlPoints(
  start: ConnectorPoint,
  end: ConnectorPoint,
  bend: number,
  startSide?: ConnectorSide,
  endSide?: ConnectorSide,
): readonly [ConnectorPoint, ConnectorPoint, ConnectorPoint, ConnectorPoint] {
  if (startSide === "left" || startSide === "right") {
    const startDirection = startSide === "right" ? 1 : -1;
    const startOffset = Math.max(
      CONNECTOR_HANDLE_MIN,
      Math.min(Math.abs(end.x - start.x) * 0.5, bend),
    );
    const endOffset = Math.max(
      CONNECTOR_HANDLE_MIN,
      Math.min(Math.hypot(end.x - start.x, end.y - start.y) * 0.5, bend),
    );
    const endControl = endSide
      ? controlBeforePoint(end, endSide, endOffset)
      : { x: end.x - startDirection * endOffset, y: end.y };
    return [start, { x: start.x + startDirection * startOffset, y: start.y }, endControl, end];
  }
  if (startSide === "top" || startSide === "bottom") {
    const startDirection = startSide === "bottom" ? 1 : -1;
    const startOffset = Math.max(
      CONNECTOR_HANDLE_MIN,
      Math.min(Math.abs(end.y - start.y) * 0.5, bend),
    );
    const endOffset = Math.max(
      CONNECTOR_HANDLE_MIN,
      Math.min(Math.hypot(end.x - start.x, end.y - start.y) * 0.5, bend),
    );
    const endControl = endSide
      ? controlBeforePoint(end, endSide, endOffset)
      : { x: end.x, y: end.y - startDirection * endOffset };
    return [start, { x: start.x, y: start.y + startDirection * startOffset }, endControl, end];
  }
  if (Math.abs(end.y - start.y) > Math.abs(end.x - start.x)) {
    const controlOffset = Math.max(
      CONNECTOR_HANDLE_MIN,
      Math.min(Math.abs(end.y - start.y) * 0.5, bend),
    );
    return [
      start,
      { x: start.x, y: start.y + controlOffset },
      { x: end.x, y: end.y - controlOffset },
      end,
    ];
  }
  const controlOffset = Math.max(
    CONNECTOR_HANDLE_MIN,
    Math.min(Math.abs(end.x - start.x) * 0.5, bend),
  );
  return [
    start,
    { x: start.x + controlOffset, y: start.y },
    { x: end.x - controlOffset, y: end.y },
    end,
  ];
}

type ConnectorCurve = readonly [ConnectorPoint, ConnectorPoint, ConnectorPoint, ConnectorPoint];
/** Build a smooth route through a lane, turning outside obstacle boundaries. */
function routedConnectorCurves(
  start: ConnectorPoint,
  end: ConnectorPoint,
  axis: "x" | "y",
  lane: number,
  startSide?: ConnectorSide,
  endSide?: ConnectorSide,
  obstacles: readonly CanvasRect[] = [],
): readonly ConnectorCurve[] {
  const canUseObstacleTurns =
    (axis === "y" &&
      (startSide === "left" || startSide === "right") &&
      (endSide === "left" || endSide === "right") &&
      Math.sign(end.x - start.x) === (startSide === "right" ? 1 : -1)) ||
    (axis === "x" &&
      (startSide === "top" || startSide === "bottom") &&
      (endSide === "top" || endSide === "bottom") &&
      Math.sign(end.y - start.y) === (startSide === "bottom" ? 1 : -1));
  const routeDirection = axis === "y" ? Math.sign(end.x - start.x) : Math.sign(end.y - start.y);
  const minimumTravel = axis === "y" ? Math.min(start.x, end.x) : Math.min(start.y, end.y);
  const maximumTravel = axis === "y" ? Math.max(start.x, end.x) : Math.max(start.y, end.y);
  const expandedObstacles = obstacles
    .map((obstacle) => ({
      left: obstacle.x - CONNECTOR_OBSTACLE_CLEARANCE,
      top: obstacle.y - CONNECTOR_OBSTACLE_CLEARANCE,
      width: obstacle.width + CONNECTOR_OBSTACLE_CLEARANCE * 2,
      height: obstacle.height + CONNECTOR_OBSTACLE_CLEARANCE * 2,
    }))
    .filter((obstacle) => {
      const left = obstacle.left;
      const right = obstacle.left + obstacle.width;
      const top = obstacle.top;
      const bottom = obstacle.top + obstacle.height;
      const travelStart = axis === "y" ? left : top;
      const travelEnd = axis === "y" ? right : bottom;
      const transitionMinimum =
        axis === "y" ? Math.min(lane, start.y, end.y) : Math.min(lane, start.x, end.x);
      const transitionMaximum =
        axis === "y" ? Math.max(lane, start.y, end.y) : Math.max(lane, start.x, end.x);
      const crossesTransition =
        axis === "y"
          ? top <= transitionMaximum && bottom >= transitionMinimum
          : left <= transitionMaximum && right >= transitionMinimum;
      return travelStart <= maximumTravel && travelEnd >= minimumTravel && crossesTransition;
    });
  if (canUseObstacleTurns && expandedObstacles.length > 0) {
    const firstBoundary =
      routeDirection > 0
        ? Math.min(
            ...expandedObstacles.map((obstacle) => (axis === "y" ? obstacle.left : obstacle.top)),
          )
        : Math.max(
            ...expandedObstacles.map((obstacle) =>
              axis === "y" ? obstacle.left + obstacle.width : obstacle.top + obstacle.height,
            ),
          );
    const secondBoundary =
      routeDirection > 0
        ? Math.max(
            ...expandedObstacles.map((obstacle) =>
              axis === "y" ? obstacle.left + obstacle.width : obstacle.top + obstacle.height,
            ),
          )
        : Math.min(
            ...expandedObstacles.map((obstacle) => (axis === "y" ? obstacle.left : obstacle.top)),
          );
    const travelStart = axis === "y" ? start.x : start.y;
    const travelEnd = axis === "y" ? end.x : end.y;
    const low = Math.min(travelStart, travelEnd) + CONNECTOR_HANDLE_MIN;
    const high = Math.max(travelStart, travelEnd) - CONNECTOR_HANDLE_MIN;
    const first = Math.min(high, Math.max(low, firstBoundary));
    const second = Math.min(high, Math.max(low, secondBoundary));
    const firstPoint = axis === "y" ? { x: first, y: lane } : { x: lane, y: first };
    const secondPoint = axis === "y" ? { x: second, y: lane } : { x: lane, y: second };
    const startDistance = Math.abs(first - travelStart);
    const middleDistance = Math.abs(second - first);
    const endDistance = Math.abs(travelEnd - second);
    const startHandle = Math.max(8, Math.min(CONNECTOR_ROUTE_HANDLE_MAX, startDistance * 0.5));
    const middleHandle = Math.max(8, Math.min(CONNECTOR_ROUTE_HANDLE_MAX, middleDistance * 0.5));
    const endHandle = Math.max(8, Math.min(CONNECTOR_ROUTE_HANDLE_MAX, endDistance * 0.5));
    const signedStartHandle = routeDirection * startHandle;
    const signedMiddleHandle = routeDirection * middleHandle;
    const signedEndHandle = routeDirection * endHandle;
    if (axis === "y") {
      return [
        [
          start,
          controlAfterPoint(start, startSide!, startHandle),
          { x: firstPoint.x - signedStartHandle, y: lane },
          firstPoint,
        ],
        [
          firstPoint,
          { x: firstPoint.x + signedMiddleHandle, y: lane },
          { x: secondPoint.x - signedMiddleHandle, y: lane },
          secondPoint,
        ],
        [
          secondPoint,
          { x: secondPoint.x + signedEndHandle, y: lane },
          controlBeforePoint(end, endSide!, endHandle),
          end,
        ],
      ];
    }
    return [
      [
        start,
        controlAfterPoint(start, startSide!, startHandle),
        { x: lane, y: firstPoint.y - signedStartHandle },
        firstPoint,
      ],
      [
        firstPoint,
        { x: lane, y: firstPoint.y + signedMiddleHandle },
        { x: lane, y: secondPoint.y - signedMiddleHandle },
        secondPoint,
      ],
      [
        secondPoint,
        { x: lane, y: secondPoint.y + signedEndHandle },
        controlBeforePoint(end, endSide!, endHandle),
        end,
      ],
    ];
  }
  const midpoint = axis === "x" ? (start.y + end.y) / 2 : (start.x + end.x) / 2;
  const span = axis === "x" ? Math.abs(end.y - start.y) : Math.abs(end.x - start.x);
  const handle = Math.max(CONNECTOR_HANDLE_MIN, Math.min(CONNECTOR_ROUTE_HANDLE_MAX, span * 0.25));
  const startControl =
    (startSide && controlAfterPoint(start, startSide, handle)) ??
    routedLaneControl(start, axis, lane, false);
  const endControl =
    (endSide && controlBeforePoint(end, endSide, handle)) ??
    routedLaneControl(end, axis, lane, true);
  if (axis === "y") {
    const junction = { x: midpoint, y: lane };
    const direction = Math.sign(end.x - start.x) || 1;
    return [
      [start, startControl, { x: junction.x - direction * handle, y: lane }, junction],
      [junction, { x: junction.x + direction * handle, y: lane }, endControl, end],
    ];
  }
  const junction = { x: lane, y: midpoint };
  const direction = Math.sign(end.y - start.y) || 1;
  return [
    [start, startControl, { x: lane, y: junction.y - direction * handle }, junction],
    [junction, { x: lane, y: junction.y + direction * handle }, endControl, end],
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

/** Return one broad-phase rectangle for a set of cubic connector segments. */
function connectorCurvesBounds(curves: readonly ConnectorCurve[]): ClientRectLike {
  const bounds = curves.reduce(
    (current, curve) =>
      curve.reduce(
        (next, point) => ({
          left: Math.min(next.left, point.x),
          top: Math.min(next.top, point.y),
          right: Math.max(next.right, point.x),
          bottom: Math.max(next.bottom, point.y),
        }),
        current,
      ),
    {
      left: Number.POSITIVE_INFINITY,
      top: Number.POSITIVE_INFINITY,
      right: Number.NEGATIVE_INFINITY,
      bottom: Number.NEGATIVE_INFINITY,
    },
  );
  return {
    left: bounds.left,
    top: bounds.top,
    width: bounds.right - bounds.left,
    height: bounds.bottom - bounds.top,
  };
}

/** Return whether two rectangles overlap, including their boundaries. */
function rectanglesOverlap(first: ClientRectLike, second: ClientRectLike): boolean {
  return (
    first.left <= second.left + second.width &&
    first.left + first.width >= second.left &&
    first.top <= second.top + second.height &&
    first.top + first.height >= second.top
  );
}
/** Count expanded routing obstacles entered by cubic connector segments. */
function connectorCurvesObstacleCount(
  curves: readonly ConnectorCurve[],
  obstacles: readonly CanvasRect[],
  clearance: number,
): number {
  const curveBounds = connectorCurvesBounds(curves);
  return obstacles.reduce((count, obstacle) => {
    const expanded = {
      left: obstacle.x - clearance,
      top: obstacle.y - clearance,
      width: obstacle.width + clearance * 2,
      height: obstacle.height + clearance * 2,
    };
    if (!rectanglesOverlap(curveBounds, expanded)) {
      return count;
    }
    return count + (curves.some((curve) => cubicIntersectsRect(curve, expanded)) ? 1 : 0);
  }, 0);
}

/** Return whether any cubic segment enters an expanded routing obstacle. */
function connectorCurvesHitObstacles(
  curves: readonly ConnectorCurve[],
  obstacles: readonly CanvasRect[],
  clearance: number,
): boolean {
  const curveBounds = connectorCurvesBounds(curves);
  return obstacles.some((obstacle) => {
    const expanded = {
      left: obstacle.x - clearance,
      top: obstacle.y - clearance,
      width: obstacle.width + clearance * 2,
      height: obstacle.height + clearance * 2,
    };
    return (
      rectanglesOverlap(curveBounds, expanded) &&
      curves.some((curve) => cubicIntersectsRect(curve, expanded))
    );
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

/** Prefer routing lanes that stay close to both connector endpoints. */
function connectorLaneTravel(
  start: ConnectorPoint,
  end: ConnectorPoint,
  axis: "x" | "y",
  lane: number,
): number {
  const startCoordinate = axis === "x" ? start.x : start.y;
  const endCoordinate = axis === "x" ? end.x : end.y;
  return Math.abs(lane - startCoordinate) + Math.abs(lane - endCoordinate);
}

/** Prefer a route topology that stays near the route used on the previous drag frame. */
function connectorRouteChangeCost(
  candidate: { readonly axis: "x" | "y"; readonly lane: number },
  preferredRoute?: ConnectorRoute,
): number {
  if (!preferredRoute) {
    return 0;
  }
  if (preferredRoute.kind !== "lane") {
    return 200 + Math.abs(candidate.lane);
  }
  return (
    (candidate.axis === preferredRoute.axis ? 0 : 200) +
    Math.abs(candidate.lane - preferredRoute.lane)
  );
}

/** Reject a lane that would force a connector to reverse through its source or target edge. */
function connectorLaneIsCompatible(
  start: ConnectorPoint,
  end: ConnectorPoint,
  axis: "x" | "y",
  lane: number,
  startSide?: ConnectorSide,
  endSide?: ConnectorSide,
): boolean {
  if (axis !== "x") {
    if (endSide === "top") {
      return lane <= end.y - CONNECTOR_HANDLE_MIN;
    }
    if (endSide === "bottom") {
      return lane >= end.y + CONNECTOR_HANDLE_MIN;
    }
    return true;
  }
  if (startSide === "right" && lane < start.x + CONNECTOR_HANDLE_MIN) {
    return false;
  }
  if (startSide === "left" && lane > start.x - CONNECTOR_HANDLE_MIN) {
    return false;
  }
  if (endSide === "right" && lane < end.x + CONNECTOR_HANDLE_MIN) {
    return false;
  }
  if (endSide === "left" && lane > end.x - CONNECTOR_HANDLE_MIN) {
    return false;
  }
  return true;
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

/** Return whether a sampled cubic segment enters a rectangle. */
function segmentIntersectsRect(
  start: ConnectorPoint,
  end: ConnectorPoint,
  rect: ClientRectLike,
): boolean {
  const left = rect.left;
  const right = rect.left + rect.width;
  const top = rect.top;
  const bottom = rect.top + rect.height;
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  let minimumT = 0;
  let maximumT = 1;
  const clip = (coefficient: number, distance: number): boolean => {
    if (coefficient === 0) {
      return distance >= 0;
    }
    const ratio = distance / coefficient;
    if (coefficient < 0) {
      if (ratio > maximumT) {
        return false;
      }
      minimumT = Math.max(minimumT, ratio);
    } else {
      if (ratio < minimumT) {
        return false;
      }
      maximumT = Math.min(maximumT, ratio);
    }
    return minimumT <= maximumT;
  };
  return (
    clip(-deltaX, start.x - left) &&
    clip(deltaX, right - start.x) &&
    clip(-deltaY, start.y - top) &&
    clip(deltaY, bottom - start.y)
  );
}

/** Return whether a sampled cubic segment enters a rectangle. */
function cubicIntersectsRect(
  points: readonly [ConnectorPoint, ConnectorPoint, ConnectorPoint, ConnectorPoint],
  rect: ClientRectLike,
): boolean {
  let previous = points[0];
  const left = rect.left;
  const right = rect.left + rect.width;
  const top = rect.top;
  const bottom = rect.top + rect.height;
  for (let index = 1; index <= CONNECTOR_CURVE_SAMPLES; index += 1) {
    const next = cubicPoint(points, index / CONNECTOR_CURVE_SAMPLES);
    if (
      (previous.x >= left && previous.x <= right && previous.y >= top && previous.y <= bottom) ||
      (next.x >= left && next.x <= right && next.y >= top && next.y <= bottom) ||
      segmentIntersectsRect(previous, next, rect)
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
  bend = CONNECTOR_HANDLE_MAX,
  clearance = CONNECTOR_OBSTACLE_CLEARANCE,
): number {
  const { start, end, startSide, endSide } = connectorEndpoints(source, target);
  const points = connectorControlPoints(start, end, bend, startSide, endSide);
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
  /** Stable step-ID anchor used to resolve drops without preview index drift. */
  readonly anchor?: DropAnchor;
};

function pathContains(outer: ScriptStepPath, inner: ScriptStepPath): boolean {
  return (
    outer.length <= inner.length &&
    outer.every(
      (part, index) => part.branch === inner[index]?.branch && part.index === inner[index]?.index,
    )
  );
}

/** Pick the stable insertion slot under a pointer, including empty and end loop bodies. */
export function chooseDropSlotGeometry(
  slots: readonly DropSlotGeometry[],
  clientX: number,
  clientY: number,
  sourcePath: ScriptStepPath,
  excludedOwnerIds?: ReadonlySet<string>,
): DropSlotGeometry | null {
  const sourceListDepth = Math.max(0, sourcePath.length - 1);
  const horizontalLeftTolerance = 12;
  const horizontalRightTolerance = 48;
  const candidates = slots
    .filter((slot) => {
      if (pathContains(sourcePath, slot.pathPrefix)) {
        return false;
      }
      if (
        excludedOwnerIds &&
        slot.anchor?.listOwnerId !== undefined &&
        slot.anchor.listOwnerId !== null &&
        excludedOwnerIds.has(slot.anchor.listOwnerId)
      ) {
        return false;
      }
      const horizontal =
        clientX >= slot.rect.left - horizontalLeftTolerance &&
        clientX <= slot.rect.left + slot.rect.width + horizontalRightTolerance;
      const verticalPadding =
        slot.empty || slot.rect.height === 0
          ? 18
          : slot.end
            ? Math.max(4, Math.min(8, slot.rect.height / 4))
            : Math.max(8, Math.min(20, slot.rect.height / 2));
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

/** World-unit clearance shared by every connected script-editor floating window. */
export const SCRIPT_FLOATING_WINDOW_GAP = 24;

/** A transform applied to the unbounded script flow surface. */
export type CanvasTransform = CanvasPoint & {
  readonly scale: number;
};

/** Shared minimum scale that lets large scripts fit on screen while staying navigable. */
export const SCRIPT_FLOW_SCALE_MIN = 0.35;

/** Shared maximum scale for cursor-anchored flow zoom. */
export const SCRIPT_FLOW_SCALE_MAX = 1.8;

/** Clamp canvas pan so the flow graph cannot be dragged completely outside the viewport. */
export function clampCanvasPan(
  transform: CanvasTransform,
  viewport: { readonly width: number; readonly height: number },
  contentWorld?: ClientRectLike | null,
): CanvasTransform {
  const safeScale = Math.min(
    SCRIPT_FLOW_SCALE_MAX,
    Math.max(
      SCRIPT_FLOW_SCALE_MIN,
      Number.isFinite(transform.scale) && transform.scale > 0 ? transform.scale : 1,
    ),
  );
  const safeX = Number.isFinite(transform.x) ? transform.x : 0;
  const safeY = Number.isFinite(transform.y) ? transform.y : 0;
  if (viewport.width <= 0 || viewport.height <= 0) {
    return { x: safeX, y: safeY, scale: safeScale };
  }
  if (!contentWorld || contentWorld.width <= 0 || contentWorld.height <= 0) {
    return {
      scale: safeScale,
      x: Math.min(viewport.width, Math.max(-viewport.width, safeX)),
      y: Math.min(viewport.height, Math.max(-viewport.height, safeY)),
    };
  }
  const marginX = Math.min(80, Math.max(24, viewport.width * 0.2));
  const marginY = Math.min(80, Math.max(24, viewport.height * 0.2));
  const contentLeft = Number.isFinite(contentWorld.left) ? contentWorld.left : 0;
  const contentTop = Number.isFinite(contentWorld.top) ? contentWorld.top : 0;
  const minX = marginX - (contentLeft + contentWorld.width) * safeScale;
  const maxX = viewport.width - marginX - contentLeft * safeScale;
  const minY = marginY - (contentTop + contentWorld.height) * safeScale;
  const maxY = viewport.height - marginY - contentTop * safeScale;
  return {
    scale: safeScale,
    x: minX > maxX ? (minX + maxX) / 2 : Math.min(maxX, Math.max(minX, safeX)),
    y: minY > maxY ? (minY + maxY) / 2 : Math.min(maxY, Math.max(minY, safeY)),
  };
}

/** Normalize a wheel delta to pixels so mouse and trackpad events share one response. */
export function normalizeCanvasWheelDelta(
  deltaY: number,
  deltaMode: number,
  pageSize: number,
): number {
  const safeDelta = Number.isFinite(deltaY) ? deltaY : 0;
  if (deltaMode === 1) {
    return safeDelta * 16;
  }
  if (deltaMode === 2) {
    return safeDelta * Math.max(1, pageSize);
  }
  return safeDelta;
}

/** Compute a cursor-anchored canvas zoom target from one normalized wheel delta. */
export function zoomCanvasTransformAtPoint(
  current: CanvasTransform,
  pointer: CanvasPoint,
  deltaY: number,
  minScale = SCRIPT_FLOW_SCALE_MIN,
  maxScale = SCRIPT_FLOW_SCALE_MAX,
  sensitivity = 0.001,
): CanvasTransform {
  const safeScale = Number.isFinite(current.scale) && current.scale > 0 ? current.scale : 1;
  const safeSensitivity = Number.isFinite(sensitivity) && sensitivity > 0 ? sensitivity : 0.001;
  const zoomFactor = Math.exp(-deltaY * safeSensitivity);
  const nextScale = Math.min(maxScale, Math.max(minScale, safeScale * zoomFactor));
  const worldX = (pointer.x - current.x) / safeScale;
  const worldY = (pointer.y - current.y) / safeScale;
  return {
    scale: nextScale,
    x: pointer.x - worldX * nextScale,
    y: pointer.y - worldY * nextScale,
  };
}

/** Interpolate two canvas transforms for a smooth frame-based zoom transition. */
export function interpolateCanvasTransform(
  current: CanvasTransform,
  target: CanvasTransform,
  progress: number,
): CanvasTransform {
  const safeProgress = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  return {
    x: current.x + (target.x - current.x) * safeProgress,
    y: current.y + (target.y - current.y) * safeProgress,
    scale: current.scale + (target.scale - current.scale) * safeProgress,
  };
}

/** Center the visible flow content horizontally and place it below the top edge. */
export function fitFlowContentToViewport(
  viewport: ClientRectLike,
  surface: ClientRectLike,
  content: ClientRectLike,
  current: CanvasTransform,
  padding = 32,
  minScale = SCRIPT_FLOW_SCALE_MIN,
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

/** Place the connected card in canvas coordinates without clamping it to the viewport. */
export function positionEditorOnCanvas(
  preferred: EmbeddedEditorPosition,
  node: ClientRectLike,
  surface: ClientRectLike,
  cardWidth: number,
  scale: number,
  cardHeight: number,
  obstacleRects: readonly ClientRectLike[] = [],
): EmbeddedEditorPosition {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const cardWidthPx = Math.max(1, cardWidth) * safeScale;
  const cardHeightPx = Math.max(1, cardHeight) * safeScale;
  const gap = SCRIPT_FLOATING_WINDOW_GAP * safeScale;
  const nodeRight = node.left + node.width;
  const nodeBottom = node.top + node.height;
  const preferredLeft = surface.left + preferred.x * safeScale;
  const preferredTop = surface.top + preferred.y * safeScale;
  type PlacementCandidate = ClientRectLike & { readonly sideRank: number };
  // Limit obstacle-derived candidates to the nearest twelve obstacles so large
  // scripts stay O(N) instead of generating O(N^2) candidate intersections.
  const nearbyCandidateObstacles =
    obstacleRects.length <= 12
      ? obstacleRects
      : [...obstacleRects]
          .sort(
            (a, b) =>
              Math.hypot(a.left - node.left, a.top - node.top) -
              Math.hypot(b.left - node.left, b.top - node.top),
          )
          .slice(0, 12);
  const candidates = [
    { left: preferredLeft, top: preferredTop, sideRank: 0 },
    { left: nodeRight + gap, top: node.top, sideRank: 0 },
    { left: node.left - cardWidthPx - gap, top: node.top, sideRank: 1 },
    { left: node.left, top: nodeBottom + gap, sideRank: 2 },
    { left: node.left, top: node.top - cardHeightPx - gap, sideRank: 3 },
    ...nearbyCandidateObstacles.flatMap((obstacle) => [
      { left: obstacle.left + obstacle.width + gap, top: obstacle.top, sideRank: 0 },
      { left: obstacle.left - cardWidthPx - gap, top: obstacle.top, sideRank: 1 },
      { left: obstacle.left, top: obstacle.top + obstacle.height + gap, sideRank: 2 },
      { left: obstacle.left, top: obstacle.top - cardHeightPx - gap, sideRank: 3 },
    ]),
  ].map(({ left, top, sideRank }) => ({
    left,
    top,
    width: cardWidthPx,
    height: cardHeightPx,
    sideRank,
  })) satisfies PlacementCandidate[];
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
  const expandedByClearance = (obstacle: ClientRectLike): ClientRectLike => ({
    left: obstacle.left - gap,
    top: obstacle.top - gap,
    width: obstacle.width + gap * 2,
    height: obstacle.height + gap * 2,
  });
  const candidateScore = (candidate: PlacementCandidate) => {
    const cardOverlap =
      overlapArea(candidate, node) +
      obstacleRects.reduce((total, obstacle) => total + overlapArea(candidate, obstacle), 0);
    const sourceClearanceOverlap = overlapArea(candidate, expandedByClearance(node));
    const otherStepClearanceOverlap = obstacleRects.reduce(
      (total, obstacle) => total + overlapArea(candidate, expandedByClearance(obstacle)),
      0,
    );
    const nearbyConnectorObstacles = obstacleRects.filter((obstacle) =>
      intersects(candidate, expandedByClearance(obstacle)),
    );
    const connectorCollisions = connectorObstacleCount(node, candidate, [
      node,
      ...nearbyConnectorObstacles,
    ]);
    return {
      cardOverlap,
      sideRank: candidate.sideRank,
      connectorCollisions,
      clearanceOverlap: sourceClearanceOverlap + otherStepClearanceOverlap,
      preferredDistance: preferredDistance(candidate),
    };
  };
  let chosen = candidates[0];
  let bestMetrics = candidateScore(chosen);
  for (let index = 1; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const candidateMetrics = candidateScore(candidate);
    let candidateWins = false;
    for (const key of [
      "cardOverlap",
      "sideRank",
      "connectorCollisions",
      "clearanceOverlap",
      "preferredDistance",
    ] as const) {
      if (candidateMetrics[key] !== bestMetrics[key]) {
        candidateWins = candidateMetrics[key] < bestMetrics[key];
        break;
      }
    }
    if (candidateWins) {
      chosen = candidate;
      bestMetrics = candidateMetrics;
    }
  }
  const point = clientRectToCanvasPoint(
    { left: chosen.left, top: chosen.top, width: 0, height: 0 },
    surface,
    safeScale,
  );
  return { ...point, detached: false };
}

/** Clamp a screen-space editor card position inside the canvas viewport bounds. */
export function clampEditorViewportPosition(
  position: EmbeddedEditorPosition,
  viewport: { readonly width: number; readonly height: number },
  cardWidth: number,
  cardHeight: number,
  margin = 8,
): EmbeddedEditorPosition {
  const safeMargin = Math.max(0, margin);
  const clampedWidth = Math.min(
    Math.max(1, cardWidth),
    Math.max(1, viewport.width - safeMargin * 2),
  );
  const clampedHeight = Math.min(
    Math.max(1, cardHeight),
    Math.max(1, viewport.height - safeMargin * 2),
  );
  const maxX = Math.max(safeMargin, viewport.width - clampedWidth - safeMargin);
  const maxY = Math.max(safeMargin, viewport.height - clampedHeight - safeMargin);
  return {
    x: Math.min(maxX, Math.max(safeMargin, Number.isFinite(position.x) ? position.x : safeMargin)),
    y: Math.min(maxY, Math.max(safeMargin, Number.isFinite(position.y) ? position.y : safeMargin)),
    detached: position.detached,
  };
}

/** Place the unscaled step editor card in viewport screen space without clipping its footer. */
export function positionEditorInViewport(
  nodeRect: ClientRectLike,
  viewportRect: ClientRectLike,
  cardWidth: number,
  cardHeight: number,
  obstacleRects: readonly ClientRectLike[] = [],
  margin = 8,
): EmbeddedEditorPosition {
  const safeMargin = Math.max(0, margin);
  const effectiveWidth = Math.min(
    Math.max(1, cardWidth),
    Math.max(1, viewportRect.width - safeMargin * 2),
  );
  const effectiveHeight = Math.min(
    Math.max(1, cardHeight),
    Math.max(1, viewportRect.height - safeMargin * 2),
  );
  const gap = SCRIPT_FLOATING_WINDOW_GAP;
  const nodeRel: ClientRectLike = {
    left: nodeRect.left - viewportRect.left,
    top: nodeRect.top - viewportRect.top,
    width: nodeRect.width,
    height: nodeRect.height,
  };
  const obstaclesRel: readonly ClientRectLike[] = obstacleRects.map((rect) => ({
    left: rect.left - viewportRect.left,
    top: rect.top - viewportRect.top,
    width: rect.width,
    height: rect.height,
  }));
  const clampPoint = (x: number, y: number) =>
    clampEditorViewportPosition(
      { x, y, detached: false },
      { width: viewportRect.width, height: viewportRect.height },
      effectiveWidth,
      effectiveHeight,
      safeMargin,
    );
  const rawCandidates = [
    { ...clampPoint(nodeRel.left + nodeRel.width + gap, nodeRel.top), sideRank: 0 },
    { ...clampPoint(nodeRel.left - effectiveWidth - gap, nodeRel.top), sideRank: 1 },
    { ...clampPoint(nodeRel.left, nodeRel.top + nodeRel.height + gap), sideRank: 2 },
    { ...clampPoint(nodeRel.left, nodeRel.top - effectiveHeight - gap), sideRank: 3 },
  ];
  const overlapArea = (candidate: ClientRectLike, obstacle: ClientRectLike): number => {
    const width =
      Math.min(candidate.left + candidate.width, obstacle.left + obstacle.width) -
      Math.max(candidate.left, obstacle.left);
    const height =
      Math.min(candidate.top + candidate.height, obstacle.top + obstacle.height) -
      Math.max(candidate.top, obstacle.top);
    return width > 0 && height > 0 ? width * height : 0;
  };
  let best = rawCandidates[0];
  let bestNodeOverlap = Number.POSITIVE_INFINITY;
  let bestObstacleOverlap = Number.POSITIVE_INFINITY;
  let bestSideRank = Number.POSITIVE_INFINITY;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of rawCandidates) {
    const rect: ClientRectLike = {
      left: candidate.x,
      top: candidate.y,
      width: effectiveWidth,
      height: effectiveHeight,
    };
    const nodeOverlap = overlapArea(rect, nodeRel);
    const obstacleOverlap = obstaclesRel.reduce(
      (sum, obstacle) => sum + overlapArea(rect, obstacle),
      0,
    );
    const distance =
      Math.abs(rect.left + rect.width / 2 - (nodeRel.left + nodeRel.width / 2)) +
      Math.abs(rect.top + rect.height / 2 - (nodeRel.top + nodeRel.height / 2));
    const better =
      nodeOverlap < bestNodeOverlap ||
      (nodeOverlap === bestNodeOverlap &&
        (obstacleOverlap < bestObstacleOverlap ||
          (obstacleOverlap === bestObstacleOverlap &&
            (candidate.sideRank < bestSideRank ||
              (candidate.sideRank === bestSideRank && distance < bestDistance)))));
    if (better) {
      best = candidate;
      bestNodeOverlap = nodeOverlap;
      bestObstacleOverlap = obstacleOverlap;
      bestSideRank = candidate.sideRank;
      bestDistance = distance;
    }
  }
  return { x: best.x, y: best.y, detached: false };
}

/** Build the ordinary connector with the same cubic geometry used by routed paths. */
function roundedConnectorPath(
  start: ConnectorPoint,
  end: ConnectorPoint,
  bend = CONNECTOR_HANDLE_MAX,
  startSide?: ConnectorSide,
  endSide?: ConnectorSide,
): string {
  return connectorCurvesPath([connectorControlPoints(start, end, bend, startSide, endSide)]);
}

/** Build a routed connector without corner primitives so route changes stay visually continuous. */
function roundedRoutedConnectorPath(
  start: ConnectorPoint,
  end: ConnectorPoint,
  axis: "x" | "y",
  lane: number,
  startSide?: ConnectorSide,
  endSide?: ConnectorSide,
  obstacles: readonly CanvasRect[] = [],
): string {
  return connectorCurvesPath(
    routedConnectorCurves(start, end, axis, lane, startSide, endSide, obstacles),
  );
}

/** Select whether a connector may change topology to route around obstacles. */
export type ConnectorPathMode = "avoid-obstacles" | "direct";

/** The route topology selected for one connector drag session. */
export type ConnectorRoute =
  | { readonly kind: "direct" }
  | { readonly kind: "lane"; readonly axis: "x" | "y"; readonly lane: number };

/** Build a compact connector and return its topology for drag-session reuse. */
export function editorConnectorPathWithRoute(
  start: CanvasPoint,
  end: CanvasPoint,
  bend = CONNECTOR_HANDLE_MAX,
  obstacles: readonly CanvasRect[] = [],
  mode: ConnectorPathMode = "avoid-obstacles",
  endpointSides?: Pick<ConnectorEndpointSelection, "startSide" | "endSide">,
  preferredRoute?: ConnectorRoute,
): { readonly path: string; readonly route: ConnectorRoute } {
  const directRoute: ConnectorRoute = { kind: "direct" };
  const directCurves: readonly ConnectorCurve[] = [
    connectorControlPoints(start, end, bend, endpointSides?.startSide, endpointSides?.endSide),
  ];
  if (mode === "direct" || obstacles.length === 0) {
    return { path: connectorCurvesPath(directCurves), route: directRoute };
  }

  const routeObstacles = obstacles;
  const routeIsClear = (route: ConnectorRoute): boolean => {
    if (route.kind === "direct") {
      return !connectorCurvesHitObstacles(
        directCurves,
        routeObstacles,
        CONNECTOR_OBSTACLE_CLEARANCE,
      );
    }
    if (
      !connectorLaneIsCompatible(
        start,
        end,
        route.axis,
        route.lane,
        endpointSides?.startSide,
        endpointSides?.endSide,
      )
    ) {
      return false;
    }
    return !connectorCurvesHitObstacles(
      routedConnectorCurves(
        start,
        end,
        route.axis,
        route.lane,
        endpointSides?.startSide,
        endpointSides?.endSide,
        routeObstacles,
      ),
      routeObstacles,
      CONNECTOR_OBSTACLE_CLEARANCE,
    );
  };
  // Keep the current topology during a drag while its lane remains clear.
  // This prevents the connector from snapping between a direct curve and a
  // routed curve as the card crosses an obstacle threshold.
  if (preferredRoute && routeIsClear(preferredRoute)) {
    if (preferredRoute.kind === "direct") {
      return { path: connectorCurvesPath(directCurves), route: preferredRoute };
    }
    return {
      path: roundedRoutedConnectorPath(
        start,
        end,
        preferredRoute.axis,
        preferredRoute.lane,
        endpointSides?.startSide,
        endpointSides?.endSide,
        routeObstacles,
      ),
      route: preferredRoute,
    };
  }
  // Do not switch a routed drag back to a direct curve merely because the
  // direct curve becomes shorter.  That topology change is what makes the
  // connector visibly snap or fold while the card is moving.
  if (!preferredRoute || preferredRoute.kind !== "lane") {
    if (!routeIsClear(directRoute)) {
      // Continue into lane selection below.
    } else {
      return {
        path: roundedConnectorPath(
          start,
          end,
          bend,
          endpointSides?.startSide,
          endpointSides?.endSide,
        ),
        route: directRoute,
      };
    }
  }

  const clearance = CONNECTOR_ROUTE_CLEARANCE;
  const turnMargin = CONNECTOR_ROUTE_TURN_MARGIN;
  const minimumX = Math.min(start.x, end.x);
  const maximumX = Math.max(start.x, end.x);
  const minimumY = Math.min(start.y, end.y);
  const maximumY = Math.max(start.y, end.y);
  const laneSearchBounds = {
    left: minimumX - clearance,
    top: minimumY - clearance,
    width: maximumX - minimumX + clearance * 2,
    height: maximumY - minimumY + clearance * 2,
  };
  const laneObstacles = routeObstacles.filter((obstacle) =>
    rectanglesOverlap(laneSearchBounds, {
      left: obstacle.x - clearance,
      top: obstacle.y - clearance,
      width: obstacle.width + clearance * 2,
      height: obstacle.height + clearance * 2,
    }),
  );
  const laneCandidates: readonly (readonly ["x" | "y", number])[] = [
    ["y", minimumY - turnMargin],
    ["y", maximumY + turnMargin],
    ["x", minimumX - turnMargin],
    ["x", maximumX + turnMargin],
    ...laneObstacles.flatMap(
      (obstacle) =>
        [
          ["y", obstacle.y - turnMargin],
          ["y", obstacle.y + obstacle.height + turnMargin],
          ["x", obstacle.x - turnMargin],
          ["x", obstacle.x + obstacle.width + turnMargin],
        ] as const,
    ),
  ];
  const seenLanes = new Set<string>();
  const routeLanes = laneCandidates.filter(([axis, lane]) => {
    const key = `${axis}:${lane}`;
    if (
      seenLanes.has(key) ||
      !connectorLaneIsCompatible(
        start,
        end,
        axis,
        lane,
        endpointSides?.startSide,
        endpointSides?.endSide,
      )
    ) {
      return false;
    }
    seenLanes.add(key);
    return true;
  });
  const routeCandidates = routeLanes.map(([axis, lane]) => ({
    axis,
    lane,
    curves: routedConnectorCurves(
      start,
      end,
      axis,
      lane,
      endpointSides?.startSide,
      endpointSides?.endSide,
      routeObstacles,
    ),
  }));
  if (routeCandidates.length === 0) {
    return {
      path: connectorCurvesPath(directCurves),
      route: directRoute,
    };
  }
  const clearRoutes = routeCandidates.filter(
    (candidate) =>
      !connectorCurvesHitObstacles(candidate.curves, routeObstacles, CONNECTOR_OBSTACLE_CLEARANCE),
  );
  const candidatesToScore = clearRoutes.length > 0 ? clearRoutes : routeCandidates;
  const preferredAxis =
    endpointSides?.startSide &&
    endpointSides.endSide &&
    ["left", "right"].includes(endpointSides.startSide) &&
    ["left", "right"].includes(endpointSides.endSide)
      ? "y"
      : "x";
  const chosen = candidatesToScore.reduce((best, candidate) => {
    const candidateCollisions = connectorCurvesObstacleCount(
      candidate.curves,
      routeObstacles,
      CONNECTOR_OBSTACLE_CLEARANCE,
    );
    const bestCollisions = connectorCurvesObstacleCount(
      best.curves,
      routeObstacles,
      CONNECTOR_OBSTACLE_CLEARANCE,
    );
    if (candidateCollisions !== bestCollisions) {
      return candidateCollisions < bestCollisions ? candidate : best;
    }
    const candidateChange = connectorRouteChangeCost(candidate, preferredRoute);
    const bestChange = connectorRouteChangeCost(best, preferredRoute);
    if (candidateChange !== bestChange) {
      return candidateChange < bestChange ? candidate : best;
    }
    const candidateAxisRank = candidate.axis === preferredAxis ? 0 : 1;
    const bestAxisRank = best.axis === preferredAxis ? 0 : 1;
    if (candidateAxisRank !== bestAxisRank) {
      return candidateAxisRank < bestAxisRank ? candidate : best;
    }
    const candidateLaneTravel = connectorLaneTravel(start, end, candidate.axis, candidate.lane);
    const bestLaneTravel = connectorLaneTravel(start, end, best.axis, best.lane);
    if (candidateLaneTravel !== bestLaneTravel) {
      return candidateLaneTravel < bestLaneTravel ? candidate : best;
    }
    return connectorCurvesLength(candidate.curves) < connectorCurvesLength(best.curves)
      ? candidate
      : best;
  });
  const route: ConnectorRoute = { kind: "lane", axis: chosen.axis, lane: chosen.lane };
  return {
    path: roundedRoutedConnectorPath(
      start,
      end,
      chosen.axis,
      chosen.lane,
      endpointSides?.startSide,
      endpointSides?.endSide,
      routeObstacles,
    ),
    route,
  };
}

/** Build a compact rounded connector honoring chosen endpoint sides and optional obstacles. */
export function editorConnectorPath(
  start: CanvasPoint,
  end: CanvasPoint,
  bend = CONNECTOR_HANDLE_MAX,
  obstacles: readonly CanvasRect[] = [],
  mode: ConnectorPathMode = "direct",
  endpointSides?: Pick<ConnectorEndpointSelection, "startSide" | "endSide">,
): string {
  if (endpointSides || (mode === "avoid-obstacles" && obstacles.length > 0)) {
    return editorConnectorPathWithRoute(start, end, bend, obstacles, mode, endpointSides).path;
  }
  const controlOffset = Math.max(24, Math.min(Math.abs(end.x - start.x) * 0.5, bend));
  return `M ${start.x} ${start.y} C ${start.x + controlOffset} ${start.y}, ${end.x - controlOffset} ${end.y}, ${end.x} ${end.y}`;
}
