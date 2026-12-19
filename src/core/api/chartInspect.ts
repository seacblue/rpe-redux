/**
 * Public chart inspection facade.
 *
 * The editor's issue panel and this facade share one pure scanner. Missing
 * resources are part of that scan when the mounted chart host supplies the
 * document's asset context; callers never fetch document store assets themselves.
 */
import type { Chart } from "../global/chart/chart.ts";
import type { ChartReadSnapshot } from "../edit/chart/api.ts";
import {
  scanChartIssues,
  type ChartIssueScanOptions,
  type ChartIssueScanResourceContext,
  type ScannedIssue,
} from "../edit/validation/chartIssueScan.ts";
import {
  CHART_ISSUE_KINDS,
  type ChartIssue,
  type ChartIssueKind,
} from "../edit/validation/chartIssueTypes.ts";
import {
  DEFAULT_NOTE_DENSITY_OPTIONS,
  type NoteDensityOptions,
} from "../edit/validation/noteDensityScan.ts";

/** Optional filters for one chart inspection. */
export interface ChartInspectOptions {
  /** Per-kind switches; a missing kind means enabled. */
  readonly checks?: Readonly<Partial<Record<ChartIssueKind, boolean>>>;
  /** Override the density model thresholds for this scan. */
  readonly density?: Partial<NoteDensityOptions>;
}

/** One completed chart inspection. */
export interface ChartInspection {
  readonly chartFingerprint: string | null;
  readonly issues: readonly ChartIssue[];
  /** Highest same-time note count found by the density estimate. */
  readonly peak: number;
  readonly counts: Readonly<Record<ChartIssueKind, number>>;
}

/** Merge caller overrides over the editor's default scan options. */
export function chartInspectScanOptions(options: ChartInspectOptions): ChartIssueScanOptions {
  const checks: Partial<Record<ChartIssueKind, boolean>> = {};
  for (const kind of CHART_ISSUE_KINDS) {
    checks[kind] = options.checks?.[kind] !== false;
  }
  return {
    checks,
    densityOptions: { ...DEFAULT_NOTE_DENSITY_OPTIONS, ...options.density },
  };
}

/** Scan one detached chart snapshot with the same scanner the issue panel uses. */
export function inspectChartSnapshot(
  snapshot: ChartReadSnapshot,
  chartFingerprint: string | null,
  options: ChartInspectOptions = {},
  resourceContext?: ChartIssueScanResourceContext,
): ChartInspection {
  const result = scanChartIssues({
    // The scanner only reads the chart; the detached snapshot is already frozen.
    chart: snapshot as unknown as Chart,
    options: chartInspectScanOptions(options),
    ...(resourceContext ? { resourceContext } : {}),
  });
  const counts = Object.fromEntries(CHART_ISSUE_KINDS.map((kind) => [kind, 0])) as Record<
    ChartIssueKind,
    number
  >;
  const issues: ChartIssue[] = [];
  for (const issue of result.issues as readonly ScannedIssue[]) {
    counts[issue.kind] += 1;
    issues.push(Object.freeze(issue as ChartIssue));
  }
  return Object.freeze({
    chartFingerprint,
    issues: Object.freeze(issues),
    peak: result.densityPeak,
    counts: Object.freeze(counts),
  });
}
