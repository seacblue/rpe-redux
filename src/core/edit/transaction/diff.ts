/**
 * Computes structured entity and field-level diffs between two chart snapshots.
 *
 * Copy-on-write transactions keep untouched lines, note arrays, and event layers
 * identical by reference; this diff skips shared references so single-object
 * edits on large charts stay proportional to the changed subtree while still
 * producing accurate counts, beat spans, and bounded field-level changes.
 */
import {
  EVENT_TRACKS,
  type Chart,
  type JudgeLine,
  type JudgeLineEvent,
  type JudgeLineNote,
  type MutableEventLayer,
} from "../../global/chart/chart.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import { BLOCK_AREA_EVENT_TRACKS } from "../../global/chart/noise/blockArea.ts";
import { readTimelineMarkers } from "../../global/chart/timelineMarkers.ts";
import { extendBeat, readBeat } from "../../global/chart/timing/beatBounds.ts";
import { isRecord } from "../../utils/guards.ts";
import type {
  TransactionCollectionCounts,
  TransactionDiffSummary,
  TransactionFieldChange,
} from "./contract.ts";

/** Maximum number of object-level field changes retained in one diff summary. */
const MAX_DIFF_CHANGES = 64;

/** Sentinel beat used by open-ended noise block areas (`disappearTime = [1000000, 0, 1]`). */
const SENTINEL_INFINITE_BEAT = 1_000_000;

/** Extend bounds when a readable beat lies below the open-ended sentinel threshold. */
function extendFiniteBeat(bounds: { start: number; end: number }, value: unknown): void {
  const beat = readBeat(value);
  if (beat === null || beat >= SENTINEL_INFINITE_BEAT) {
    return;
  }
  bounds.start = Math.min(bounds.start, beat);
  bounds.end = Math.max(bounds.end, beat);
}

/** Extend bounds from each record's `startTime`/`endTime` inside a block-area list field. */
function extendBlockAreaSpanList(bounds: { start: number; end: number }, list: unknown): void {
  if (!Array.isArray(list)) {
    return;
  }
  for (const item of list) {
    if (!isRecord(item)) {
      continue;
    }
    extendFiniteBeat(bounds, item.startTime);
    extendFiniteBeat(bounds, item.endTime);
  }
}

/** Mutable counts accumulator for one chart collection. */
interface MutableCounts {
  inserted: number;
  updated: number;
  deleted: number;
}

/** Deep structural equality for detached JSON-shaped chart values. */
function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    for (let index = 0; index < left.length; index += 1) {
      if (!deepEqual(left[index], right[index])) {
        return false;
      }
    }
    return true;
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    if (!Object.hasOwn(rightRecord, key) || !deepEqual(leftRecord[key], rightRecord[key])) {
      return false;
    }
  }
  return true;
}

/** Return sorted top-level keys whose values differ between two records. */
function changedRecordFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  skip?: ReadonlySet<string>,
): readonly string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed: string[] = [];
  for (const key of keys) {
    if (skip?.has(key)) {
      continue;
    }
    if (!deepEqual(before[key], after[key])) {
      changed.push(key);
    }
  }
  changed.sort();
  return Object.freeze(changed);
}

/** Extend a running beat interval from one timed chart record. */
function extendTimedBeat(bounds: { start: number; end: number }, value: unknown): void {
  if (!isRecord(value)) {
    return;
  }
  if ("appearTime" in value || "disappearTime" in value || "activeIntervals" in value) {
    extendFiniteBeat(bounds, value.appearTime);
    extendFiniteBeat(bounds, value.disappearTime);
    extendBlockAreaSpanList(bounds, value.activeIntervals);
    for (const track of BLOCK_AREA_EVENT_TRACKS) {
      extendBlockAreaSpanList(bounds, value[track]);
    }
    return;
  }
  extendBeat(
    bounds,
    value.startTime ?? value.start ?? value.appearTime ?? value.appear ?? value.beat,
  );
  extendBeat(
    bounds,
    value.endTime ?? value.end ?? value.disappearTime ?? value.disappear ?? value.beat,
  );
}

