/**
 * Samples the live curve preview marker without rebuilding the path each frame.
 *
 * A component's flattened points and cumulative arc lengths are cached by
 * identity, so a playback frame only maps transport progress through the
 * generation's t-easing and interpolates one point. The last point is also
 * memoized by component, easing, and progress so repeated renders are free.
 */
import { easedPathProgressInRange } from "./generation.ts";
import {
  createCurveArcTable,
  sampleCurveArcPoint,
  type CurveArcTable,
  type CurvePathComponent,
  type CurvePathPoint,
} from "./pathModel.ts";

/** Cache counters for tests and diagnostics. */
export interface PreviewMarkerSampleStats {
  /** A component reused its cached arc table. */
  tableHits: number;
  /** A component's arc table was built. */
  tableMisses: number;
  /** A repeated (component, easing, progress) lookup reused the last point. */
  pointHits: number;
  /** A new point was interpolated. */
  samples: number;
}

const arcTables = new WeakMap<CurvePathComponent, CurveArcTable>();
let tableHits = 0;
let tableMisses = 0;
let pointHits = 0;
let samples = 0;
let last: {
  component: CurvePathComponent;
  tEasing: number;
  tStart: number;
  tEnd: number;
  progress: number;
  point: CurvePathPoint;
} | null = null;

/** Build or return the flattened points and cumulative lengths for a component. */
function arcTable(component: CurvePathComponent): CurveArcTable {
  const cached = arcTables.get(component);
  if (cached) {
    tableHits += 1;
    return cached;
  }
  tableMisses += 1;
  const table = createCurveArcTable(component);
  arcTables.set(component, table);
  return table;
}

/**
 * Sample one normalized arc-length position on a component.
 *
 * The result matches `sampleComponentAt` for the same progress while reusing
 * the component's cached flattening; progress is clamped to the path.
 */
export function samplePreviewMarker(
  component: CurvePathComponent,
  tEasing: number,
  progress: number,
  tStart = 0,
  tEnd = 1,
): CurvePathPoint | null {
  const eased = easedPathProgressInRange(progress, tEasing, tStart, tEnd);
  if (
    last &&
    last.component === component &&
    last.tEasing === tEasing &&
    last.tStart === tStart &&
    last.tEnd === tEnd &&
    last.progress === eased
  ) {
    pointHits += 1;
    return last.point;
  }
  const table = arcTable(component);
  if (!table.points.length) {
    return null;
  }
  const point = sampleCurveArcPoint(table, eased);
  if (!point) {
    return null;
  }
  last = { component, tEasing, tStart, tEnd, progress: eased, point };
  samples += 1;
  return point;
}

/** Report marker sampling cache counters for tests and diagnostics. */
export function previewMarkerSampleStats(): PreviewMarkerSampleStats {
  return { tableHits, tableMisses, pointHits, samples };
}

/** Reset marker sampling counters; the cached arc tables stay valid. */
export function resetPreviewMarkerSampleStats(): void {
  tableHits = 0;
  tableMisses = 0;
  pointHits = 0;
  samples = 0;
  last = null;
}
