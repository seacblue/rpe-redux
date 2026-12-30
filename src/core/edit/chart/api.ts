/* eslint-disable max-lines -- paged chart read model and the unified inspect entry share one host contract. */
/**
 * Owns the mounted editor's detached chart read model.
 *
 * This module exposes chart data without exposing the live session. It keeps
 * the public query seam beside the editor runtime and leaves the plugin facade
 * in `core/api` as a thin adapter.
 */
import {
  lineParentIndex,
  type BpmEntry,
  type Chart,
  type ChartMeta,
  type JudgeLine,
  type JudgeLineEvent,
  type JudgeLineNote,
} from "../../global/chart/chart.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import type { BlockArea } from "../../global/chart/noise/blockArea.ts";
import { mediaElementAssetName, type MediaElement } from "../../global/chart/media/mediaElement.ts";
import { beatValue } from "../../global/chart/timing/beat.ts";
import { TempoMap } from "../../global/chart/timing/tempo.ts";
import { createLateBound } from "../../utils/lateBound.ts";
import { chartFingerprint } from "../document/chartRevision.ts";
import type { ChartContentRange } from "../../global/chart/chartRange.ts";
import { chartRange } from "./chartRangeRead.ts";
import { readLineGroups } from "./lineGroupsRead.ts";
import {
  decodeCursor,
  drainChartPages,
  encodeCursor,
  matchesBeatWindow,
  matchesLineFilter,
  normalizeReadFilter,
  pageOffset,
  pageSize,
  readLineSummaries,
  sameReadFilter,
  type ChartReadFilterOptions,
  type ChartReadCollectionName,
  type ChartReadLineSummary,
  type NormalizedChartReadFilter,
} from "./readFilter.ts";
import {
  inspectChartSnapshot,
  type ChartInspection,
  type ChartInspectOptions,
} from "../../api/chartInspect.ts";
import type { TemporalAnalysisApiHost } from "../analysis/api.ts";

export type { ChartReadFilterOptions, ChartReadLineSummary } from "./readFilter.ts";

export type ReadonlyChart<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends string | number | boolean | bigint | symbol | null | undefined
    ? T
    : T extends readonly (infer Item)[]
      ? readonly ReadonlyChart<Item>[]
      : T extends object
        ? { readonly [Key in keyof T]: ReadonlyChart<T[Key]> }
        : T;

export type ChartReadSnapshot = ReadonlyChart<Chart>;
export type ChartReadMeta = ReadonlyChart<ChartMeta>;
export type ChartReadTiming = ReadonlyChart<BpmEntry>;
export type ChartReadLine = ReadonlyChart<JudgeLine>;
/** Detached folder metadata used to select judge lines without a full snapshot. */
export interface ChartReadLineGroup {
  readonly index: number;
  readonly name: string;
  readonly lineIndices: readonly number[];
}
export type ChartReadNote = ReadonlyChart<JudgeLineNote>;
export type ChartReadEvent = ReadonlyChart<JudgeLineEvent>;
export type ChartReadBlockArea = ReadonlyChart<BlockArea>;
export type ChartReadMediaElement = ReadonlyChart<MediaElement>;

export type ChartReadCollection = ChartReadCollectionName;

export type ChartReadItem<Collection extends ChartReadCollection> = Collection extends "metadata"
  ? ChartReadMeta
  : Collection extends "timing"
    ? ChartReadTiming
    : Collection extends "lines"
      ? ChartReadLine
      : Collection extends "notes"
        ? ChartNoteReadRef
        : Collection extends "blockAreas"
          ? ChartReadBlockArea
          : Collection extends "mediaElements"
            ? ChartReadMediaElement
            : ChartEventReadRef;

export interface ChartReadState {
  readonly chartFingerprint: string | null;
  readonly generation: number;
}

export type ChartReadRange = ChartContentRange;

export interface ChartReadPageOptions extends ChartReadFilterOptions {
  readonly chartFingerprint?: string | null;
  readonly cursor?: string | null;
  /** Optional lightweight projection for judge-line reads. */
  readonly projection?: "full" | "summary";
  /** Zero-based first item of the page. Ignored when `cursor` is supplied. */
  readonly offset?: number;
  /** Requested page size, clamped to the host maximum. Defaults to 50. */
  readonly limit?: number;
}

/** Stable reasons a paged read rejected its request. */
export type ChartReadPageIssue =
  "invalid_cursor" | "invalid_limit" | "invalid_offset" | "invalid_filter" | "conflicting_paging";