/** Freeze one collection counts accumulator. */
function freezeCounts(counts: MutableCounts): TransactionCollectionCounts {
  return Object.freeze({
    inserted: counts.inserted,
    updated: counts.updated,
    deleted: counts.deleted,
  });
}

/** Return true when a collection recorded at least one mutation. */
function hasCounts(counts: MutableCounts): boolean {
  return counts.inserted > 0 || counts.updated > 0 || counts.deleted > 0;
}

/** Push a bounded change record into the list. */
function pushChange(changes: TransactionFieldChange[], change: TransactionFieldChange): void {
  if (changes.length >= MAX_DIFF_CHANGES) {
    return;
  }
  changes.push(
    Object.freeze({
      ...change,
      ...(change.fields ? { fields: Object.freeze([...change.fields]) } : {}),
    }),
  );
}

/** Build an id-keyed map for an array of objects, falling back to positional keys. */
function indexRecords(
  items: readonly unknown[] | undefined,
  prefix: string,
): Map<string, { readonly item: Record<string, unknown>; readonly objectId?: ChartObjectId }> {
  const map = new Map<
    string,
    {
      readonly item: Record<string, unknown>;
      readonly objectId?: ChartObjectId;
    }
  >();
  for (const [index, entry] of (items ?? []).entries()) {
    if (!isRecord(entry)) {
      continue;
    }
    const id = typeof entry.id === "string" && entry.id ? entry.id : undefined;
    const key = id && !map.has(id) ? id : `${prefix}:${index}`;
    map.set(key, {
      item: entry,
      ...(id ? { objectId: id as ChartObjectId } : {}),
    });
  }
  return map;
}

/** Diff two record arrays by id, updating counts, beat bounds, and field changes. */
function diffRecordList(
  before: readonly unknown[] | undefined,
  after: readonly unknown[] | undefined,
  kind: TransactionFieldChange["kind"],
  counts: MutableCounts,
  changes: TransactionFieldChange[],
  beatBounds: { start: number; end: number },
  lineIndex?: number,
  skipFields?: ReadonlySet<string>,
): boolean {
  if (before === after) {
    return false;
  }
  const beforeMap = indexRecords(before, kind);
  const afterMap = indexRecords(after, kind);
  let mutated = false;
  for (const [key, afterEntry] of afterMap) {
    const beforeEntry = beforeMap.get(key);
    if (!beforeEntry) {
      counts.inserted += 1;
      mutated = true;
      extendTimedBeat(beatBounds, afterEntry.item);
      pushChange(changes, {
        ...(afterEntry.objectId ? { objectId: afterEntry.objectId } : {}),
        kind,
        action: "insert",
        ...(lineIndex === undefined ? {} : { lineIndex }),
      });
      continue;
    }
    if (beforeEntry.item === afterEntry.item) {
      continue;
    }
    const fields = changedRecordFields(beforeEntry.item, afterEntry.item, skipFields);
    if (fields.length > 0) {
      counts.updated += 1;
      mutated = true;
      extendTimedBeat(beatBounds, beforeEntry.item);
      extendTimedBeat(beatBounds, afterEntry.item);
      pushChange(changes, {
        ...(afterEntry.objectId ? { objectId: afterEntry.objectId } : {}),
        kind,
        action: "update",
        ...(lineIndex === undefined ? {} : { lineIndex }),
        fields,
      });
    }
  }
  for (const [key, beforeEntry] of beforeMap) {
    if (afterMap.has(key)) {
      continue;
    }
    counts.deleted += 1;
    mutated = true;
    extendTimedBeat(beatBounds, beforeEntry.item);
    pushChange(changes, {
      ...(beforeEntry.objectId ? { objectId: beforeEntry.objectId } : {}),
      kind,
      action: "delete",
      ...(lineIndex === undefined ? {} : { lineIndex }),
    });
  }
  return mutated;
}

