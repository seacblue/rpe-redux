/**
 * Places the secondary expression popup beside its owning node editor in unscaled
 * viewport coordinates and computes clamped drag positions and smooth cubic connectors.
 */

import { SCRIPT_FLOATING_WINDOW_GAP } from "./scriptEditorModel.ts";

type Point = { readonly x: number; readonly y: number };
type Bounds = Point & { readonly width: number; readonly height: number };
export type ExpressionPopupPlacement = Point & {
  readonly width: number;
  readonly maxHeight: number;
  readonly side?: "right" | "left" | "below" | "above";
  readonly from?: Point | undefined;
  readonly to?: Point;
};

type ConnectorGeometry = {
  readonly start: Point;
  readonly controlStart: Point;
  readonly controlEnd: Point;
  readonly end: Point;
};

/** Resolve the cubic's control points without changing its topology while it moves. */
function expressionConnectorGeometry(
  placement: Pick<ExpressionPopupPlacement, "from" | "to" | "side">,
  left: number,
  top: number,
  unit: number,
): ConnectorGeometry | null {
  if (!placement.from || !placement.to || !placement.side) {
    return null;
  }
  const end = { x: left + placement.to.x, y: top + placement.to.y };
  const distance = Math.max(
    unit * 3,
    Math.min(
      unit * 12,
      Math.max(Math.abs(end.x - placement.from.x), Math.abs(end.y - placement.from.y)) * 0.55,
    ),
  );
  if (placement.side === "below" || placement.side === "above") {
    const direction = placement.side === "below" ? 1 : -1;
    const controlY = placement.from.y + direction * distance;
    return {
      start: placement.from,
      controlStart: { x: placement.from.x, y: controlY },
      controlEnd: { x: end.x, y: end.y - direction * distance },
      end,
    };
  }
  const direction = placement.side === "right" ? 1 : -1;
  const controlX = placement.from.x + direction * distance;
  return {
    start: placement.from,
    controlStart: { x: controlX, y: placement.from.y },
    controlEnd: { x: end.x - direction * distance, y: end.y },
    end,
  };
}

/** Count sampled connector points that enter a step's exclusion rectangle. */
function connectorCollisionCount(
  candidate: ExpressionPopupPlacement,
  steps: readonly Bounds[],
  unit: number,
): number {
  const geometry = expressionConnectorGeometry(candidate, candidate.x, candidate.y, unit);
  if (!geometry) {
    return 0;
  }
  return steps.reduce((collisions, step) => {
    const inset = unit / 2;
    let hit = false;
    for (let index = 0; index <= 20; index += 1) {
      const t = index / 20;
      const inverse = 1 - t;
      const point = {
        x:
          inverse ** 3 * geometry.start.x +
          3 * inverse ** 2 * t * geometry.controlStart.x +
          3 * inverse * t ** 2 * geometry.controlEnd.x +
          t ** 3 * geometry.end.x,
        y:
          inverse ** 3 * geometry.start.y +
          3 * inverse ** 2 * t * geometry.controlStart.y +
          3 * inverse * t ** 2 * geometry.controlEnd.y +
          t ** 3 * geometry.end.y,
      };
      if (
        point.x >= step.x - inset &&
        point.x <= step.x + step.width + inset &&
        point.y >= step.y - inset &&
        point.y <= step.y + step.height + inset
      ) {
        hit = true;
        break;
      }
    }
    return collisions + (hit ? 1 : 0);
  }, 0);
}

/** Clamp a dragged popup position inside the visible viewport bounds so it cannot be lost. */
export function clampPopupPosition(
  left: number,
  top: number,
  width: number,
  height: number,
  viewport: Bounds,
  margin = 8,
): { readonly left: number; readonly top: number } {
  const minLeft = viewport.x + margin;
  const minTop = viewport.y + margin;
  const maxLeft = Math.max(minLeft, viewport.x + viewport.width - width - margin);
  const maxTop = Math.max(minTop, viewport.y + viewport.height - height - margin);
  return {
    left: Math.max(minLeft, Math.min(left, maxLeft)),
    top: Math.max(minTop, Math.min(top, maxTop)),
  };
}

