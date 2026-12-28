/**
 * Filter normalization, cursor encoding, and lightweight line summaries for
 * the detached chart read model (`core/edit/chart/api.ts`).
 *
 * Isolates optional collection filter predicates, cursor serialization, and
 * WeakMap-cached judge-line summaries so `api.ts` stays focused on detached
 * page traversal and host binding.
 */
import {
  isNoteType,
  lineParentIndex,
  type Chart,
  type JudgeLine,
} from "../../global/chart/chart.ts";
import { MAX_BASE_EVENT_LAYERS } from "../../global/chart/chartVocabulary.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import { registeredChartDocument } from "../../global/chart/streaming/chartDocumentRegistry.ts";
import { summarizeChartLine } from "../../global/chart/streaming/chartLineSummary.ts";
import {
  LINE_FLAG_NOISE,
  LINE_FLAG_SHADER,
} from "../../global/chart/streaming/chartStreamTypes.ts";
import { beatValue, isBeat } from "../../global/chart/timing/beat.ts";
import { TempoMap } from "../../global/chart/timing/tempo.ts";

/** Default page size for paged chart reads. */
export const DEFAULT_PAGE_SIZE = 50;
/** Maximum page size enforced across paged chart reads and cursors. */
export const MAX_PAGE_SIZE = 100;

/** Collection names supported by paged chart reads. */
export type ChartReadCollectionName = "metadata" | "timing" | "lines" | "notes" | "events";

/** Lightweight judge-line summary computed without cloning notes or events. */
export interface ChartReadLineSummary {
  readonly id: ChartObjectId | null;
  readonly index: number;
  readonly name: string;
  readonly group: number;
  readonly father: number;
  readonly parentId: ChartObjectId | null;
  readonly noteCount: number;
  readonly eventCount: number;
  readonly speedEventCount: number;
  readonly startSeconds: number | null;
  readonly endSeconds: number | null;
  readonly startBeat: number | null;
  readonly endBeat: number | null;
  readonly hasShader: boolean;
  readonly isNoise: boolean;
}

/** Optional filter predicates shared by `chart.read`. */
export interface ChartReadFilterOptions {
  readonly lineId?: ChartObjectId;
  readonly lineIndex?: number;
  /** Read notes and events from any of these judge-line ids. */
  readonly lineIds?: readonly ChartObjectId[];
  /** Read notes and events from any of these zero-based judge-line indices. */
  readonly lineIndices?: readonly number[];
  readonly fromBeat?: number | readonly number[];
  readonly toBeat?: number | readonly number[];
  /** Inclusive lower chart-time bound in seconds; converted to beats for the cursor. */
  readonly fromSeconds?: number;
  /** Inclusive upper chart-time bound in seconds; converted to beats for the cursor. */
  readonly toSeconds?: number;
  readonly eventType?: string;
  readonly layer?: number | "extended";
  readonly noteType?: number;
}

/** Validated, canonicalized filter values stored in cursors and applied during scans. */
export interface NormalizedChartReadFilter {
  readonly lineId?: ChartObjectId;
  readonly lineIndex?: number;
  readonly lineIds?: readonly ChartObjectId[];
  readonly lineIndices?: readonly number[];
  readonly fromBeat?: number;
  readonly toBeat?: number;
  readonly eventType?: string;
  readonly layer?: number | "extended";
  readonly noteType?: number;
}

/** Opaque paging continuation state captured at one chart revision. */
export interface ChartReadCursor {
  readonly collection: ChartReadCollectionName;
  readonly chartFingerprint: string | null;
  readonly generation: number;
  readonly offset: number;
  /** Page size captured when the cursor was issued, so continuation keeps it. */
  readonly limit?: number;
  /** Normalized filter captured when the cursor was issued. */
  readonly filter?: NormalizedChartReadFilter;
}

/** Parse a beat selector into a finite numeric beat, or null when invalid. */
function parseBeatFilter(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (Array.isArray(value) && isBeat(value)) {
    const numeric = beatValue(value);
    return Number.isFinite(numeric) ? numeric : null;
  }
  return null;
}