/** Collect every event from one line across all layers for structural diffs. */
function allLineEvents(line: JudgeLine): readonly JudgeLineEvent[] {
  const events: JudgeLineEvent[] = [];
  for (const layer of [...(line.eventLayers ?? []), line.extended]) {
    if (!layer) {
      continue;
    }
    for (const track of EVENT_TRACKS) {
      const list = (layer as MutableEventLayer)[track];
      if (Array.isArray(list)) {
        events.push(...list);
      }
    }
  }
  return events;
}

/** Diff all normal and extended event tracks on one judge line pair. */
function diffLineEvents(
  beforeLine: JudgeLine,
  afterLine: JudgeLine,
  lineIndex: number,
  eventCounts: MutableCounts,
  changes: TransactionFieldChange[],
  beatBounds: { start: number; end: number },
): boolean {
  if (
    beforeLine.eventLayers === afterLine.eventLayers &&
    beforeLine.extended === afterLine.extended
  ) {
    return false;
  }
  let mutated = false;
  const beforeLayers = beforeLine.eventLayers ?? [];
  const afterLayers = afterLine.eventLayers ?? [];
  const layerCount = Math.max(beforeLayers.length, afterLayers.length);
  for (let layerIndex = 0; layerIndex < layerCount; layerIndex += 1) {
    const beforeLayer = beforeLayers[layerIndex] as MutableEventLayer | null | undefined;
    const afterLayer = afterLayers[layerIndex] as MutableEventLayer | null | undefined;
    if (beforeLayer === afterLayer) {
      continue;
    }
    for (const track of EVENT_TRACKS) {
      const beforeTrack = beforeLayer?.[track];
      const afterTrack = afterLayer?.[track];
      if (beforeTrack === afterTrack) {
        continue;
      }
      if (
        diffRecordList(
          beforeTrack,
          afterTrack,
          "event",
          eventCounts,
          changes,
          beatBounds,
          lineIndex,
        )
      ) {
        mutated = true;
      }
    }
  }
  if (beforeLine.extended !== afterLine.extended) {
    const beforeExtended = beforeLine.extended as MutableEventLayer | undefined;
    const afterExtended = afterLine.extended as MutableEventLayer | undefined;
    for (const track of EVENT_TRACKS) {
      const beforeTrack = beforeExtended?.[track];
      const afterTrack = afterExtended?.[track];
      if (beforeTrack === afterTrack) {
        continue;
      }
      if (
        diffRecordList(
          beforeTrack,
          afterTrack,
          "event",
          eventCounts,
          changes,
          beatBounds,
          lineIndex,
        )
      ) {
        mutated = true;
      }
    }
  }
  return mutated;
}

const LINE_CONTAINER_FIELDS = new Set(["notes", "eventLayers", "extended", "numOfNotes"]);
const META_ROOT_SKIP = new Set(["effects"]);

/** Collect all root shader/effect records across `shaderEvents`, `effects`, and `META.effects`. */
function rootShaderRecords(chart: Chart): readonly unknown[] {
  const combined: unknown[] = [];
  if (Array.isArray(chart.shaderEvents)) {
    combined.push(...chart.shaderEvents);
  }
  if (Array.isArray(chart.effects)) {
    combined.push(...chart.effects);
  }
  if (Array.isArray(chart.META?.effects)) {
    combined.push(...chart.META.effects);
  }
  return combined;
}

/**
 * Compute one structured transaction diff summary between `before` and `after`.
 *
 * The output is deeply frozen and safe to expose through transaction previews,
 * commit summaries, and MCP runtime audit events.
 */