/** Measure a visible lane and its connector anchors when an expression popup opens. */
export function placeExpressionPopup(
  card: Bounds,
  viewport: Bounds,
  unit: number,
  steps: readonly Bounds[] = [],
): ExpressionPopupPlacement {
  const gap = SCRIPT_FLOATING_WINDOW_GAP;
  const inset = unit / 2;
  const cardRight = card.x + card.width;
  const cardBottom = card.y + card.height;
  const viewLeft = viewport.x + inset;
  const viewTop = viewport.y + inset;
  const viewRight = viewport.x + viewport.width - inset;
  const viewBottom = viewport.y + viewport.height - inset;
  const preferredWidth = Math.min(26 * unit, Math.max(unit, viewRight - viewLeft));
  const preferredHeight = Math.min(25 * unit, Math.max(unit, viewBottom - viewTop));
  const headerAnchorY = unit * 1.5;
  const right = viewRight - cardRight - gap;
  const left = card.x - gap - viewLeft;
  const below = viewBottom - cardBottom - gap;
  const above = card.y - gap - viewTop;
  const align = (point: number, min: number, max: number) =>
    Math.max(min, Math.min(point, Math.max(min, max)));

  const candidates: ExpressionPopupPlacement[] = [];
  for (const useRight of [true, false]) {
    const available = useRight ? right : left;
    if (available < Math.min(preferredWidth, 16 * unit)) {
      continue;
    }
    const width = Math.min(preferredWidth, available);
    const x = useRight ? cardRight + gap : card.x - gap - width;
    const y = align(card.y, viewTop, viewBottom - preferredHeight);
    candidates.push({
      x,
      y,
      width,
      maxHeight: preferredHeight,
      side: useRight ? "right" : "left",
      from: { x: useRight ? cardRight : card.x, y: card.y + card.height / 2 },
      to: { x: useRight ? 0 : width, y: headerAnchorY },
    });
  }

  const x = align(card.x, viewLeft, viewRight - preferredWidth);
  if (below >= Math.min(preferredHeight, 12 * unit)) {
    const height = Math.min(preferredHeight, below);
    const from = { x: card.x + card.width / 2, y: cardBottom };
    candidates.push({
      x,
      y: Math.max(viewTop, cardBottom + gap),
      width: preferredWidth,
      maxHeight: height,
      side: "below",
      from,
      to: { x: align(from.x - x, inset, preferredWidth - inset), y: 0 },
    });
  }
  if (above >= Math.min(preferredHeight, 12 * unit)) {
    const height = Math.min(preferredHeight, above);
    const y = Math.max(viewTop, card.y - gap - height);
    candidates.push({
      x,
      y,
      width: preferredWidth,
      maxHeight: height,
      side: "above",
      from: { x: card.x + card.width / 2, y: card.y },
      to: {
        x: align(card.x + card.width / 2 - x, inset, preferredWidth - inset),
        y: height,
      },
    });
  }
  if (candidates.length > 0) {
    const overlap = (candidate: ExpressionPopupPlacement) =>
      steps.reduce(
        (area, step) =>
          area +
          Math.max(
            0,
            Math.min(candidate.x + candidate.width, step.x + step.width) -
              Math.max(candidate.x, step.x),
          ) *
            Math.max(
              0,
              Math.min(candidate.y + candidate.maxHeight, step.y + step.height) -
                Math.max(candidate.y, step.y),
            ),
        0,
      );
    return candidates.reduce((best, candidate) => {
      const candidateCollisions = connectorCollisionCount(candidate, steps, unit);
      const bestCollisions = connectorCollisionCount(best, steps, unit);
      if (candidateCollisions !== bestCollisions) {
        return candidateCollisions < bestCollisions ? candidate : best;
      }
      return overlap(candidate) < overlap(best) ? candidate : best;
    });
  }
  return {
    x,
    y: align(card.y, viewTop, viewBottom - preferredHeight),
    width: preferredWidth,
    maxHeight: preferredHeight,
  };
}

/** Build a stable connector that keeps its topology while the popup or card moves. */
export function expressionConnectorPath(
  placement: Pick<ExpressionPopupPlacement, "from" | "to" | "side">,
  left: number,
  top: number,
  unit: number,
): string | null {
  const geometry = expressionConnectorGeometry(placement, left, top, unit);
  if (!geometry) {
    return null;
  }
  return `M ${geometry.start.x} ${geometry.start.y} C ${geometry.controlStart.x} ${geometry.controlStart.y}, ${geometry.controlEnd.x} ${geometry.controlEnd.y}, ${geometry.end.x} ${geometry.end.y}`;
}
