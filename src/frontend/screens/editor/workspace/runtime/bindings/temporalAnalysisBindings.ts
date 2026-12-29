/** Connects the editor's current chart to the asynchronous analysis worker. */
import { getChartApi } from "../../../../../../core/edit/chart/api.ts";
import { connectTemporalAnalysisApi } from "../../../../../../core/edit/analysis/api.ts";
import { chartFingerprint } from "../../../../../../core/edit/document/chartRevision.ts";
import type { TemporalAnalysisApiHost } from "../../../../../../core/edit/analysis/api.ts";
import type {
  TemporalAnalysisRevision,
  TemporalAnalysisWorkerRequest,
  TemporalAnalysisWorkerResponse,
} from "../../../../../../core/edit/analysis/temporalAnalysisProtocol.ts";
import type {
  ChartReadCollection,
  ChartReadItem,
  ChartReadOptions,
  ChartReadPageOptions,
} from "../../../../../../core/api/chart.ts";
import type { Chart } from "../../../../../../core/global/chart/chart.ts";
import type {
  HitTestAtRequest,
  HitTestAtSnapshot,
} from "../../../../../../core/edit/hitTest/api.ts";
import type { Preview } from "../../preview/scene/preview.ts";
import type { Timeline } from "../../timeline/surface/timeline.ts";

interface TemporalAnalysisBindings {
  preview: Preview;
  timeline: Timeline;
}

interface Pending<T> {
  readonly resolve: (value: T) => void;
  readonly reject: (error: unknown) => void;
}

let nextRequestId = 0;

/** Construct an error that callers can safely classify as an obsolete request. */
function staleError(message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code: "stale_read" });
}

/**
 * Build a namespaced supersede key for requests that carry an explicit non-empty
 * `requestId`. Requests without a token return `null` and run concurrently
 * without cancelling each other.
 */
function analysisSupersedeKey(request: TemporalAnalysisWorkerRequest): string | null {
  if (request.kind === "read" || request.kind === "read-page") {
    const raw = request.options.requestId;
    return typeof raw === "string" && raw.trim().length > 0 ? `read:${raw}` : null;
  }
  if (request.kind === "query-at") {
    const raw = request.request.requestId;
    return typeof raw === "string" && raw.trim().length > 0 ? `query-at:${raw}` : null;
  }
  return null;
}

