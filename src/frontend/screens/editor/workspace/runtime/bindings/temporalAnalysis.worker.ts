/** Builds and serves the revision-scoped chart analysis index off the UI thread. */
import {
  readLineSummaries,
  normalizeReadFilter,
  matchesBeatWindow,
  matchesLineFilter,
} from "../../../../../../core/edit/chart/readFilter.ts";
import {
  createTemporalChartIndex,
  queryIndexedChartAtTime,
  readIndexedWindow,
} from "../../../../../../core/edit/analysis/temporalIndex.ts";
import type {
  ChartReadCollection,
  ChartReadItem,
  ChartReadPageOptions,
} from "../../../../../../core/api/chart.ts";
import type { Chart } from "../../../../../../core/global/chart/chart.ts";
import type {
  TemporalAnalysisWorkerRequest,
  TemporalAnalysisWorkerResponse,
} from "../../../../../../core/edit/analysis/temporalAnalysisProtocol.ts";
import type { TemporalAnalysisRevision } from "../../../../../../core/edit/analysis/temporalAnalysisProtocol.ts";

const scope = globalThis as typeof globalThis & {
  onmessage: ((event: MessageEvent<TemporalAnalysisWorkerRequest>) => void) | null;
  postMessage(message: TemporalAnalysisWorkerResponse): void;
};

let index: ReturnType<typeof createTemporalChartIndex> | null = null;
let currentRevision: TemporalAnalysisRevision | null = null;

/** Return the worker's current revision after a chart has been installed. */
function revision(): TemporalAnalysisRevision {
  if (!currentRevision) {
    throw new Error("Chart analysis index is not ready");
  }
  return currentRevision;
}

/** Convert seconds filters to beats and validate one worker-side read filter. */
function readFilter(
  chart: Chart,
  options: Record<string, unknown>,
): ReturnType<typeof normalizeReadFilter> {
  const next = { ...options } as Record<string, unknown>;
  const fromSeconds = next.fromSeconds;
  const toSeconds = next.toSeconds;
  delete next.fromSeconds;
  delete next.toSeconds;
  if (fromSeconds !== undefined || toSeconds !== undefined) {
    if (
      (fromSeconds !== undefined &&
        (typeof fromSeconds !== "number" || !Number.isFinite(fromSeconds))) ||
      (toSeconds !== undefined && (typeof toSeconds !== "number" || !Number.isFinite(toSeconds))) ||
      (fromSeconds !== undefined && toSeconds !== undefined && fromSeconds > toSeconds)
    ) {
      return "invalid";
    }
    const tempo = index?.tempo;
    if (!tempo) {
      return "invalid";
    }
    if (fromSeconds !== undefined) {
      next.fromBeat = tempo.beat(fromSeconds);
    }
    if (toSeconds !== undefined) {
      next.toBeat = tempo.beat(toSeconds);
    }
  }
  return normalizeReadFilter(next);
}

/** Read one collection from the immutable worker index. */
function readCollection(
  chart: Chart,
  collection: ChartReadCollection,
  options: Record<string, unknown>,
): readonly ChartReadItem<ChartReadCollection>[] {
  const filter = readFilter(chart, options);
  if (filter === "invalid") {
    throw new RangeError("Invalid chart read filter");
  }
  if (!index) {
    throw new Error("Chart analysis index is not ready");
  }
  if (collection === "notes" || collection === "events") {
    const limit =
      typeof options.limit === "number" && Number.isSafeInteger(options.limit) && options.limit > 0
        ? Math.min(options.limit, 1000)
        : Number.MAX_SAFE_INTEGER;
    return readIndexedWindow(index, collection, filter, limit)
      .items as unknown as readonly ChartReadItem<ChartReadCollection>[];
  }
  if (collection === "metadata") {
    return [structuredClone(chart.META)] as readonly ChartReadItem<ChartReadCollection>[];
  }
  if (collection === "timing") {
    return (chart.BPMList ?? [])
      .filter((entry) => !filter || matchesBeatWindow(entry.startTime, entry.startTime, filter))
      .map((entry) => structuredClone(entry)) as readonly ChartReadItem<ChartReadCollection>[];
  }
  if (options.projection === "summary") {
    if (collection !== "lines") {
      throw new RangeError("Only line reads support projection=summary");
    }
    return readLineSummaries(chart, revision().chartFingerprint).filter((line) => {
      const source = chart.judgeLineList?.[line.index];
      return source ? matchesLineFilter(source, line.index, filter) : false;
    }) as unknown as readonly ChartReadItem<ChartReadCollection>[];
  }
  return (chart.judgeLineList ?? [])
    .map((line, lineIndex) => ({ line, lineIndex }))
    .filter(({ line, lineIndex }) => matchesLineFilter(line, lineIndex, filter))
    .map(({ line }) => structuredClone(line)) as readonly ChartReadItem<ChartReadCollection>[];
}

/** Read one bounded page and its revision-stable total from the worker index. */
function readPageCollection(
  chart: Chart,
  collection: ChartReadCollection,
  options: ChartReadPageOptions & { readonly generation?: number },
): {
  readonly items: readonly ChartReadItem<ChartReadCollection>[];
  readonly total: number;
} {
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 50;
  if (collection === "notes" || collection === "events") {
    const filter = readFilter(chart, options as Record<string, unknown>);
    if (filter === "invalid") {
      throw new RangeError("Invalid chart read filter");
    }
    if (!index) {
      throw new Error("Chart analysis index is not ready");
    }
    const window = readIndexedWindow(index, collection, filter, Number.MAX_SAFE_INTEGER);
    return {
      items: window.items.slice(
        offset,
        offset + limit,
      ) as readonly ChartReadItem<ChartReadCollection>[],
      total: window.total,
    };
  }
  const items = readCollection(chart, collection, {
    ...options,
    limit: Number.MAX_SAFE_INTEGER,
  });
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
  };
}

scope.onmessage = (event) => {
  const request = event.data;
  try {
    if (request.kind === "set-chart") {
      index = createTemporalChartIndex(request.chart);
      currentRevision = request.revision as typeof currentRevision;
      scope.postMessage({ kind: "ready", id: request.id, revision: request.revision });
      return;
    }
    if (!index) {
      throw new Error("Chart analysis index is not ready");
    }
    if (request.kind === "query-at") {
      scope.postMessage({
        kind: "query-at",
        id: request.id,
        revision: request.revision,
        result: queryIndexedChartAtTime(index, request.request),
      });
      return;
    }
    if (request.kind === "read") {
      scope.postMessage({
        kind: "read",
        id: request.id,
        revision: request.revision,
        collection: request.collection,
        items: readCollection(
          index.chart,
          request.collection,
          request.options as Record<string, unknown>,
        ),
      });
      return;
    }
    if (request.kind === "read-page") {
      const page = readPageCollection(index.chart, request.collection, request.options);
      scope.postMessage({
        kind: "read-page",
        id: request.id,
        revision: request.revision,
        collection: request.collection,
        items: page.items,
        total: page.total,
      });
      return;
    }
    throw new Error(`Unknown chart analysis request: ${request.kind}`);
  } catch (error) {
    scope.postMessage({
      kind: "error",
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