export function computeTransactionDiff(before: Chart, after: Chart): TransactionDiffSummary {
  const lineCounts: MutableCounts = { inserted: 0, updated: 0, deleted: 0 };
  const noteCounts: MutableCounts = { inserted: 0, updated: 0, deleted: 0 };
  const eventCounts: MutableCounts = { inserted: 0, updated: 0, deleted: 0 };
  const shaderEventCounts: MutableCounts = {
    inserted: 0,
    updated: 0,
    deleted: 0,
  };
  const blockAreaCounts: MutableCounts = {
    inserted: 0,
    updated: 0,
    deleted: 0,
  };
  const mediaElementCounts: MutableCounts = {
    inserted: 0,
    updated: 0,
    deleted: 0,
  };
  const markerCounts: MutableCounts = { inserted: 0, updated: 0, deleted: 0 };
  const changes: TransactionFieldChange[] = [];
  const affectedLineIndices = new Set<number>();
  const beatBounds = {
    start: Number.POSITIVE_INFINITY,
    end: Number.NEGATIVE_INFINITY,
  };

  const metadataFields = changedRecordFields(
    (before.META ?? {}) as Record<string, unknown>,
    (after.META ?? {}) as Record<string, unknown>,
    META_ROOT_SKIP,
  );
  if (metadataFields.length > 0) {
    pushChange(changes, {
      kind: "metadata",
      action: "update",
      fields: metadataFields,
    });
  }

  const timingChanged =
    before.BPMList !== after.BPMList && !deepEqual(before.BPMList, after.BPMList);
  if (timingChanged) {
    for (const entry of [...(before.BPMList ?? []), ...(after.BPMList ?? [])]) {
      extendBeat(beatBounds, entry?.startTime);
    }
    pushChange(changes, {
      kind: "timing",
      action: "update",
      fields: ["BPMList"],
    });
  }

  const lineGroupsChanged =
    before.judgeLineGroup !== after.judgeLineGroup &&
    !deepEqual(before.judgeLineGroup, after.judgeLineGroup);
  if (lineGroupsChanged) {
    pushChange(changes, {
      kind: "lineGroup",
      action: "update",
      fields: ["judgeLineGroup"],
    });
  }

  const beforeLines = before.judgeLineList ?? [];
  const afterLines = after.judgeLineList ?? [];
  const sameLineCount = beforeLines.length === afterLines.length;
  let alignedSlots = sameLineCount;
  if (alignedSlots) {
    for (let index = 0; index < afterLines.length; index += 1) {
      if (
        beforeLines[index] !== afterLines[index] &&
        beforeLines[index]?.id !== afterLines[index]?.id
      ) {
        alignedSlots = false;
        break;
      }
    }
  }

  if (alignedSlots) {
    for (let lineIndex = 0; lineIndex < afterLines.length; lineIndex += 1) {
      const beforeLine = beforeLines[lineIndex];
      const afterLine = afterLines[lineIndex];
      if (!beforeLine || !afterLine || beforeLine === afterLine) {
        continue;
      }
      let lineTouched = false;
      const fields = changedRecordFields(
        beforeLine as Record<string, unknown>,
        afterLine as Record<string, unknown>,
        LINE_CONTAINER_FIELDS,
      );
      if (fields.length > 0) {
        lineCounts.updated += 1;
        lineTouched = true;
        pushChange(changes, {
          ...(afterLine.id ? { objectId: afterLine.id } : {}),
          kind: "line",
          action: "update",
          lineIndex,
          fields,
        });
      }
      if (
        diffRecordList(
          beforeLine.notes,
          afterLine.notes,
          "note",
          noteCounts,
          changes,
          beatBounds,
          lineIndex,
        )
      ) {
        lineTouched = true;
      }
      if (diffLineEvents(beforeLine, afterLine, lineIndex, eventCounts, changes, beatBounds)) {
        lineTouched = true;
      }
      if (lineTouched) {
        affectedLineIndices.add(lineIndex);
      }
    }
  } else {
    const beforeById = new Map<string, { readonly line: JudgeLine; readonly index: number }>();
    for (const [index, line] of beforeLines.entries()) {
      const key = line.id ?? `line:${index}`;
      beforeById.set(key, { line, index });
    }
    const seen = new Set<string>();
    for (const [lineIndex, afterLine] of afterLines.entries()) {
      const key = afterLine.id ?? `line:${lineIndex}`;
      seen.add(key);
      const previous = beforeById.get(key);
      if (!previous) {
        lineCounts.inserted += 1;
        affectedLineIndices.add(lineIndex);
        pushChange(changes, {
          ...(afterLine.id ? { objectId: afterLine.id } : {}),
          kind: "line",
          action: "insert",
          lineIndex,
        });
        for (const note of (afterLine.notes ?? []) as JudgeLineNote[]) {
          noteCounts.inserted += 1;
          extendTimedBeat(beatBounds, note);
        }
        for (const event of allLineEvents(afterLine)) {
          eventCounts.inserted += 1;
          extendTimedBeat(beatBounds, event);
        }
        continue;
      }
      if (previous.line === afterLine) {
        continue;
      }
      let lineTouched = false;
      const fields = changedRecordFields(
        previous.line as Record<string, unknown>,
        afterLine as Record<string, unknown>,
        LINE_CONTAINER_FIELDS,
      );
      if (fields.length > 0) {
        lineCounts.updated += 1;
        lineTouched = true;
        pushChange(changes, {
          ...(afterLine.id ? { objectId: afterLine.id } : {}),
          kind: "line",
          action: "update",
          lineIndex,
          fields,
        });
      }
      if (
        diffRecordList(
          previous.line.notes,
          afterLine.notes,
          "note",
          noteCounts,
          changes,
          beatBounds,
          lineIndex,
        )
      ) {
        lineTouched = true;
      }
      if (diffLineEvents(previous.line, afterLine, lineIndex, eventCounts, changes, beatBounds)) {
        lineTouched = true;
      }
      if (lineTouched) {
        affectedLineIndices.add(lineIndex);
      }
    }
    for (const [key, previous] of beforeById) {
      if (seen.has(key)) {
        continue;
      }
      lineCounts.deleted += 1;
      affectedLineIndices.add(previous.index);
      pushChange(changes, {
        ...(previous.line.id ? { objectId: previous.line.id } : {}),
        kind: "line",
        action: "delete",
        lineIndex: previous.index,
      });
      for (const note of previous.line.notes ?? []) {
        noteCounts.deleted += 1;
        extendTimedBeat(beatBounds, note);
      }
      for (const event of allLineEvents(previous.line)) {
        eventCounts.deleted += 1;
        extendTimedBeat(beatBounds, event);
      }
    }
  }

  if (
    before.shaderEvents !== after.shaderEvents ||
    before.effects !== after.effects ||
    before.META?.effects !== after.META?.effects
  ) {
    diffRecordList(
      rootShaderRecords(before),
      rootShaderRecords(after),
      "shaderEvent",
      shaderEventCounts,
      changes,
      beatBounds,
    );
  }

  if (before.blockAreaList !== after.blockAreaList) {
    diffRecordList(
      before.blockAreaList,
      after.blockAreaList,
      "blockArea",
      blockAreaCounts,
      changes,
      beatBounds,
    );
  }

  if (before.mediaElementList !== after.mediaElementList) {
    diffRecordList(
      before.mediaElementList,
      after.mediaElementList,
      "mediaElement",
      mediaElementCounts,
      changes,
      beatBounds,
    );
  }

  if ((before as { markers?: unknown }).markers !== (after as { markers?: unknown }).markers) {
    diffRecordList(
      readTimelineMarkers(before),
      readTimelineMarkers(after),
      "marker",
      markerCounts,
      changes,
      beatBounds,
    );
  }

  const beatRange =
    Number.isFinite(beatBounds.start) && Number.isFinite(beatBounds.end)
      ? Object.freeze({ start: beatBounds.start, end: beatBounds.end })
      : null;

  return Object.freeze({
    lines: freezeCounts(lineCounts),
    notes: freezeCounts(noteCounts),
    events: freezeCounts(eventCounts),
    ...(hasCounts(shaderEventCounts) ? { shaderEvents: freezeCounts(shaderEventCounts) } : {}),
    ...(hasCounts(blockAreaCounts) ? { blockAreas: freezeCounts(blockAreaCounts) } : {}),
    ...(hasCounts(mediaElementCounts) ? { mediaElements: freezeCounts(mediaElementCounts) } : {}),
    ...(hasCounts(markerCounts) ? { markers: freezeCounts(markerCounts) } : {}),
    metadataFields,
    timingChanged,
    lineGroupsChanged,
    affectedLineIndices: Object.freeze(
      [...affectedLineIndices].sort((left, right) => left - right),
    ),
    beatRange,
    changes: Object.freeze(changes),
  });
}