/** Create a Worker-backed host whose index is replaced only at chart revisions. */
export function createTemporalAnalysisHost({
  preview,
  timeline,
}: TemporalAnalysisBindings): TemporalAnalysisApiHost & { dispose(): void } {
  const worker = new Worker(new URL("./temporalAnalysis.worker.ts", import.meta.url), {
    type: "module",
  });
  const pending = new Map<number, Pending<unknown>>();
  let indexedChart: Chart | null = null;
  let indexedRevision: TemporalAnalysisRevision | null = null;
  let indexReady: Promise<void> | null = null;
  let disposed = false;
  const activeAnalysis = new Map<string, { id: number; reject: (error: unknown) => void }>();

  const clearIndex = (target?: Promise<void>): void => {
    if (target !== undefined && indexReady !== target) {
      return;
    }
    indexedChart = null;
    indexedRevision = null;
    indexReady = null;
  };

  const chartFor = (request?: HitTestAtRequest): Chart | null => {
    if (request?.surface === "timeline") {
      return timeline.getSession().chart;
    }
    return preview.chart ?? timeline.getSession().chart;
  };

  const revisionFor = async (chart: Chart): Promise<TemporalAnalysisRevision> => {
    const mounted = await getChartApi()?.state();
    if (mounted?.chartFingerprint) {
      return mounted;
    }
    const fingerprint = chartFingerprint(chart);
    return {
      chartFingerprint: fingerprint,
      generation:
        indexedRevision?.chartFingerprint === fingerprint
          ? indexedRevision.generation
          : (indexedRevision?.generation ?? 0) + 1,
    };
  };

  const post = <T>(message: TemporalAnalysisWorkerRequest): Promise<T> => {
    if (disposed) {
      return Promise.reject(staleError("Chart analysis worker was disposed"));
    }
    return new Promise<T>((resolve, reject) => {
      pending.set(message.id, { resolve: resolve as (value: unknown) => void, reject });
      try {
        worker.postMessage(message);
      } catch (error) {
        pending.delete(message.id);
        reject(error);
      }
    });
  };

  const ensureIndex = (chart: Chart, revision: TemporalAnalysisRevision): Promise<void> => {
    if (
      indexedChart === chart &&
      indexedRevision?.chartFingerprint === revision.chartFingerprint &&
      indexedRevision.generation === revision.generation
    ) {
      return indexReady ?? Promise.resolve();
    }
    indexedChart = chart;
    indexedRevision = revision;
    const id = ++nextRequestId;
    const ready = post<void>({ kind: "set-chart", id, chart, revision }).then(
      () => undefined,
      (error) => {
        clearIndex(ready);
        throw error;
      },
    );
    indexReady = ready;
    return ready;
  };

  const run = async <T>(
    chart: Chart,
    revision: TemporalAnalysisRevision,
    request: TemporalAnalysisWorkerRequest,
  ): Promise<T> => {
    await ensureIndex(chart, revision);
    if (disposed) {
      throw staleError("Chart analysis worker was disposed");
    }
    if (
      indexedChart !== chart ||
      indexedRevision?.chartFingerprint !== revision.chartFingerprint ||
      indexedRevision.generation !== revision.generation
    ) {
      throw staleError(
        "Chart changed before the asynchronous request ran; retry against the new revision",
      );
    }
    const supersedeKey = analysisSupersedeKey(request);
    if (!supersedeKey) {
      return post<T>(request);
    }
    const previous = activeAnalysis.get(supersedeKey);
    if (previous) {
      previous.reject(staleError("Analysis request was superseded by a newer request"));
    }
    const promise = post<T>(request);
    activeAnalysis.set(supersedeKey, {
      id: request.id,
      reject: (error) => {
        const current = pending.get(request.id);
        if (!current) {
          return;
        }
        pending.delete(request.id);
        current.reject(error);
      },
    });
    void promise.then(
      () => {
        if (activeAnalysis.get(supersedeKey)?.id === request.id) {
          activeAnalysis.delete(supersedeKey);
        }
      },
      () => {
        if (activeAnalysis.get(supersedeKey)?.id === request.id) {
          activeAnalysis.delete(supersedeKey);
        }
      },
    );
    return promise;
  };

  worker.onmessage = (event: MessageEvent<TemporalAnalysisWorkerResponse>) => {
    const response = event.data;
    const request = pending.get(response.id);
    if (!request) {
      return;
    }
    pending.delete(response.id);
    if (response.kind === "error") {
      request.reject(new Error(response.message));
    } else if (response.kind === "ready") {
      request.resolve(undefined);
    } else {
      request.resolve(response);
    }
  };
  worker.onerror = (event: ErrorEvent) => {
    const error = new Error(event.message || "Chart analysis worker failed");
    clearIndex();
    activeAnalysis.clear();
    for (const request of pending.values()) {
      request.reject(error);
    }
    pending.clear();
  };

  const host: TemporalAnalysisApiHost & { dispose(): void } = {
    async read<Collection extends ChartReadCollection>(
      collection: Collection,
      options: ChartReadOptions = {},
    ): Promise<readonly ChartReadItem<Collection>[]> {
      const chart = chartFor();
      if (!chart) {
        return [];
      }
      const revision = await revisionFor(chart);
      if (
        (options.chartFingerprint !== undefined &&
          options.chartFingerprint !== revision.chartFingerprint) ||
        (options.generation !== undefined && options.generation !== revision.generation)
      ) {
        throw staleError(
          "Chart changed before the asynchronous read started; retry against the new revision",
        );
      }
      const response = await run<TemporalAnalysisWorkerResponse>(chart, revision, {
        kind: "read",
        id: ++nextRequestId,
        collection,
        options,
        revision,
      });
      if (response.kind !== "read") {
        throw new Error("Unexpected chart analysis worker response");
      }
      if ((await revisionFor(chart)).generation !== response.revision.generation) {
        throw staleError("Chart changed while reading; retry against the new revision");
      }
      return response.items as readonly ChartReadItem<Collection>[];
    },
    async readPage<Collection extends ChartReadCollection>(
      collection: Collection,
      options: ChartReadPageOptions & ChartReadOptions = {},
    ): Promise<{
      readonly items: readonly ChartReadItem<Collection>[];
      readonly total: number;
    }> {
      const chart = chartFor();
      if (!chart) {
        return { items: [], total: 0 };
      }
      const revision = await revisionFor(chart);
      if (
        (options.chartFingerprint !== undefined &&
          options.chartFingerprint !== revision.chartFingerprint) ||
        (options.generation !== undefined && options.generation !== revision.generation)
      ) {
        throw staleError(
          "Chart changed before the asynchronous page read started; retry against the new revision",
        );
      }
      const response = await run<TemporalAnalysisWorkerResponse>(chart, revision, {
        kind: "read-page",
        id: ++nextRequestId,
        collection,
        options,
        revision,
      });
      if (response.kind !== "read-page") {
        throw new Error("Unexpected chart analysis worker response");
      }
      if ((await revisionFor(chart)).generation !== response.revision.generation) {
        throw staleError("Chart changed while reading a page; retry against the new revision");
      }
      return {
        items: response.items as readonly ChartReadItem<Collection>[],
        total: response.total,
      };
    },
    async queryAt(request: HitTestAtRequest): Promise<HitTestAtSnapshot> {
      const chart = chartFor(request);
      if (!chart) {
        return {
          chartFingerprint: null,
          generation: 0,
          totalHits: 0,
          truncated: false,
          ordering: "lineIndex,notes,judgeLine,eventTrack,eventIndex",
          hits: [],
        };
      }
      const revision = await revisionFor(chart);
      if (
        (request.chartFingerprint !== undefined &&
          request.chartFingerprint !== revision.chartFingerprint) ||
        (request.generation !== undefined && request.generation !== revision.generation)
      ) {
        throw staleError(
          "Chart changed before the asynchronous query started; retry against the new revision",
        );
      }
      const response = await run<TemporalAnalysisWorkerResponse>(chart, revision, {
        kind: "query-at",
        id: ++nextRequestId,
        request,
        revision,
      });
      if (response.kind !== "query-at") {
        throw new Error("Unexpected chart analysis worker response");
      }
      if ((await revisionFor(chart)).generation !== response.revision.generation) {
        throw staleError("Chart changed while querying; retry against the new revision");
      }
      return {
        chartFingerprint: response.revision.chartFingerprint,
        generation: response.revision.generation,
        ...response.result,
      };
    },
    dispose(): void {
      disposed = true;
      clearIndex();
      worker.terminate();
      for (const request of pending.values()) {
        request.reject(staleError("Chart analysis worker was disposed"));
      }
      pending.clear();
      activeAnalysis.clear();
    },
  };
  return host;
}

/** Mount one analysis host and return its worker and late-bound disposers. */
export function connectTemporalAnalysisWorker(bindings: TemporalAnalysisBindings): () => void {
  const host = createTemporalAnalysisHost(bindings);
  const disconnect = connectTemporalAnalysisApi(host);
  return () => {
    disconnect();
    host.dispose();
  };
}
