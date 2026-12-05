/**
 * Parses and formats the text form of a cubic Bézier control-point set.
 *
 * The editor stores batch values as text until a chart edit is planned. Keeping
 * this small conversion module in core lets the form and the planner share the
 * same sanity rules without making the batch parameter schema know about one
 * particular chart field.
 */
import { clamp01 } from "./numbers.ts";

/** Why a control-point draft does not describe a usable curve. */
export type BezierPointTextIssue = "count" | "non-finite";

/** The four control points a draft defines, or the reason it does not. */
export type BezierPointTextResult =
  { valid: true; points: number[] } | { valid: false; issue: BezierPointTextIssue };

/** The identity curve used when a text value cannot describe four points. */
export const IDENTITY_BEZIER_POINTS = [0, 0, 1, 1] as const;

/**
 * One decimal number, including a sign, a leading dot, and an exponent.
 *
 * The boundaries keep the digit of a label such as `x1` or `y2` out of the
 * result, so a paste that carries coordinate names still yields four values.
 */
const NUMBER = /(?<![\w.])-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?(?![\w.])/gu;

/** Format one coordinate with the field's three-decimal precision. */
function formatCoordinate(value: number): string {
  return String(Number(value.toFixed(3)));
}

/** Format four control points as one space-separated draft. */
export function formatBezierPoints(points: readonly number[]): string {
  return points.slice(0, 4).map(formatCoordinate).join(" ");
}

/**
 * Read a draft as its first four numbers and sanity-convert them.
 *
 * A draft with fewer than four numbers or a non-finite number is rejected.
 * Otherwise each x is clamped into `[0, 1]` and y is accepted as written; the x
 * pair may repeat or decrease the way RPE authors it.
 */
export function parseBezierPointText(text: string): BezierPointTextResult {
  const numbers = (text.match(NUMBER) ?? []).map(Number);
  if (numbers.length < 4) {
    return { valid: false, issue: "count" };
  }
  const points = numbers.slice(0, 4);
  if (!points.every(Number.isFinite)) {
    return { valid: false, issue: "non-finite" };
  }
  return {
    valid: true,
    points: [clamp01(points[0]), points[1], clamp01(points[2]), points[3]],
  };
}
