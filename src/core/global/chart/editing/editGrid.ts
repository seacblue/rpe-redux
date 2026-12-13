/**
 * Snap and wheel maths for the note editor's grid.
 *
 * Vertical positions snap to the equal grid lines the user configures, times
 * snap to exact rational beats through the `TempoGrid` seam, and wheel deltas
 * convert to chart seconds. Only arithmetic lives here; the editor owns gesture
 * state.
 */
import { beatFromFraction, fromNumber, type Beat } from "../timing/beat.ts";

/** The vertical grid's spacing, first line index and rendered line count. */
interface VerticalGrid {
  spacing: number;
  first: number;
  lineCount: number;
}

/** The note X range; chart maths stays host-independent, so it is repeated here. */
const NOTE_X_MIN = -675;
const NOTE_X_MAX = 675;
const NOTE_X_SPAN = NOTE_X_MAX - NOTE_X_MIN;
const GRID_LINES_MIN = 1;
const GRID_LINES_MAX = 100;

/**
 * The vertical snap grid.
 *
 * `count` is the number of vertical grid lines the chart width from -675
 * through +675 is divided into; it may be fractional. Lines are centred on
 * x = 0 and evenly spaced, so `spacing = 1350 / (count - 1)` and a whole count
 * spans the chart edge to edge. The centre line is the middle line and therefore
 * exists exactly when `floor(count)` is odd; an even count has no line at x = 0.
 *
 * A fractional count changes the spacing but keeps `floor(count)` lines, so the
 * outermost lines move inside the chart. `first` is the index of the leftmost
 * line, and a single line collapses to x = 0.
 */
export function verticalGrid(count = 11): VerticalGrid {
  const value = Number(count);
  const requested = Number.isFinite(value) && value > 0 ? value : GRID_LINES_MIN;
  const clamped = Math.min(GRID_LINES_MAX, Math.max(GRID_LINES_MIN, requested));
  const lines = Math.max(GRID_LINES_MIN, Math.floor(clamped));
  return {
    spacing: NOTE_X_SPAN / Math.max(1, clamped - 1),
    first: lines === 1 ? 0 : -(lines - 1) / 2,
    lineCount: lines,
  };
}

/**
 * Snap `value` to the nearest vertical grid line, or return it unchanged when
 * disabled.
 *
 * The nearest line wins; both chart edges are also candidates because a
 * fractional count keeps the outermost lines inside the chart, and notes must
 * remain placeable at exactly -675 and 675.
 */
export function snapPosition(value: number, count: number, enabled = true): number {
  if (!enabled) {
    return value;
  }
  const { spacing, first, lineCount } = verticalGrid(count);
  const index = Math.min(lineCount - 1, Math.max(0, Math.round(value / spacing - first)));
  let snapped = (index + first) * spacing;
  let bestDistance = Math.abs(value - snapped);
  for (const edge of [NOTE_X_MIN, NOTE_X_MAX]) {
    const distance = Math.abs(value - edge);
    if (distance < bestDistance) {
      snapped = edge;
      bestDistance = distance;
    }
  }
  return snapped;
}

/** The `TempoMap` surface the snap helpers need. */
export interface TempoGrid {
  beat(seconds: number): number;
  seconds(beat: number | readonly number[]): number;
}

/**
 * The grid position nearest to `seconds`, as an exact division beat.
 *
 * The snap lands on an integer count of `division`s, so the result is the
 * rational `index / division`.
 */
export function snapTime(seconds: number, division: number, tempo: TempoGrid): Beat {
  const beat = Math.max(0, tempo.beat(seconds));
  const index = Math.floor(beat * division);
  const lower = index / division;
  const upper = (index + 1) / division;
  const nearest =
    Math.abs(tempo.seconds(lower) - seconds) <= Math.abs(tempo.seconds(upper) - seconds)
      ? index
      : index + 1;
  // Non-integer divisions are approximated because the format stores exact triples only.
  return Number.isSafeInteger(division) && division > 0
    ? beatFromFraction(nearest, division)
    : fromNumber(nearest / division);
}

/**
 * How far one ordinary wheel notch seeks, in beats.
 *
 * The grid division is the count the user sees: four horizontal divisions per
 * beat means one notch moves a quarter beat, eight means an eighth. The wheel
 * speed preference scales that base step from its default of 5 (1x); the
 * optional acceleration grows the step during a held burst. Shift-wheel bypasses
 * this helper and always moves exactly one beat.
 */
export function wheelStepBeats(
  division: number,
  speed = 5,
  accelerated = false,
  burstSeconds = 0,
): number {
  const parts = Number.isFinite(division) && division > 0 ? division : 4;
  const speedScale = Number.isFinite(speed) && speed > 0 ? speed / 5 : 1;
  const acceleration = accelerated ? 1 + 4 * (Math.min(4, Math.max(0, burstSeconds)) / 4) ** 3 : 1;
  return (speedScale * acceleration) / parts;
}
