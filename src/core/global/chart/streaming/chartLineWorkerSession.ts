/**
 * Shared chart-stream worker session construction and line lookup. Both the
 * incremental source worker and the archive-entry worker publish the same
 * lightweight header, line index, and immutable line ranges without keeping a
 * parsed chart graph.
 */
import { scanChartJson } from "./chartJsonScanner.ts";
import { buildChartIndex, chartHeaderFromScan } from "./chartLineSummary.ts";
import { TempoMap } from "../timing/tempo.ts";
import type { ChartHeader, ChartIndex } from "./chartStreamTypes.ts";
import type { ChartLineRange } from "./chartStreamTypes.ts";

/** One worker-owned chart source with its immutable line ranges. */
export interface ChartLineWorkerSession {
  readonly id: number;
  readonly text: string;
  readonly ranges: readonly ChartLineRange[];
}

/** The published metadata and session created for one decoded chart source. */
export interface IndexedChartLineWorkerSession {
  readonly session: ChartLineWorkerSession;
  readonly header: ChartHeader;
  readonly index: ChartIndex;
}

/**
 * Scan one decoded chart source and build its header, line index, and session
 * without deriving per-line semantic fingerprints.
 */
export function openChartLineWorkerSession(id: number, text: string): IndexedChartLineWorkerSession;
/**
 * Scan one decoded chart source and return null unless it declares the required
 * top-level key; this preserves archive-entry validation without scanning twice.
 */
export function openChartLineWorkerSession(
  id: number,
  text: string,
  requiredKey: string,
): IndexedChartLineWorkerSession | null;
export function openChartLineWorkerSession(
  id: number,
  text: string,
  requiredKey?: string,
): IndexedChartLineWorkerSession | null {
  const scan = scanChartJson(text);
  if (requiredKey && !scan.keyOrder.includes(requiredKey)) {
    return null;
  }
  const header = chartHeaderFromScan(scan);
  const tempo = new TempoMap(
    header.BPMList.length ? header.BPMList : [{ bpm: 120, startTime: [0, 0, 1] }],
  );
  const index = buildChartIndex(scan, tempo, { includeFingerprints: false });
  return {
    session: { id, text, ranges: scan.lineRanges },
    header: { ...header, lineCount: scan.lineRanges.length },
    index,
  };
}

/** Read one raw source line, or null when the request no longer owns the session. */
export function chartLineWorkerText(
  session: ChartLineWorkerSession | null,
  id: number,
  index: number,
): string | null {
  if (!session || session.id !== id) {
    return null;
  }
  const range = session.ranges[index];
  return range ? session.text.slice(range.start, range.end) : null;
}