export type ChartReadPage<T> =
  | {
      readonly status: "ok";
      readonly chartFingerprint: string | null;
      readonly generation: number;
      readonly items: readonly T[];
      /** Zero-based item offset of the first returned item. */
      readonly offset: number;
      /** Page size the host applied after clamping. */
      readonly limit: number;
      /** Collection length at this revision, independent of the page. */
      readonly total: number;
      readonly hasMore: boolean;
      readonly nextCursor: string | null;
    }
  | {
      readonly status: "stale_read";
      readonly requestedFingerprint: string | null;
      readonly currentFingerprint: string | null;
      readonly requestedGeneration: number | null;
      readonly currentGeneration: number;
    }
  | {
      readonly status: "invalid_request";
      readonly reason: ChartReadPageIssue;
    };

export interface ChartNoteReadRef {
  readonly id: ChartObjectId;
  readonly lineId: ChartObjectId;
  readonly lineIndex: number;
  readonly index: number;
  readonly note: ChartReadNote;
}

export interface ChartEventReadRef {
  readonly id: ChartObjectId;
  readonly lineId: ChartObjectId;
  readonly lineIndex: number;
  readonly eventType: string;
  readonly layer: number | "extended";
  readonly index: number;
  readonly event: ChartReadEvent;
}

export interface ChartResourceReference {
  readonly kind: "song" | "background" | "lineTexture" | "attachUI" | "media";
  readonly name: string;
}

/** Options for reading a whole collection in one call. */
export interface ChartReadAllOptions extends ChartReadFilterOptions {
  readonly chartFingerprint?: string | null;
  /** Page size fetched internally; defaults to the host maximum. */
  readonly limit?: number;
  readonly projection?: "full" | "summary";
}

/** The complete collection at one revision, or the reason it could not be read. */
export type ChartReadAllResult<T> =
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
      readonly reason: ChartReadPageIssue;
    };

export interface ChartApiHost {
  chart(): Chart | null;
  revision?: () => Partial<ChartReadState>;
  /** Revision-scoped worker reads used by the mounted editor. */
  analysis?: () => Pick<TemporalAnalysisApiHost, "readPage"> | null;
  /** Current document assets, used by the unified issue scan. */
  assets?: () => ReadonlyMap<string, Uint8Array>;
  /** Current document name, used to resolve relative resource paths. */
  chartName?: () => string;
}

export interface ChartApi {
  readonly version: number;
  state(): Promise<ChartReadState>;
  range(): Promise<ChartReadRange>;
  read<Collection extends ChartReadCollection>(
    collection: Collection,
    options?: ChartReadPageOptions,
  ): Promise<ChartReadPage<ChartReadItem<Collection>>>;
  snapshot(): Promise<ChartReadSnapshot | null>;
  metadata(): Promise<ChartReadMeta | null>;
  resources(): Promise<readonly ChartResourceReference[]>;
  lines(): Promise<readonly ChartReadLine[]>;
  lineGroups(): Promise<readonly ChartReadLineGroup[]>;
  lineSummaries(): Promise<readonly ChartReadLineSummary[]>;
  line(id: ChartObjectId): Promise<ChartReadLine | null>;
  parentId(id: ChartObjectId): Promise<ChartObjectId | null>;
  notes(): Promise<readonly ChartNoteReadRef[]>;
  note(id: ChartObjectId): Promise<ChartNoteReadRef | null>;
  events(): Promise<readonly ChartEventReadRef[]>;
  event(id: ChartObjectId): Promise<ChartEventReadRef | null>;
  blockAreas(): Promise<readonly ChartReadBlockArea[]>;
  blockArea(id: ChartObjectId): Promise<ChartReadBlockArea | null>;
  mediaElements(): Promise<readonly ChartReadMediaElement[]>;
  mediaElement(id: ChartObjectId): Promise<ChartReadMediaElement | null>;
  inspect(options?: ChartInspectOptions): Promise<ChartInspection | null>;
}

/** Recursively freezes an object graph, tolerating cycles. */
function freezeDeep<T>(value: T, seen = new WeakSet<object>()): ReadonlyChart<T> {
  if (!value || typeof value !== "object") {
    return value as ReadonlyChart<T>;
  }
  const object = value as object;
  if (seen.has(object)) {
    return value as ReadonlyChart<T>;
  }
  seen.add(object);
  for (const child of Object.values(object)) {
    freezeDeep(child, seen);
  }
  return Object.freeze(value) as ReadonlyChart<T>;
}

