/** Defines the bounded message protocol between the editor and analysis worker. */
import type { Chart } from "../../global/chart/chart.ts";
import type {
  ChartReadCollection,
  ChartReadItem,
  ChartReadOptions,
  ChartReadPageOptions,
} from "../../api/chart.ts";
import type { HitTestAtRequest } from "../hitTest/api.ts";
import type { HitTestQueryResult } from "../hitTest/query.ts";

export interface TemporalAnalysisRevision {
  readonly chartFingerprint: string | null;
  readonly generation: number;
}

export type TemporalAnalysisWorkerRequest =
  | {
      readonly kind: "set-chart";
      readonly id: number;
      readonly chart: Chart;
      readonly revision: TemporalAnalysisRevision;
    }
  | {
      readonly kind: "read";
      readonly id: number;
      readonly revision: TemporalAnalysisRevision;
      readonly collection: ChartReadCollection;
      readonly options: ChartReadOptions;
    }
  | {
      readonly kind: "read-page";
      readonly id: number;
      readonly revision: TemporalAnalysisRevision;
      readonly collection: ChartReadCollection;
      readonly options: ChartReadPageOptions & ChartReadOptions;
    }
  | {
      readonly kind: "query-at";
      readonly id: number;
      readonly revision: TemporalAnalysisRevision;
      readonly request: HitTestAtRequest;
    };

export type TemporalAnalysisWorkerResponse =
  | {
      readonly kind: "ready";
      readonly id: number;
      readonly revision: TemporalAnalysisRevision;
    }
  | {
      readonly kind: "read";
      readonly id: number;
      readonly revision: TemporalAnalysisRevision;
      readonly collection: ChartReadCollection;
      readonly items: readonly ChartReadItem<ChartReadCollection>[];
    }
  | {
      readonly kind: "query-at";
      readonly id: number;
      readonly revision: TemporalAnalysisRevision;
      readonly result: HitTestQueryResult;
    }
  | {
      readonly kind: "read-page";
      readonly id: number;
      readonly revision: TemporalAnalysisRevision;
      readonly collection: ChartReadCollection;
      readonly items: readonly ChartReadItem<ChartReadCollection>[];
      readonly total: number;
    }
  | { readonly kind: "error"; readonly id: number; readonly message: string };