/** Validate and normalize optional read filter options; `"invalid"` flags bad input. */
export function normalizeReadFilter(
  options: ChartReadFilterOptions,
): NormalizedChartReadFilter | null | "invalid" {
  let hasAny = false;
  let lineId: ChartObjectId | undefined;
  let lineIndex: number | undefined;
  let lineIds: readonly ChartObjectId[] | undefined;
  let lineIndices: readonly number[] | undefined;
  let fromBeat: number | undefined;
  let toBeat: number | undefined;
  let eventType: string | undefined;
  let layer: number | "extended" | undefined;
  let noteType: number | undefined;

  if (options.lineId !== undefined) {
    if (typeof options.lineId !== "string" || !options.lineId.trim()) {
      return "invalid";
    }
    lineId = options.lineId;
    hasAny = true;
  }
  if (options.lineIndex !== undefined) {
    if (
      typeof options.lineIndex !== "number" ||
      !Number.isSafeInteger(options.lineIndex) ||
      options.lineIndex < 0
    ) {
      return "invalid";
    }
    lineIndex = options.lineIndex;
    hasAny = true;
  }
  if (options.lineIds !== undefined) {
    if (!Array.isArray(options.lineIds) || options.lineIds.length === 0) {
      return "invalid";
    }
    const ids = new Set<ChartObjectId>();
    for (const id of options.lineIds) {
      if (typeof id !== "string" || !id.trim()) {
        return "invalid";
      }
      ids.add(id as ChartObjectId);
    }
    lineIds = Object.freeze([...ids].sort());
    hasAny = true;
  }
  if (options.lineIndices !== undefined) {
    if (!Array.isArray(options.lineIndices) || options.lineIndices.length === 0) {
      return "invalid";
    }
    const indices = new Set<number>();
    for (const index of options.lineIndices) {
      if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) {
        return "invalid";
      }
      indices.add(index);
    }
    lineIndices = Object.freeze([...indices].sort((left, right) => left - right));
    hasAny = true;
  }
  if (options.fromBeat !== undefined) {
    const parsed = parseBeatFilter(options.fromBeat);
    if (parsed === null) {
      return "invalid";
    }
    fromBeat = parsed;
    hasAny = true;
  }
  if (options.toBeat !== undefined) {
    const parsed = parseBeatFilter(options.toBeat);
    if (parsed === null) {
      return "invalid";
    }
    toBeat = parsed;
    hasAny = true;
  }
  if (fromBeat !== undefined && toBeat !== undefined && fromBeat > toBeat) {
    return "invalid";
  }
  if (options.eventType !== undefined) {
    if (typeof options.eventType !== "string" || !options.eventType.trim()) {
      return "invalid";
    }
    eventType = options.eventType;
    hasAny = true;
  }
  if (options.layer !== undefined) {
    if (
      options.layer !== "extended" &&
      (typeof options.layer !== "number" ||
        !Number.isSafeInteger(options.layer) ||
        options.layer < 0 ||
        options.layer >= MAX_BASE_EVENT_LAYERS)
    ) {
      return "invalid";
    }
    layer = options.layer;
    hasAny = true;
  }
  if (options.noteType !== undefined) {
    if (!isNoteType(options.noteType)) {
      return "invalid";
    }
    noteType = options.noteType;
    hasAny = true;
  }
  if (!hasAny) {
    return null;
  }
  return {
    ...(lineId === undefined ? {} : { lineId }),
    ...(lineIndex === undefined ? {} : { lineIndex }),
    ...(lineIds === undefined ? {} : { lineIds }),
    ...(lineIndices === undefined ? {} : { lineIndices }),
    ...(fromBeat === undefined ? {} : { fromBeat }),
    ...(toBeat === undefined ? {} : { toBeat }),
    ...(eventType === undefined ? {} : { eventType }),
    ...(layer === undefined ? {} : { layer }),
    ...(noteType === undefined ? {} : { noteType }),
  };
}

