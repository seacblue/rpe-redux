/** Owns the host boundary for asynchronous, revision-scoped chart analysis. */
import { createLateBound } from "../../utils/lateBound.ts";
import type {
  ChartReadCollection,
  ChartReadItem,
  ChartReadOptions,
  ChartReadPageOptions,
} from "../../api/chart.ts";
import type { HitTestAtRequest, HitTestAtSnapshot } from "../hitTest/api.ts";

/** Worker-backed analysis operations exposed to the public API adapters. */
export interface TemporalAnalysisApiHost {
  read<Collection extends ChartReadCollection>(
    collection: Collection,
    options?: ChartReadOptions,
  ): Promise<readonly ChartReadItem<Collection>[]>;
  readPage<Collection extends ChartReadCollection>(
    collection: Collection,
    options?: ChartReadPageOptions & ChartReadOptions,
  ): Promise<{
    readonly items: readonly ChartReadItem<Collection>[];
    readonly total: number;
  }>;
  queryAt(request: HitTestAtRequest): Promise<HitTestAtSnapshot>;
}

const temporalAnalysisBinding = createLateBound<TemporalAnalysisApiHost>();

/** Bind the mounted worker-backed analysis host; returns its disposer. */
export function connectTemporalAnalysisApi(host: TemporalAnalysisApiHost): () => void {
  return temporalAnalysisBinding.bind(host);
}

/** Return the mounted analysis host, or null before the editor starts. */
export function getTemporalAnalysisApi(): TemporalAnalysisApiHost | null {
  return temporalAnalysisBinding.value();
}
