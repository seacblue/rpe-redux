/** Owns the frozen plugin facade for detached chart reads and stable object lookup. */
import { getChartApi, readAllChartItems, type ChartApi } from "../edit/chart/api.ts";
import { apiCall, unavailableResult } from "./support.ts";
import type { ChartInspection, ChartInspectOptions } from "./chartInspect.ts";
import type { ApiResult } from "./contract.ts";
import type {
  ChartReadCollection,
  ChartEventReadRef,
  ChartReadEvent,
  ChartReadFilterOptions,
  ChartReadLine,
  ChartReadLineGroup,
  ChartReadLineSummary,
  ChartReadMeta,
  ChartReadNote,
  ChartReadTiming,
  ChartNoteReadRef,
  ChartReadAllResult,
  ChartReadState,
  ChartReadRange,
  ChartReadItem,
  ChartResourceReference,
} from "../edit/chart/api.ts";
import type { ChartObjectId } from "../global/chart/identity.ts";

export type ChartReadProjection = "full" | "summary";

export interface ChartReadOptions extends ChartReadFilterOptions {
  readonly chartFingerprint?: string | null;
  /** Use the lightweight line projection; omitted means full line data. */
  readonly projection?: ChartReadProjection;
}

/** Run one facade call against the connected chart runtime. */
function withChart<T>(run: (api: ChartApi) => T): ApiResult<T> {
  const api = getChartApi();
  return api ? apiCall(() => run(api)) : unavailableResult<T>("No editor chart runtime connected");
}

/** Detached chart reads exposed to plugins. */
export const chart = Object.freeze({
  /** Run the editor's structural and density checks over a detached snapshot. */
  inspect(options: ChartInspectOptions = {}): ApiResult<ChartInspection> {
    const api = getChartApi();
    if (!api) {
      return unavailableResult<ChartInspection>("No editor chart runtime connected");
    }
    const inspection = api.inspect(options);
    if (!inspection) {
      return unavailableResult<ChartInspection>("No chart document is open");
    }
    return apiCall(() => inspection);
  },
  /** The current chart fingerprint and revision generation. */
  state(): ApiResult<ChartReadState> {
    return withChart((api) => api.state());
  },
  /** Return the authored note/event content bounds, not the media duration. */
  range(): ApiResult<ChartReadRange> {
    return withChart((api) => api.range());
  },
  /** Read one collection completely; paging remains an internal host detail. */
  read<Collection extends ChartReadCollection>(
    collection: Collection,
    options?: ChartReadOptions,
  ): ApiResult<readonly ChartReadItem<Collection>[]> {
    const api = getChartApi();
    if (!api) {
      return unavailableResult<readonly ChartReadItem<Collection>[]>(
        "No editor chart runtime connected",
      );
    }
    const { projection, ...readOptions } = options ?? {};
    if (projection === "summary") {
      if (collection !== "lines") {
        return {
          ok: false,
          error: { code: "invalid_request", message: "Only line reads support projection=summary" },
        };
      }
      const summaries = api
        .lineSummaries()
        .filter(
          (line) =>
            (readOptions.lineId === undefined || line.id === readOptions.lineId) &&
            (readOptions.lineIndex === undefined || line.index === readOptions.lineIndex) &&
            (readOptions.lineIds === undefined ||
              (line.id !== null && readOptions.lineIds.includes(line.id))) &&
            (readOptions.lineIndices === undefined || readOptions.lineIndices.includes(line.index)),
        );
      return apiCall(() => summaries) as ApiResult<readonly ChartReadItem<Collection>[]>;
    }
    const result: ChartReadAllResult<ChartReadItem<Collection>> = readAllChartItems(
      (target, pageOptions) => api.read(target, pageOptions),
      collection,
      readOptions,
    );
    if (result.status === "invalid_request") {
      return {
        ok: false,
        error: {
          code: "invalid_request",
          message: `Chart read request was rejected: ${result.reason}`,
        },
      };
    }
    if (result.status === "stale_read") {
      return {
        ok: false,
        error: {
          code: "stale_read",
          message: "Chart changed while reading; retry against the new revision",
        },
      };
    }
    return { ok: true, value: result.items };
  },
  /** Return the chart META projection for callers that want the common header directly. */
  metadata(): ApiResult<ChartReadMeta | null> {
    return withChart((api) => api.metadata());
  },
  /** Return all detached judge lines in chart order. */
  lines(): ApiResult<readonly ChartReadLine[]> {
    return withChart((api) => api.lines());
  },
  /** Return all detached note references with owning-line metadata. */
  notes(): ApiResult<readonly ChartNoteReadRef[]> {
    return withChart((api) => api.notes());
  },
  /** Return all detached event references with line and layer metadata. */
  events(): ApiResult<readonly ChartEventReadRef[]> {
    return withChart((api) => api.events());
  },
  /** Song, image, texture, and attach-ui resource names declared by the chart. */
  resources(): ApiResult<readonly ChartResourceReference[]> {
    return withChart((api) => api.resources());
  },
  /** Return named judge-line folders and their current line indices. */
  lineGroups(): ApiResult<readonly ChartReadLineGroup[]> {
    return withChart((api) => api.lineGroups());
  },
  /** One judge line by id, or null when the id is unknown. */
  line(id: ChartObjectId): ApiResult<ChartReadLine | null> {
    return withChart((api) => api.line(id));
  },
  /** A line's parent id, or the owning line id for a note or event. */
  parentId(id: ChartObjectId): ApiResult<ChartObjectId | null> {
    return withChart((api) => api.parentId(id));
  },
  /** One note reference by id, or null when the id is unknown. */
  note(id: ChartObjectId): ApiResult<ChartNoteReadRef | null> {
    return withChart((api) => api.note(id));
  },
  /** One event reference by id, or null when the id is unknown. */
  event(id: ChartObjectId): ApiResult<ChartEventReadRef | null> {
    return withChart((api) => api.event(id));
  },
});

export type ChartHandle = typeof chart;

export type {
  ChartEventReadRef,
  ChartReadCollection,
  ChartReadEvent,
  ChartReadFilterOptions,
  ChartReadItem,
  ChartReadLine,
  ChartReadLineGroup,
  ChartReadLineSummary,
  ChartReadMeta,
  ChartReadNote,
  ChartReadTiming,
  ChartNoteReadRef,
  ChartReadAllResult,
  ChartReadState,
  ChartReadRange,
  ChartResourceReference,
};
export type { ChartObjectId } from "../global/chart/identity.ts";