// A plain session replaces the chart object at every committed edit, but a
// paged document keeps one facade and mutates its slots in place. The whole
// chart snapshot is therefore reused only while both the chart identity and its
// content fingerprint are current.
const detachedSnapshots = new WeakMap<
  Chart,
  { readonly fingerprint: string | null; readonly snapshot: ChartReadSnapshot }
>();
const detachedLineSnapshots = new WeakMap<object, ChartReadLine>();
const detachedMetaSnapshots = new WeakMap<object, ChartReadMeta>();
const detachedTimingSnapshots = new WeakMap<object, ChartReadTiming>();
const detachedNoteSnapshots = new WeakMap<object, ChartReadNote>();
const detachedEventSnapshots = new WeakMap<object, ChartReadEvent>();
const detachedBlockAreaSnapshots = new WeakMap<object, ChartReadBlockArea>();
const detachedMediaElementSnapshots = new WeakMap<object, ChartReadMediaElement>();

/** Clone and freeze one chart value while reusing the current source identity. */
function detachedValue<T extends object, R>(value: T, cache: WeakMap<object, R>): R {
  const cached = cache.get(value);
  if (cached) {
    return cached;
  }
  const snapshot = freezeDeep(structuredClone(value)) as R;
  cache.set(value, snapshot);
  return snapshot;
}

/** Return one detached line without copying unrelated lines or chart headers. */
function detachedLine(line: JudgeLine): ChartReadLine {
  return detachedValue(line, detachedLineSnapshots);
}

/** Return one detached metadata block without copying chart content. */
function detachedMeta(meta: ChartMeta): ChartReadMeta {
  return detachedValue(meta, detachedMetaSnapshots);
}

/** Return one detached tempo entry without copying the rest of the map. */
function detachedTiming(entry: BpmEntry): ChartReadTiming {
  return detachedValue(entry, detachedTimingSnapshots);
}

/** Return one detached note without copying its owning line. */
function detachedNote(note: JudgeLineNote): ChartReadNote {
  return detachedValue(note, detachedNoteSnapshots);
}

/** Return one detached event without copying its owning line. */
function detachedEvent(event: JudgeLineEvent): ChartReadEvent {
  return detachedValue(event, detachedEventSnapshots);
}

/** Return one detached noise block area without copying unrelated chart content. */
function detachedBlockArea(area: BlockArea): ChartReadBlockArea {
  return detachedValue(area, detachedBlockAreaSnapshots);
}

/** Return one detached media element without exposing mutable chart state. */
function detachedMediaElement(element: MediaElement): ChartReadMediaElement {
  return detachedValue(element, detachedMediaElementSnapshots);
}

/** Returns a frozen, detached copy of the chart for read-only consumers. */
function detachedChart(chart: Chart | null, fingerprint: string | null): ChartReadSnapshot | null {
  if (!chart) {
    return null;
  }
  const cached = detachedSnapshots.get(chart);
  if (cached && cached.fingerprint === fingerprint) {
    return cached.snapshot;
  }
  // A structured clone preserves the detached-read contract without first
  // building a second whole-chart JSON string. The old serialize/parse path
  // could exceed the browser string limit on million-event charts.
  const snapshot = freezeDeep(structuredClone(chart));
  detachedSnapshots.set(chart, { fingerprint, snapshot });
  return snapshot;
}

interface ChartCapture {
  readonly source: Chart | null;
  readonly revision: ChartReadState;
}

type SourceItem = ChartNoteReadRef | ChartEventReadRef;
type SourceItemFactory = () => SourceItem;