/** True when two normalized filter objects describe the exact same predicate. */
export function sameReadFilter(
  left: NormalizedChartReadFilter | null | undefined,
  right: NormalizedChartReadFilter | null | undefined,
): boolean {
  if (!left && !right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return (
    left.lineId === right.lineId &&
    left.lineIndex === right.lineIndex &&
    sameList(left.lineIds, right.lineIds) &&
    sameList(left.lineIndices, right.lineIndices) &&
    left.fromBeat === right.fromBeat &&
    left.toBeat === right.toBeat &&
    left.eventType === right.eventType &&
    left.layer === right.layer &&
    left.noteType === right.noteType
  );
}

/** True when two optional primitive lists are identical in order and content. */
function sameList<T>(left: readonly T[] | undefined, right: readonly T[] | undefined): boolean {
  if (left === right) {
    return true;
  }
  if (!left || !right || left.length !== right.length) {
    return false;
  }
  return left.every((value, index) => value === right[index]);
}

/** Whether a timed beat interval overlaps `[fromBeat, toBeat]`. */
export function matchesBeatWindow(
  startBeat: readonly number[] | undefined,
  endBeat: readonly number[] | undefined,
  filter: NormalizedChartReadFilter,
): boolean {
  if (filter.fromBeat === undefined && filter.toBeat === undefined) {
    return true;
  }
  try {
    const start = startBeat ? beatValue(startBeat) : Number.NaN;
    const end = endBeat ? beatValue(endBeat) : start;
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      return false;
    }
    if (filter.fromBeat !== undefined && end < filter.fromBeat) {
      return false;
    }
    if (filter.toBeat !== undefined && start > filter.toBeat) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Whether one judge line matches the lineId/lineIndex portion of a filter. */
export function matchesLineFilter(
  line: JudgeLine,
  lineIndex: number,
  filter: NormalizedChartReadFilter | null,
): boolean {
  if (!filter) {
    return true;
  }
  if (filter.lineIndex !== undefined && lineIndex !== filter.lineIndex) {
    return false;
  }
  if (filter.lineId !== undefined && line.id !== filter.lineId) {
    return false;
  }
  if (
    filter.lineIds !== undefined &&
    (line.id === undefined || !filter.lineIds.includes(line.id))
  ) {
    return false;
  }
  if (filter.lineIndices !== undefined && !filter.lineIndices.includes(lineIndex)) {
    return false;
  }
  return true;
}

/** Encodes a read cursor as an opaque, URL-safe string. */
export function encodeCursor(cursor: ChartReadCursor): string {
  return `chart-read-v1.${encodeURIComponent(JSON.stringify(cursor))}`;
}

/** Returns the requested page size, or null when it is not a positive integer. */
export function pageSize(value: number | undefined): number | null {
  if (value === undefined) {
    return DEFAULT_PAGE_SIZE;
  }
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, MAX_PAGE_SIZE) : null;
}

/** Returns the requested start offset, or null when it is not a non-negative integer. */
export function pageOffset(value: number | undefined): number | null {
  if (value === undefined) {
    return 0;
  }
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Decodes a read cursor; null means malformed or unsupported input. */
export function decodeCursor(value: string): ChartReadCursor | null {
  if (!value.startsWith("chart-read-v1.")) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(value.slice("chart-read-v1.".length)));
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    const cursor = parsed as Partial<ChartReadCursor>;
    if (
      !["metadata", "timing", "lines", "notes", "events"].includes(cursor.collection ?? "") ||
      (cursor.chartFingerprint !== null && typeof cursor.chartFingerprint !== "string") ||
      !Number.isSafeInteger(cursor.generation) ||
      !Number.isSafeInteger(cursor.offset) ||
      (cursor.offset ?? -1) < 0 ||
      (cursor.limit !== undefined &&
        (!Number.isSafeInteger(cursor.limit) || cursor.limit < 1 || cursor.limit > MAX_PAGE_SIZE))
    ) {
      return null;
    }
    if (cursor.filter !== undefined) {
      if (!cursor.filter || typeof cursor.filter !== "object" || Array.isArray(cursor.filter)) {
        return null;
      }
      const normalized = normalizeReadFilter(cursor.filter);
      if (normalized === "invalid") {
        return null;
      }
      return {
        ...(cursor as ChartReadCursor),
        ...(normalized ? { filter: normalized } : {}),
      };
    }
    return cursor as ChartReadCursor;
  } catch {
    return null;
  }
}

const cachedLineSummaries = new WeakMap<
  Chart,
  { readonly fingerprint: string | null; readonly summaries: readonly ChartReadLineSummary[] }
>();

/** Build or reuse lightweight summaries for every judge line without cloning notes or events. */
export function readLineSummaries(
  source: Chart | null,
  fingerprint: string | null,
): readonly ChartReadLineSummary[] {
  if (!source) {
    return Object.freeze([]);
  }
  const cached = cachedLineSummaries.get(source);
  if (cached && cached.fingerprint === fingerprint) {
    return cached.summaries;
  }
  const lines = source.judgeLineList ?? [];
  const indexed = registeredChartDocument(source)?.index?.lines;
  const useIndex = Array.isArray(indexed) && indexed.length === lines.length;
  let tempo: TempoMap | null = null;
  const readTempo = (): TempoMap => {
    if (!tempo) {
      tempo = new TempoMap(
        source.BPMList?.length ? source.BPMList : [{ bpm: 120, startTime: [0, 0, 1] }],
      );
    }
    return tempo;
  };
  const summaries = lines.map((line, index): ChartReadLineSummary => {
    const raw = useIndex
      ? indexed[index]
      : summarizeChartLine(line, index, readTempo(), 0, 0, { includeFingerprint: false });
    const father = raw ? raw.father : lineParentIndex(line?.father);
    const parentId = Number.isInteger(father) && father >= 0 ? (lines[father]?.id ?? null) : null;
    return Object.freeze({
      id: (line?.id ?? (raw?.id as ChartObjectId | undefined) ?? null) as ChartObjectId | null,
      index,
      name: typeof line?.Name === "string" ? line.Name : "",
      group: raw?.group ?? (Number.isFinite(Number(line?.Group)) ? Number(line?.Group) : 0),
      father,
      parentId,
      noteCount: raw?.noteCount ?? line?.notes?.length ?? 0,
      eventCount: raw?.eventCount ?? 0,
      speedEventCount: raw?.speedEventCount ?? 0,
      startSeconds: raw?.startSeconds ?? null,
      endSeconds: raw?.endSeconds ?? null,
      startBeat: raw?.startBeat ?? null,
      endBeat: raw?.endBeat ?? null,
      hasShader: Boolean((raw?.flags ?? 0) & LINE_FLAG_SHADER),
      isNoise: Boolean((raw?.flags ?? 0) & LINE_FLAG_NOISE),
    });
  });
  const frozen = Object.freeze(summaries);
  cachedLineSummaries.set(source, { fingerprint, summaries: frozen });
  return frozen;
}

