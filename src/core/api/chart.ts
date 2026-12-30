/** Owns the frozen plugin facade for detached chart reads and stable object lookup. */
import { getChartApi, readAllChartItems, type ChartApi } from "../edit/chart/api.ts";
import { apiCallAsync, unavailableResult } from "./support.ts";
import type { ChartInspection, ChartInspectOptions } from "./chartInspect.ts";
import type { ApiResult } from "./contract.ts";
import type {
  ChartReadBlockArea,
  ChartReadMediaElement,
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
  ChartReadPageOptions,
  ChartReadState,
  ChartReadRange,
  ChartReadItem,
  ChartResourceReference,
} from "../edit/chart/api.ts";
import type { ChartObjectId } from "../global/chart/identity.ts";

export type ChartReadProjection = "full" | "summary";

export interface ChartReadOptions extends ChartReadFilterOptions {
  readonly chartFingerprint?: string | null;
  readonly generation?: number;
  /** Optional result bound for an asynchronous read. */
  readonly limit?: number;
  /** Caller-owned token used to supersede an older asynchronous read. */
  readonly requestId?: string;
  /** Use the lightweight line projection; omitted means full line data. */
  readonly projection?: ChartReadProjection;
}

/** Run one facade call against the connected chart runtime. */
async function withChart<T>(run: (api: ChartApi) => T | Promise<T>): Promise<ApiResult<T>> {
  const api = getChartApi();
  if (!api) {
    return unavailableResult<T>("No editor chart runtime connected");
  }
  return apiCallAsync(async () => await run(api));
}

/** Detached chart reads exposed to plugins. */
export const chart = Object.freeze({
  /** Run the editor's structural and density checks over a detached snapshot. */
  async inspect(options: ChartInspectOptions = {}): Promise<ApiResult<ChartInspection>> {
    const api = getChartApi();
    if (!api) {
      return unavailableResult<ChartInspection>("No editor chart runtime connected");
    }
    const result = await apiCallAsync(() => api.inspect(options));
    if (!result.ok) {
      return result;
    }
    const inspection = result.value;
    if (!inspection) {
      return unavailableResult<ChartInspection>("No chart document is open");
    }
    return { ok: true, value: inspection };
  },
  /** The current chart fingerprint and revision generation. */
  state(): Promise<ApiResult<ChartReadState>> {
    return withChart((api) => api.state());
  },
  /** Return the authored note/event content bounds, not the media duration. */
  range(): Promise<ApiResult<ChartReadRange>> {
    return withChart((api) => api.range());
  },
  /** Read one collection completely; paging remains an internal host detail. */
  async read<Collection extends ChartReadCollection>(
    collection: Collection,
    options?: ChartReadOptions,
  ): Promise<ApiResult<readonly ChartReadItem<Collection>[]>> {
    const api = getChartApi();
    if (!api) {
      return unavailableResult<readonly ChartReadItem<Collection>[]>(
        "No editor chart runtime connected",
      );
    }
    return apiCallAsync(async () => {
      const result = await readAllChartItems(api.read.bind(api), collection, options);
      if (result.status !== "ok") {
        throw Object.assign(new Error(`Chart read failed: ${result.status}`), {
          code: result.status === "stale_read" ? "stale_read" : "invalid_request",
          details: result,
        });
      }
      return result.items;
    });
  },
  /** Return the chart META projection for callers that want the common header directly. */
  metadata(): Promise<ApiResult<ChartReadMeta | null>> {
    return withChart((api) => api.metadata());
  },
  /** Return all detached judge lines in chart order. */
  lines(): Promise<ApiResult<readonly ChartReadLine[]>> {
    return withChart((api) => api.lines());
  },
  /** Return all detached note references with owning-line metadata. */
  notes(): Promise<ApiResult<readonly ChartNoteReadRef[]>> {
    return withChart((api) => api.notes());
  },
  /** Return all detached event references with line and layer metadata. */
  events(): Promise<ApiResult<readonly ChartEventReadRef[]>> {
    return withChart((api) => api.events());
  },
  /** Return all detached noise block areas in chart order. */
  blockAreas(): Promise<ApiResult<readonly ChartReadBlockArea[]>> {
    return withChart((api) => api.blockAreas());
  },
  /** Return all detached media elements in chart order. */
  mediaElements(): Promise<ApiResult<readonly ChartReadMediaElement[]>> {
    return withChart((api) => api.mediaElements());
  },
  /** Song, image, texture, and attach-ui resource names declared by the chart. */
  resources(): Promise<ApiResult<readonly ChartResourceReference[]>> {
    return withChart((api) => api.resources());
  },
  /** Return named judge-line folders and their current line indices. */
  lineGroups(): Promise<ApiResult<readonly ChartReadLineGroup[]>> {
    return withChart((api) => api.lineGroups());
  },
  /** One judge line by id, or null when the id is unknown. */
  line(id: ChartObjectId): Promise<ApiResult<ChartReadLine | null>> {
    return withChart((api) => api.line(id));
  },
  /** A line's parent id, or the owning line id for a note or event. */
  parentId(id: ChartObjectId): Promise<ApiResult<ChartObjectId | null>> {
    return withChart((api) => api.parentId(id));
  },
  /** One note reference by id, or null when the id is unknown. */
  note(id: ChartObjectId): Promise<ApiResult<ChartNoteReadRef | null>> {
    return withChart((api) => api.note(id));
  },
  /** One event reference by id, or null when the id is unknown. */
  event(id: ChartObjectId): Promise<ApiResult<ChartEventReadRef | null>> {
    return withChart((api) => api.event(id));
  },
  /** One noise block area by id, or null when the id is unknown. */
  blockArea(id: ChartObjectId): Promise<ApiResult<ChartReadBlockArea | null>> {
    return withChart((api) => api.blockArea(id));
  },
  /** One media element by id, or null when the id is unknown. */
  mediaElement(id: ChartObjectId): Promise<ApiResult<ChartReadMediaElement | null>> {
    return withChart((api) => api.mediaElement(id));
  },
});

export type ChartHandle = typeof chart;

export type {
  ChartEventReadRef,
  ChartReadBlockArea,
  ChartReadMediaElement,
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
  ChartReadPageOptions,
  ChartReadState,
  ChartReadRange,
  ChartResourceReference,
};
export type { ChartObjectId } from "../global/chart/identity.ts";