/** Beat used to order a filtered page; malformed times sort after valid ones. */
function sourceItemStartBeat(item: SourceItem): number {
  const payload = "note" in item ? item.note : item.event;
  const startTime = (payload as { readonly startTime?: unknown }).startTime;
  try {
    const beat = Array.isArray(startTime) ? beatValue(startTime) : Number(startTime);
    return Number.isFinite(beat) ? beat : Number.MAX_SAFE_INTEGER;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

/** Visit source items lazily so skipped pages never clone their payloads. */
function visitSourceItems(
  source: Chart | null,
  collection: "notes" | "events",
  visit: (id: ChartObjectId, create: SourceItemFactory) => boolean,
  filter: NormalizedChartReadFilter | null = null,
): void {
  for (const [lineIndex, line] of (source?.judgeLineList ?? []).entries()) {
    if (!line.id || !matchesLineFilter(line, lineIndex, filter)) {
      continue;
    }
    const lineId = line.id;
    if (collection === "notes") {
      for (const [index, note] of (line.notes ?? []).entries()) {
        if (!note?.id) {
          continue;
        }
        if (filter) {
          if (filter.noteType !== undefined && note.type !== filter.noteType) {
            continue;
          }
          if (!matchesBeatWindow(note.startTime, note.endTime, filter)) {
            continue;
          }
        }
        const id = note.id;
        if (
          visit(id, () =>
            Object.freeze({
              id,
              lineId,
              lineIndex,
              index,
              note: detachedNote(note),
            }),
          )
        ) {
          return;
        }
      }
      continue;
    }
    const layers: [NonNullable<JudgeLine["extended"]> | null, number | "extended"][] = (
      line.eventLayers ?? []
    ).map((layer, layerIndex) => [layer, layerIndex]);
    if (line.extended) {
      layers.push([line.extended, "extended"]);
    }
    for (const [layer, layerIndex] of layers) {
      if (!layer) {
        continue;
      }
      if (filter?.layer !== undefined && layerIndex !== filter.layer) {
        continue;
      }
      for (const [eventType, events] of Object.entries(layer)) {
        if (!eventType.endsWith("Events") || !Array.isArray(events)) {
          continue;
        }
        if (filter?.eventType !== undefined && eventType !== filter.eventType) {
          continue;
        }
        for (const [index, event] of events.entries()) {
          if (!event || typeof event !== "object" || !event.id) {
            continue;
          }
          if (filter && !matchesBeatWindow(event.startTime, event.endTime, filter)) {
            continue;
          }
          const id = event.id as ChartObjectId;
          if (
            visit(id, () =>
              Object.freeze({
                id,
                lineId,
                lineIndex,
                eventType,
                layer: layerIndex,
                index,
                event: detachedEvent(event as JudgeLineEvent),
              }),
            )
          ) {
            return;
          }
        }
      }
    }
  }
}

/** Resolve a line's parent, or the owning line for a note/event. */
function parentId(source: Chart | null, id: ChartObjectId): ChartObjectId | null {
  const lines = source?.judgeLineList ?? [];
  const line = lines.find((candidate) => candidate.id === id);
  if (line) {
    const parent = lineParentIndex(line.father);
    return Number.isInteger(parent) && parent >= 0 ? (lines[parent]?.id ?? null) : null;
  }
  let owner: ChartObjectId | null = null;
  visitSourceItems(source, "notes", (itemId, create) => {
    if (itemId === id) {
      owner = (create() as ChartNoteReadRef).lineId;
      return true;
    }
    return false;
  });
  if (owner) {
    return owner;
  }
  visitSourceItems(source, "events", (itemId, create) => {
    if (itemId === id) {
      owner = (create() as ChartEventReadRef).lineId;
      return true;
    }
    return false;
  });
  return owner;
}

/** Return chart-declared resource names without exposing the mutable asset map. */
function resourceReferences(snapshot: ChartReadSnapshot): readonly ChartResourceReference[] {
  const references: ChartResourceReference[] = [];
  const add = (kind: ChartResourceReference["kind"], name: unknown): void => {
    if (
      typeof name === "string" &&
      name &&
      !references.some((entry) => entry.kind === kind && entry.name === name)
    ) {
      references.push(Object.freeze({ kind, name }));
    }
  };
  add("song", snapshot.META.song);
  add("background", snapshot.META.background);
  for (const line of snapshot.judgeLineList ?? []) {
    add("lineTexture", line.Texture);
    add("attachUI", line.attachUI);
  }
  for (const element of snapshot.mediaElementList ?? []) {
    add("media", mediaElementAssetName(element));
  }
  return Object.freeze(references);
}

/** Read one page directly from the live chart without assembling all items. */
function readPageFromSource(
  source: Chart | null,
  collection: ChartReadCollection,
  offset: number,
  size: number,
  filter: NormalizedChartReadFilter | null = null,
): readonly unknown[] {
  if (!source) {
    return Object.freeze([]);
  }
  if (collection === "metadata") {
    return offset === 0 ? Object.freeze([detachedMeta(source.META)]) : Object.freeze([]);
  }
  if (collection === "timing") {
    const entries = filter
      ? (source.BPMList ?? []).filter((entry) =>
          matchesBeatWindow(entry.startTime, entry.startTime, filter),
        )
      : (source.BPMList ?? []);
    const page = entries.slice(offset, offset + size).map(detachedTiming);
    return Object.freeze(page);
  }
  if (collection === "lines") {
    const lines = filter
      ? (source.judgeLineList ?? []).filter((line, lineIndex) =>
          matchesLineFilter(line, lineIndex, filter),
        )
      : (source.judgeLineList ?? []);
    const page = lines.slice(offset, offset + size).map(detachedLine);
    return Object.freeze(page);
  }
  if (collection === "blockAreas") {
    const areas = filter
      ? (source.blockAreaList ?? []).filter((area) =>
          matchesBeatWindow(area.appearTime, area.disappearTime, filter),
        )
      : (source.blockAreaList ?? []);
    const page = areas.slice(offset, offset + size).map(detachedBlockArea);
    return Object.freeze(page);
  }
  if (collection === "mediaElements") {
    const elements = filter
      ? (source.mediaElementList ?? []).filter((element) =>
          matchesBeatWindow(element.appear, element.disappear, filter),
        )
      : (source.mediaElementList ?? []);
    const page = elements.slice(offset, offset + size).map(detachedMediaElement);
    return Object.freeze(page);
  }

  // A filtered page is ordered by authored beat, not by note/event storage
  // order. Materialize only the matching refs so sort order stays stable
  // across cursor pages.
  if (filter) {
    const matched: SourceItem[] = [];
    visitSourceItems(
      source,
      collection,
      (_id, create) => {
        matched.push(create());
        return false;
      },
      filter,
    );
    matched.sort((left, right) => sourceItemStartBeat(left) - sourceItemStartBeat(right));
    return Object.freeze(matched.slice(offset, offset + size));
  }

  const items: SourceItem[] = [];
  let seen = 0;
  visitSourceItems(
    source,
    collection,
    (_id, create) => {
      if (seen < offset) {
        seen += 1;
        return false;
      }
      if (items.length >= size) {
        return true;
      }
      seen += 1;
      items.push(create());
      return false;
    },
    filter,
  );
  return Object.freeze(items);
}

interface CollectionCount {
  readonly fingerprint: string | null;
  readonly total: number;
}

const collectionCounts = new WeakMap<Chart, Partial<Record<"notes" | "events", CollectionCount>>>();

/** Count one item collection without cloning or freezing its payloads. */
function countSourceItems(
  source: Chart,
  collection: "notes" | "events",
  filter: NormalizedChartReadFilter | null = null,
): number {
  let total = 0;
  visitSourceItems(
    source,
    collection,
    () => {
      total += 1;
      return false;
    },
    filter,
  );
  return total;
}

/** Collection length for one revision, cached per chart identity and fingerprint when unfiltered. */
function collectionTotal(
  source: Chart | null,
  collection: ChartReadCollection,
  fingerprint: string | null,
  filter: NormalizedChartReadFilter | null = null,
): number {
  if (!source) {
    return 0;
  }
  if (collection === "metadata") {
    return 1;
  }
  if (collection === "timing") {
    return filter
      ? (source.BPMList ?? []).filter((entry) =>
          matchesBeatWindow(entry.startTime, entry.startTime, filter),
        ).length
      : (source.BPMList?.length ?? 0);
  }
  if (collection === "lines") {
    return filter
      ? (source.judgeLineList ?? []).filter((line, lineIndex) =>
          matchesLineFilter(line, lineIndex, filter),
        ).length
      : (source.judgeLineList?.length ?? 0);
  }
  if (collection === "blockAreas") {
    return filter
      ? (source.blockAreaList ?? []).filter((area) =>
          matchesBeatWindow(area.appearTime, area.disappearTime, filter),
        ).length
      : (source.blockAreaList?.length ?? 0);
  }
  if (collection === "mediaElements") {
    return filter
      ? (source.mediaElementList ?? []).filter((element) =>
          matchesBeatWindow(element.appear, element.disappear, filter),
        ).length
      : (source.mediaElementList?.length ?? 0);
  }
  if (filter) {
    return countSourceItems(source, collection, filter);
  }
  const cached = collectionCounts.get(source)?.[collection];
  if (cached && cached.fingerprint === fingerprint) {
    return cached.total;
  }
  const count = Object.freeze({
    fingerprint,
    total: countSourceItems(source, collection),
  });
  const entry = collectionCounts.get(source) ?? {};
  entry[collection] = count;
  collectionCounts.set(source, entry);
  return count.total;
}

/**
 * Read every item of one collection by draining pages internally.
 *
 * The caller receives one array and never handles a cursor or page offset.
 * Pages are fetched through the supplied `read`, so the sandbox can collect
 * them across the bridge without sending one oversized result.
 */
export function readAllChartItems<Collection extends ChartReadCollection>(
  read: (
    collection: Collection,
    options?: ChartReadPageOptions,
  ) => ChartReadPage<ChartReadItem<Collection>> | Promise<ChartReadPage<ChartReadItem<Collection>>>,
  collection: Collection,
  options: ChartReadAllOptions = {},
): Promise<ChartReadAllResult<ChartReadItem<Collection>>> {
  return drainChartPages(read, collection, options);
}

/** Builds the detached chart read model over one host. */
export function createChartApi(host: ChartApiHost): ChartApi {
  let previousChart: Chart | null | undefined;
  let previousFingerprint: string | null | undefined;
  let localGeneration = 0;

  const capture = (): ChartCapture => {
    const source = host.chart();
    const computedFingerprint = chartFingerprint(source);
    if (source !== previousChart || computedFingerprint !== previousFingerprint) {
      localGeneration += 1;
      previousChart = source;
      previousFingerprint = computedFingerprint;
    }
    const suppliedRevision = host.revision?.();
    return {
      source,
      revision: Object.freeze({
        chartFingerprint: suppliedRevision?.chartFingerprint ?? computedFingerprint,
        generation: suppliedRevision?.generation ?? localGeneration,
      }),
    };
  };

  const current = async (): Promise<ChartReadSnapshot | null> => {
    const captured = capture();
    return detachedChart(captured.source, captured.revision.chartFingerprint);
  };
  const read = async <Collection extends ChartReadCollection>(
    collection: Collection,
    options: ChartReadPageOptions = {},
  ): Promise<ChartReadPage<ChartReadItem<Collection>>> => {
    const cursor = options.cursor ? decodeCursor(options.cursor) : null;
    if (options.cursor && !cursor) {
      return { status: "invalid_request", reason: "invalid_cursor" };
    }
    if (cursor && options.offset !== undefined) {
      return { status: "invalid_request", reason: "conflicting_paging" };
    }
    const offset = cursor?.offset ?? pageOffset(options.offset);
    if (offset === null) {
      return { status: "invalid_request", reason: "invalid_offset" };
    }
    const size = pageSize(options.limit ?? cursor?.limit);
    if (size === null) {
      return { status: "invalid_request", reason: "invalid_limit" };
    }
    const captureResult = capture();
    let filterOptions = options;
    if (options.fromSeconds !== undefined || options.toSeconds !== undefined) {
      if (options.fromBeat !== undefined || options.toBeat !== undefined) {
        return { status: "invalid_request", reason: "invalid_filter" };
      }
      const fromSeconds = options.fromSeconds;
      const toSeconds = options.toSeconds;
      if (
        (fromSeconds !== undefined &&
          (typeof fromSeconds !== "number" || !Number.isFinite(fromSeconds))) ||
        (toSeconds !== undefined &&
          (typeof toSeconds !== "number" || !Number.isFinite(toSeconds))) ||
        (fromSeconds !== undefined && toSeconds !== undefined && fromSeconds > toSeconds)
      ) {
        return { status: "invalid_request", reason: "invalid_filter" };
      }
      try {
        const tempo = new TempoMap(
          captureResult.source?.BPMList?.length
            ? captureResult.source.BPMList
            : [{ bpm: 120, startTime: [0, 0, 1] }],
        );
        filterOptions = {
          ...options,
          ...(fromSeconds === undefined ? {} : { fromBeat: tempo.beat(fromSeconds) }),
          ...(toSeconds === undefined ? {} : { toBeat: tempo.beat(toSeconds) }),
        };
      } catch {
        return { status: "invalid_request", reason: "invalid_filter" };
      }
    }
    const requestedFilter = normalizeReadFilter(filterOptions);
    if (requestedFilter === "invalid") {
      return { status: "invalid_request", reason: "invalid_filter" };
    }
    if (cursor && requestedFilter && !sameReadFilter(cursor.filter, requestedFilter)) {
      return { status: "invalid_request", reason: "conflicting_paging" };
    }
    const filter = cursor ? (cursor.filter ?? null) : requestedFilter;

    const requestedFingerprint = cursor?.chartFingerprint ?? options.chartFingerprint ?? null;
    const requestedGeneration = cursor?.generation ?? null;
    if (
      cursor &&
      (cursor.collection !== collection ||
        cursor.chartFingerprint !== captureResult.revision.chartFingerprint ||
        cursor.generation !== captureResult.revision.generation)
    ) {
      return {
        status: "stale_read",
        requestedFingerprint,
        currentFingerprint: captureResult.revision.chartFingerprint,
        requestedGeneration,
        currentGeneration: captureResult.revision.generation,
      };
    }
    if (
      options.chartFingerprint !== undefined &&
      options.chartFingerprint !== captureResult.revision.chartFingerprint
    ) {
      return {
        status: "stale_read",
        requestedFingerprint: options.chartFingerprint,
        currentFingerprint: captureResult.revision.chartFingerprint,
        requestedGeneration,
        currentGeneration: captureResult.revision.generation,
      };
    }

    const analysis =
      collection !== "blockAreas" &&
      collection !== "mediaElements" &&
      captureResult.source &&
      captureResult.revision.chartFingerprint
        ? host.analysis?.()
        : null;
    if (analysis) {
      let page: Awaited<ReturnType<typeof analysis.readPage>>;
      try {
        page = await analysis.readPage(collection, {
          ...filter,
          offset,
          limit: size,
          projection: options.projection,
          chartFingerprint: captureResult.revision.chartFingerprint,
          generation: captureResult.revision.generation,
        });
      } catch (error) {
        if ((error as { code?: unknown })?.code === "stale_read") {
          const current = capture().revision;
          return {
            status: "stale_read",
            requestedFingerprint: captureResult.revision.chartFingerprint,
            currentFingerprint: current.chartFingerprint,
            requestedGeneration: captureResult.revision.generation,
            currentGeneration: current.generation,
          };
        }
        throw error;
      }
      const current = capture().revision;
      if (
        current.chartFingerprint !== captureResult.revision.chartFingerprint ||
        current.generation !== captureResult.revision.generation
      ) {
        return {
          status: "stale_read",
          requestedFingerprint: captureResult.revision.chartFingerprint,
          currentFingerprint: current.chartFingerprint,
          requestedGeneration: captureResult.revision.generation,
          currentGeneration: current.generation,
        };
      }
      const total = page.total;
      const items = page.items as readonly ChartReadItem<Collection>[];
      const nextOffset = offset + items.length;
      const hasMore = nextOffset < total;
      const nextCursor = hasMore
        ? encodeCursor({
            collection,
            chartFingerprint: captureResult.revision.chartFingerprint,
            generation: captureResult.revision.generation,
            offset: nextOffset,
            limit: size,
            ...(filter ? { filter } : {}),
          })
        : null;
      return {
        status: "ok",
        chartFingerprint: captureResult.revision.chartFingerprint,
        generation: captureResult.revision.generation,
        items: Object.freeze([...items]),
        offset,
        limit: size,
        total,
        hasMore,
        nextCursor,
      };
    }

    const summaryItems =
      collection === "lines" && options.projection === "summary"
        ? readLineSummaries(captureResult.source, captureResult.revision.chartFingerprint).filter(
            (line) => {
              const source = captureResult.source?.judgeLineList?.[line.index];
              return source ? matchesLineFilter(source, line.index, filter) : false;
            },
          )
        : null;
    const total =
      summaryItems?.length ??
      collectionTotal(
        captureResult.source,
        collection,
        captureResult.revision.chartFingerprint,
        filter,
      );
    const items = (
      summaryItems
        ? summaryItems.slice(offset, offset + size)
        : readPageFromSource(captureResult.source, collection, offset, size, filter)
    ) as readonly ChartReadItem<Collection>[];
    const nextOffset = offset + items.length;
    const hasMore = nextOffset < total;
    const nextCursor = hasMore
      ? encodeCursor({
          collection,
          chartFingerprint: captureResult.revision.chartFingerprint,
          generation: captureResult.revision.generation,
          offset: nextOffset,
          limit: size,
          ...(filter ? { filter } : {}),
        })
      : null;
    return {
      status: "ok",
      chartFingerprint: captureResult.revision.chartFingerprint,
      generation: captureResult.revision.generation,
      items: Object.freeze([...items]),
      offset,
      limit: size,
      total,
      hasMore,
      nextCursor,
    } as ChartReadPage<ChartReadItem<Collection>>;
  };

  return {
    version: 1,
    async state(): Promise<ChartReadState> {
      return capture().revision;
    },
    async range(): Promise<ChartReadRange> {
      return chartRange(capture().source);
    },
    read,
    snapshot: current,
    async metadata(): Promise<ChartReadMeta | null> {
      const source = capture().source;
      return source ? detachedMeta(source.META) : null;
    },
    async resources(): Promise<readonly ChartResourceReference[]> {
      const source = capture().source;
      return source ? resourceReferences(source) : Object.freeze([]);
    },
    async lines(): Promise<readonly ChartReadLine[]> {
      return Object.freeze((capture().source?.judgeLineList ?? []).map(detachedLine));
    },
    async lineGroups(): Promise<readonly ChartReadLineGroup[]> {
      return readLineGroups(capture().source);
    },
    async lineSummaries(): Promise<readonly ChartReadLineSummary[]> {
      const captured = capture();
      return readLineSummaries(captured.source, captured.revision.chartFingerprint);
    },
    async line(id: ChartObjectId): Promise<ChartReadLine | null> {
      const line = capture().source?.judgeLineList?.find((candidate) => candidate.id === id);
      return line ? detachedLine(line) : null;
    },
    async parentId(id: ChartObjectId): Promise<ChartObjectId | null> {
      return parentId(capture().source, id);
    },
    async notes(): Promise<readonly ChartNoteReadRef[]> {
      const source = capture().source;
      if (!source) {
        return Object.freeze([]);
      }
      return readPageFromSource(
        source,
        "notes",
        0,
        Number.MAX_SAFE_INTEGER,
      ) as readonly ChartNoteReadRef[];
    },
    async note(id: ChartObjectId): Promise<ChartNoteReadRef | null> {
      const source = capture().source;
      let result: ChartNoteReadRef | null = null;
      visitSourceItems(source, "notes", (noteId, create) => {
        if (noteId !== id) {
          return false;
        }
        result = create() as ChartNoteReadRef;
        return true;
      });
      return result;
    },
    async events(): Promise<readonly ChartEventReadRef[]> {
      const source = capture().source;
      if (!source) {
        return Object.freeze([]);
      }
      return readPageFromSource(
        source,
        "events",
        0,
        Number.MAX_SAFE_INTEGER,
      ) as readonly ChartEventReadRef[];
    },
    async event(id: ChartObjectId): Promise<ChartEventReadRef | null> {
      const source = capture().source;
      let result: ChartEventReadRef | null = null;
      visitSourceItems(source, "events", (eventId, create) => {
        if (eventId !== id) {
          return false;
        }
        result = create() as ChartEventReadRef;
        return true;
      });
      return result;
    },
    async blockAreas(): Promise<readonly ChartReadBlockArea[]> {
      return Object.freeze((capture().source?.blockAreaList ?? []).map(detachedBlockArea));
    },
    async blockArea(id: ChartObjectId): Promise<ChartReadBlockArea | null> {
      const area = capture().source?.blockAreaList?.find((candidate) => candidate.id === id);
      return area ? detachedBlockArea(area) : null;
    },
    async mediaElements(): Promise<readonly ChartReadMediaElement[]> {
      return Object.freeze((capture().source?.mediaElementList ?? []).map(detachedMediaElement));
    },
    async mediaElement(id: ChartObjectId): Promise<ChartReadMediaElement | null> {
      const element = capture().source?.mediaElementList?.find((candidate) => candidate.id === id);
      return element ? detachedMediaElement(element) : null;
    },
    async inspect(options: ChartInspectOptions = {}): Promise<ChartInspection | null> {
      const captured = capture();
      const snapshot = detachedChart(captured.source, captured.revision.chartFingerprint);
      if (!snapshot) {
        return null;
      }
      const resourceContext = host.assets
        ? { assets: host.assets(), chartName: host.chartName?.() ?? "" }
        : undefined;
      return inspectChartSnapshot(
        snapshot,
        captured.revision.chartFingerprint,
        options,
        resourceContext,
      );
    },
  };
}

const chartApiBinding = createLateBound<ChartApi>();

/** Binds a chart host; returns an idempotent disposer. */
export function connectChartApi(host: ChartApiHost): () => void {
  return chartApiBinding.bind(createChartApi(host));
}

/** The mounted chart facade, or null while no editor is bound. */
export function getChartApi(): ChartApi | null {
  return chartApiBinding.value();
}