/** Minimal page shape required to drain any chart collection locally. */
export type DrainableChartPage<T> =
  | {
      readonly status: "ok";
      readonly chartFingerprint: string | null;
      readonly generation: number;
      readonly items: readonly T[];
      readonly total: number;
      readonly nextCursor: string | null;
    }
  | {
      readonly status: "stale_read";
      readonly requestedFingerprint: string | null;
      readonly currentFingerprint: string | null;
    }
  | {
      readonly status: "invalid_request";
      readonly reason:
        | "invalid_offset"
        | "invalid_limit"
        | "invalid_cursor"
        | "conflicting_paging"
        | "invalid_filter";
    };

/** Minimal options accepted by `drainChartPages`. */
export interface DrainChartPagesOptions extends ChartReadFilterOptions {
  readonly chartFingerprint?: string | null;
  readonly limit?: number;
  readonly projection?: "full" | "summary";
}

/** Outcome of draining every page of one chart collection. */
export type DrainChartPagesResult<T> =
  | {
      readonly status: "ok";
      readonly chartFingerprint: string | null;
      readonly generation: number;
      readonly items: readonly T[];
      readonly total: number;
    }
  | {
      readonly status: "stale_read";
      readonly requestedFingerprint: string | null;
      readonly currentFingerprint: string | null;
    }
  | {
      readonly status: "invalid_request";
      readonly reason:
        | "invalid_offset"
        | "invalid_limit"
        | "invalid_cursor"
        | "conflicting_paging"
        | "invalid_filter";
    };

/**
 * Drain every page of one collection internally while forwarding filter options.
 *
 * The caller receives one array and never handles a cursor or page offset.
 */
export async function drainChartPages<Collection extends ChartReadCollectionName, Item>(
  read: (
    collection: Collection,
    options?: ChartReadFilterOptions & {
      readonly chartFingerprint?: string | null;
      readonly cursor?: string | null;
      readonly offset?: number;
      readonly limit?: number;
      readonly projection?: "full" | "summary";
    },
  ) => DrainableChartPage<Item> | Promise<DrainableChartPage<Item>>,
  collection: Collection,
  options: DrainChartPagesOptions = {},
): Promise<DrainChartPagesResult<Item>> {
  const items: Item[] = [];
  const limit = options.limit ?? MAX_PAGE_SIZE;
  const filterOptions: ChartReadFilterOptions = {
    ...(options.lineId === undefined ? {} : { lineId: options.lineId }),
    ...(options.lineIndex === undefined ? {} : { lineIndex: options.lineIndex }),
    ...(options.lineIds === undefined ? {} : { lineIds: options.lineIds }),
    ...(options.lineIndices === undefined ? {} : { lineIndices: options.lineIndices }),
    ...(options.fromBeat === undefined ? {} : { fromBeat: options.fromBeat }),
    ...(options.toBeat === undefined ? {} : { toBeat: options.toBeat }),
    ...(options.fromSeconds === undefined ? {} : { fromSeconds: options.fromSeconds }),
    ...(options.toSeconds === undefined ? {} : { toSeconds: options.toSeconds }),
    ...(options.eventType === undefined ? {} : { eventType: options.eventType }),
    ...(options.layer === undefined ? {} : { layer: options.layer }),
    ...(options.noteType === undefined ? {} : { noteType: options.noteType }),
  };
  let cursor: string | null = null;
  for (;;) {
    const page = await read(collection, {
      ...(cursor ? { cursor } : { offset: 0, ...filterOptions }),
      limit,
      ...(options.projection ? { projection: options.projection } : {}),
      ...(options.chartFingerprint === undefined
        ? {}
        : { chartFingerprint: options.chartFingerprint }),
    });
    if (page.status === "invalid_request") {
      return page;
    }
    if (page.status === "stale_read") {
      return {
        status: "stale_read",
        requestedFingerprint: page.requestedFingerprint,
        currentFingerprint: page.currentFingerprint,
      };
    }
    items.push(...page.items);
    if (!page.nextCursor) {
      return {
        status: "ok",
        chartFingerprint: page.chartFingerprint,
        generation: page.generation,
        items: Object.freeze(items),
        total: page.total,
      };
    }
    cursor = page.nextCursor;
  }
}
