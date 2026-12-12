/* eslint-disable max-lines -- the kernel owns cloning, batch operations, validation, and commit. */
/**
 * Pure transaction apply kernel: lazily clones the lines a request touches,
 * applies inserts/updates/deletes, collects issues, and commits the resulting
 * chart as one history entry. The public API and preview planner both call this
 * module; it never imports either caller. An internal origin tag travels from a
 * detached request to the history entry its commit records.
 */
import {
  createLine,
  countScoringNotes,
  EXTENDED_TYPES,
  markChartObjectIdNormalized,
  markChartObjectCollectionNormalized,
  noteScoringWeight,
  type Chart,
  type JudgeLine,
  type JudgeLineEvent,
  type JudgeLineNote,
  type LineEventValue,
} from "../../global/chart/chart.ts";
import { validEventValue } from "../../global/chart/chartValidation.ts";
import {
  createChartObjectId,
  isChartObjectId,
  type ChartObjectId,
} from "../../global/chart/identity.ts";
import { noteIsFake } from "../../global/chart/optionalFeatures.ts";
import { chartFingerprint } from "../document/chartRevision.ts";
import {
  markValueContentFingerprintDirty,
  removeValueContentFingerprint,
} from "../../global/chart/chartContentHash.ts";
import { isRecord } from "../../utils/guards.ts";
import { containsCycle } from "../../global/chart/cycles.ts";
import type { EditorSession } from "../session/session.ts";
import type {
  ChartTransactionRequest,
  ChartTransactionResult,
  TransactionCommitOptions,
  TransactionConflict,
  TransactionDiffSummary,
  TransactionEventInsert,
  TransactionEventMove,
  TransactionHistorySummary,
  TransactionJudgeLineUpdate,
  TransactionLineInsert,
  TransactionLineGroupOperations,
  TransactionLineTarget,
  TransactionNoteInsert,
  TransactionNoteMove,
  TransactionObjectUpdate,
  TransactionIssue,
} from "./contract.ts";
import type { HistoryEntryMetadata, HistoryEntryOrigin } from "../session/history.ts";
import { macroPayloadFromTransaction, type MacroActionPayload } from "../session/macroPayload.ts";
import type { NoteChangeKind } from "../../global/chart/runtime/noteChangeHints.ts";
import { t } from "../../../i18n/index.ts";
import { compareBeats, isBeat } from "../../global/chart/timing/beat.ts";
import {
  adoptChartLocations,
  appendObjectIdView,
  collectChartObjectIds,
  detachChartLocations,
  ensureChartLocations,
  eventTrackSpliced,
  findEvent,
  inheritChartLocations,
  inheritObjectIdView,
  locateLine,
  locateNote,
  noteLineSpliced,
  rebuildChartLocations,
  registerEventInIndex,
  registerLineInIndex,
  registerNoteInIndex,
  type LocatedLine,
} from "./locations.ts";
import {
  ensureEventList,
  issue,
  mutableEventListFor,
  mutableEventTrack,
  mutableLine,
  mutableNote,
  mutableNotes,
  resolveEventLayerIndex,
  type MutableTransactionState,
} from "./mutable.ts";
import { applyJudgeLinePatch, validateTouchedLineRelations } from "./linePatches.ts";
import { applyTiming } from "./timing.ts";
import { remapShaderLines } from "../../global/chart/shader/shaderEvents.ts";
import {
  applyBlockAreas,
  applyCurveNotes,
  applyEffects,
  applyMarkers,
  applyShaderEvents,
  commitWorkspaceShaderOperations,
  hasWorkspaceShaderOperations,
  stageWorkspaceShaders,
  validateWorkspaceShaderCommit,
  type WorkspaceShaderCommitResult,
} from "./advancedOps.ts";

const NOTE_PATCH_BLOCKLIST = new Set(["id"]);
const EVENT_PATCH_BLOCKLIST = new Set(["id", "line", "lineIndex", "eventType", "layer"]);
const UNSAFE_PATCH_FIELDS = new Set(["__proto__", "prototype", "constructor"]);
const LINE_GROUP_NAME_FORBIDDEN = /[，,()（）]/gu;

/** Rebase tracked note indexes after splicing entries out of one line's notes array. */
function adjustNoteTrackingAfterSplice(
  state: MutableTransactionState,
  lineIndex: number,
  removedIndices: readonly number[],
): void {
  const sortedRemoved = [...new Set(removedIndices)].sort((left, right) => left - right);
  if (!sortedRemoved.length) {
    return;
  }
  const removedSet = new Set(sortedRemoved);
  const shiftFor = (index: number): number => {
    let shift = 0;
    for (const removed of sortedRemoved) {
      if (removed < index) {
        shift += 1;
      } else {
        break;
      }
    }
    return shift;
  };
  if (state.changedNotes) {
    for (const entry of [...state.changedNotes]) {
      if (entry.lineIndex !== lineIndex) {
        continue;
      }
      if (removedSet.has(entry.noteIndex)) {
        state.changedNotes.delete(entry);
        continue;
      }
      entry.noteIndex -= shiftFor(entry.noteIndex);
    }
  }
  const hints = (state.noteChangeHints ??= new Map());
  const previous = hints.get(lineIndex);
  const nextIndexes = new Set<number>();
  if (previous) {
    for (const noteIndex of previous.noteIndexes) {
      if (!removedSet.has(noteIndex)) {
        nextIndexes.add(noteIndex - shiftFor(noteIndex));
      }
    }
  }
  hints.set(lineIndex, {
    noteIndexes: nextIndexes,
    kind: "structure",
    overlapChanged: true,
  });
}

/** Rebase tracked event indexes after splicing entries out of one track array. */
function adjustEventTrackingAfterSplice(
  state: MutableTransactionState,
  lineIndex: number,
  layerIndex: number,
  track: string,
  removedIndices: readonly number[],
): void {
  if (!state.changedEvents || !removedIndices.length) {
    return;
  }
  const sortedRemoved = [...new Set(removedIndices)].sort((left, right) => left - right);
  const removedSet = new Set(sortedRemoved);
  const shiftFor = (index: number): number => {
    let shift = 0;
    for (const removed of sortedRemoved) {
      if (removed < index) {
        shift += 1;
      } else {
        break;
      }
    }
    return shift;
  };
  for (const entry of [...state.changedEvents]) {
    if (entry.lineIndex !== lineIndex || entry.layerIndex !== layerIndex || entry.track !== track) {
      continue;
    }
    if (removedSet.has(entry.eventIndex)) {
      state.changedEvents.delete(entry);
      continue;
    }
    entry.eventIndex -= shiftFor(entry.eventIndex);
  }
}

/** Record one note delta, keeping the strongest invalidation kind for a line. */
function markNoteChange(
  state: MutableTransactionState,
  lineIndex: number,
  noteIndex: number,
  kind: NoteChangeKind,
  overlapChanged: boolean,
): void {
  const hints = (state.noteChangeHints ??= new Map());
  const previous = hints.get(lineIndex);
  const rank = (value: NoteChangeKind): number =>
    value === "structure" ? 2 : value === "timing" ? 1 : 0;
  const nextKind = previous && rank(previous.kind) >= rank(kind) ? previous.kind : kind;
  const indexes = previous?.noteIndexes ?? new Set<number>();
  indexes.add(noteIndex);
  hints.set(lineIndex, {
    noteIndexes: indexes,
    kind: nextKind,
    overlapChanged: Boolean(previous?.overlapChanged || overlapChanged),
  });
}

/** Report optional apply-kernel timings without coupling the core to the browser probe. */
function reportApplyTiming(stage: string, durationMs: number): void {
  const probe = (
    globalThis as typeof globalThis & {
      __reduxTransactionTimingProbe?: (value: { stage: string; durationMs: number }) => void;
    }
  ).__reduxTransactionTimingProbe;
  probe?.({ stage, durationMs });
}

/**
 * Applies one line's scoring-count delta.
 *
 * A line's current `numOfNotes` is the authoritative start the kernel edits, so
 * inserts, deletes, and note-type patches adjust it instead of recounting an
 * entire line. A chart line without a numeric count falls back to one exact
 * recount of its final notes.
 */
function adjustNoteCount(line: JudgeLine, delta: number): void {
  const target: unknown = line;
  if (!delta || !line || target === Object.prototype || target === Array.prototype) {
    return;
  }
  line.numOfNotes =
    typeof line.numOfNotes === "number"
      ? Math.max(0, line.numOfNotes + delta)
      : countScoringNotes(line.notes);
}

/** Private audit origins and Extension owners: request tag, then the plan chart its preview commits. */
const requestOrigins = new WeakMap<object, HistoryEntryOrigin>();
const requestOwners = new WeakMap<object, string>();
const chartOrigins = new WeakMap<Chart, HistoryEntryOrigin>();
const chartMacroPayloads = new WeakMap<Chart, MacroActionPayload>();

/** Tag a detached request with the origin its eventual commit must record. */
export function withTransactionOrigin<T>(request: T, origin: HistoryEntryOrigin): T {
  if (!isRecord(request)) {
    return request;
  }
  const tagged = { ...request };
  requestOrigins.set(tagged, Object.freeze({ ...origin }));
  const owner = requestOwners.get(request);
  if (owner !== undefined) {
    requestOwners.set(tagged, owner);
  }
  return tagged as T;
}

/** Tag a detached request with the owning Extension id for workspace-shader and preview isolation. */
export function withTransactionOwner<T>(request: T, owner: string | undefined): T {
  if (!isRecord(request) || owner === undefined) {
    return request;
  }
  const tagged = { ...request };
  requestOwners.set(tagged, owner);
  const origin = requestOrigins.get(request);
  if (origin) {
    requestOrigins.set(tagged, origin);
  }
  return tagged as T;
}

/** Read the internal audit origin attached to a detached request, if any. */
export function getTransactionOrigin(request: unknown): HistoryEntryOrigin | undefined {
  return isRecord(request) ? requestOrigins.get(request) : undefined;
}

/** Read the internal Extension owner attached to a detached request, if any. */
export function getTransactionOwner(request: unknown): string | undefined {
  return isRecord(request) ? requestOwners.get(request) : undefined;
}

export type { MutableTransactionState } from "./mutable.ts";
export { issue } from "./mutable.ts";

/**
 * Clones only the containers a transaction may mutate.
 *
 * Judge lines stay shared and are cloned on first mutation, and the source
 * chart's location index moves to the copy so a one-object edit reuses it.
 * Untouched line objects stay shared, so their cached content digests are
 * reused without copying a per-chart digest map.
 */
export function transactionChart(source: Chart): Chart {
  const target = {
    ...source,
    // A transaction replaces metadata keys and the whole tempo map instead of
    // mutating them in place, so a shallow header copy isolates the source and
    // keeps the nested effect list identical for incremental id normalization.
    META: { ...source.META },
    BPMList: source.BPMList,
    judgeLineGroup: Array.isArray(source.judgeLineGroup)
      ? [...source.judgeLineGroup]
      : source.judgeLineGroup,
    judgeLineList: source.judgeLineList ? [...source.judgeLineList] : source.judgeLineList,
    // Transaction operations do not mutate these root event arrays. Reusing
    // them lets incremental id normalization distinguish a line edit from a
    // root-chart replacement without scanning every object again.
    ...(Array.isArray(source.effects) ? { effects: source.effects } : {}),
    ...(Array.isArray(source.shaderEvents) ? { shaderEvents: source.shaderEvents } : {}),
  };
  inheritChartLocations(source, target);
  return target;
}

/** Copy and freeze an issue list for a public transaction result. */
export function freezeIssues(issues: readonly TransactionIssue[]): readonly TransactionIssue[] {
  return Object.freeze([...issues]);
}

/** Copy and freeze an affected-object id list. */
export function freezeIds(ids: readonly ChartObjectId[]): readonly ChartObjectId[] {
  return Object.freeze([...ids]);
}

/** Chart identity shared with history and the document coordinator. */
export function fingerprint(chart: Chart): string {
  return chartFingerprint(chart);
}

/** Build the stable public result envelope for every transaction outcome. */
export function result(
  status: ChartTransactionResult["status"],
  beforeFingerprint: string | null,
  afterFingerprint: string | null,
  affectedObjectIds: readonly ChartObjectId[],
  issues: readonly TransactionIssue[],
  history: TransactionHistorySummary | null,
  conflict: TransactionConflict | null = null,
  diff?: TransactionDiffSummary,
): ChartTransactionResult {
  return Object.freeze({
    status,
    beforeFingerprint,
    afterFingerprint,
    affectedObjectIds: freezeIds(affectedObjectIds),
    issues: freezeIssues(issues),
    history: history ? Object.freeze(history) : null,
    conflict: conflict ? Object.freeze(conflict) : null,
    ...(diff ? { diff } : {}),
  });
}

/** Records an id once in the affected list. */
function addAffected(state: MutableTransactionState, id: unknown): void {
  if (!isChartObjectId(id)) {
    return;
  }
  const seen = (state.affectedSet ??= new Set(state.affected));
  if (!seen.has(id)) {
    seen.add(id);
    state.affected.push(id);
  }
}

/** Populates the used-id set on the first insert instead of every update-only edit. */
function ensureUsedIds(state: MutableTransactionState): void {
  if (state.usedIdsReady !== false) {
    return;
  }
  for (const id of collectChartObjectIds(state.chart)) {
    state.usedIds.add(id);
  }
  state.usedIdsReady = true;
}

/** Accepts a supplied unused id, or generates a unique one. */
function nextId(
  state: MutableTransactionState,
  value: unknown,
  path: string,
): ChartObjectId | null {
  if (value !== undefined) {
    // Caller-supplied ids must still be checked against the complete chart.
    ensureUsedIds(state);
    if (!isChartObjectId(value)) {
      state.issues.push(issue("object.id.invalid", path));
      return null;
    }
    if (state.usedIds.has(value)) {
      state.issues.push(issue("object.id.duplicate", path, value));
      return null;
    }
    state.usedIds.add(value);
    return value;
  }
  // Generated ids already come from the shared UUID-shaped identity factory.
  // Avoid the million-object scan that was previously used to prove a random
  // id unique; generated editor ids use the same collision model everywhere
  // else in the editor, while explicit ids keep the strict validation path.
  let id = createChartObjectId();
  while (state.usedIds.has(id)) {
    id = createChartObjectId();
  }
  state.usedIds.add(id);
  return id;
}

/** Detaches a patch value from the request object. */
function clonePatchValue(value: unknown): unknown {
  // Primitive patch fields cannot alias the request graph or contain cycles.
  // CRUD updates overwhelmingly use numeric note/event fields, so avoid
  // structuredClone's graph setup for those values and reserve the deep copy
  // for arrays and records that can retain mutable request-owned data.
  if (value === null || (typeof value !== "object" && typeof value !== "function")) {
    return value;
  }
  return structuredClone(value);
}

/** Copies allowed patch fields onto a target, recording blocked or unsafe keys. */
function applyPatch(
  target: Record<string, unknown>,
  patch: unknown,
  blocked: ReadonlySet<string>,
  path: string,
  issues: TransactionIssue[],
): void {
  if (!isRecord(patch)) {
    issues.push(issue("patch.object.required", path));
    return;
  }
  for (const [key, value] of Object.entries(patch)) {
    if (UNSAFE_PATCH_FIELDS.has(key)) {
      issues.push(issue("patch.field.unsafe", `${path}.${key}`));
      continue;
    }
    if (blocked.has(key)) {
      issues.push(issue("patch.field.immutable", `${path}.${key}`));
      continue;
    }
    try {
      const cloned = clonePatchValue(value);
      if (cloned !== null && typeof cloned === "object" && containsCycle(cloned)) {
        issues.push(issue("patch.value.cyclic", `${path}.${key}`));
        continue;
      }
      target[key] = cloned;
    } catch (error) {
      issues.push(
        issue(
          "patch.value.uncloneable",
          `${path}.${key}`,
          undefined,
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
  }
}

/** Resolves a line target by id, index, or both; conflicting targets fail. */
function findLine(
  chart: Chart,
  target: TransactionLineTarget,
  path: string,
  state: MutableTransactionState,
): LocatedLine | null {
  const hasId = target.lineId !== undefined;
  const hasIndex = target.lineIndex !== undefined;
  if (!hasId && !hasIndex) {
    state.issues.push(issue("line.target.required", path));
    return null;
  }
  let byId: LocatedLine | null = null;
  if (hasId) {
    if (!isChartObjectId(target.lineId)) {
      state.issues.push(issue("line.id.invalid", `${path}.lineId`));
    } else {
      const located = locateLine(chart, target.lineId);
      if (!located) {
        state.issues.push(issue("line.id.notFound", `${path}.lineId`, target.lineId));
      } else {
        byId = located;
      }
    }
  }
  let byIndex: LocatedLine | null = null;
  if (hasIndex) {
    const rawIndex = target.lineIndex;
    if (typeof rawIndex !== "number" || !Number.isInteger(rawIndex) || rawIndex < 0) {
      state.issues.push(issue("line.index.invalid", `${path}.lineIndex`));
    } else {
      const lines = chart.judgeLineList;
      const safeIndex = Math.trunc(rawIndex);
      const line =
        Array.isArray(lines) && safeIndex >= 0 && safeIndex < lines.length
          ? lines.at(safeIndex)
          : undefined;
      if (!line) {
        state.issues.push(issue("line.index.notFound", `${path}.lineIndex`));
      } else {
        byIndex = { line, index: safeIndex };
      }
    }
  }
  if (byId && byIndex && byId.index !== byIndex.index) {
    state.issues.push(issue("line.target.mismatch", path));
    return null;
  }
  return byId ?? byIndex;
}

/** Rejects an update/delete id that is not a chart object id. */
function validateObjectId(
  value: unknown,
  path: string,
  state: MutableTransactionState,
): ChartObjectId | null {
  if (!isChartObjectId(value)) {
    state.issues.push(issue("object.id.invalid", path));
    return null;
  }
  return value;
}

/** Rejects a changed note or event whose stored time begins before beat zero. */
function appendNegativeBeatIssue(
  state: MutableTransactionState,
  item: { readonly startTime?: unknown; readonly endTime?: unknown; readonly id?: unknown },
  path: string,
): void {
  const endpoint =
    isBeat(item.startTime) && compareBeats(item.startTime, [0, 0, 1]) < 0
      ? "startTime"
      : isBeat(item.endTime) && compareBeats(item.endTime, [0, 0, 1]) < 0
        ? "endTime"
        : null;
  if (!endpoint) {
    return;
  }
  state.issues.push(
    issue("beat.negative", `${path}.${endpoint}`, isChartObjectId(item.id) ? item.id : undefined),
  );
}

/** Validate all note and event objects changed by this transaction. */
function validateChangedBeatBounds(state: MutableTransactionState): void {
  for (const changed of state.changedNotes ?? []) {
    appendNegativeBeatIssue(
      state,
      changed.note,
      `judgeLineList[${changed.lineIndex}].notes[${changed.noteIndex}]`,
    );
  }
  for (const changed of state.changedEvents ?? []) {
    appendNegativeBeatIssue(
      state,
      changed.event,
      `judgeLineList[${changed.lineIndex}].${changed.track}[${changed.eventIndex}]`,
    );
  }
}

/** Reserves the id for a newly inserted object. */
function validateInsertId(
  state: MutableTransactionState,
  object: Record<string, unknown>,
  path: string,
): ChartObjectId | null {
  return nextId(state, object.id, `${path}.id`);
}

/** Inserts one note and refreshes its line's scoring count. */
function insertNote(
  state: MutableTransactionState,
  entry: TransactionNoteInsert,
  index: number,
): void {
  if (!isRecord(entry)) {
    state.issues.push(issue("note.insert.object.required", `notes.insert[${index}]`));
    return;
  }
  const located = findLine(state.chart, entry, `notes.insert[${index}]`, state);
  if (!located || !isRecord(entry.note)) {
    if (!isRecord(entry.note)) {
      state.issues.push(issue("note.insert.note.required", `notes.insert[${index}].note`));
    }
    return;
  }
  const line = mutableLine(state, located);
  const notes = mutableNotes(state, line, located.index);
  const note = structuredClone(entry.note);
  const id = validateInsertId(state, note, `notes.insert[${index}].note`);
  if (!id) {
    return;
  }
  note.id = id;
  if (entry.note.id === undefined) {
    markChartObjectIdNormalized(note);
  }
  notes.push(note);
  markValueContentFingerprintDirty(notes, notes.length - 1);
  appendObjectIdView(notes, id);
  (state.changedNotes ??= new Set()).add({
    note,
    lineIndex: located.index,
    noteIndex: notes.length - 1,
  });
  markNoteChange(state, located.index, notes.length - 1, "structure", true);
  registerNoteInIndex(state.chart, located.index, id, notes.length - 1);
  adjustNoteCount(line, noteScoringWeight(note));
  addAffected(state, id);
  addAffected(state, line.id);
}

/** Inserts one event on its resolved track and layer. */
function insertEvent(
  state: MutableTransactionState,
  entry: TransactionEventInsert,
  index: number,
): void {
  if (!isRecord(entry)) {
    state.issues.push(issue("event.insert.object.required", `events.insert[${index}]`));
    return;
  }
  const located = findLine(state.chart, entry, `events.insert[${index}]`, state);
  if (!located || !isRecord(entry.event)) {
    if (!isRecord(entry.event)) {
      state.issues.push(issue("event.insert.event.required", `events.insert[${index}].event`));
    }
    return;
  }
  const line = mutableLine(state, located);
  if (typeof entry.eventType !== "string") {
    state.issues.push(issue("event.type.required", `events.insert[${index}].eventType`));
    return;
  }
  const events = ensureEventList(
    line,
    located.index,
    entry.eventType,
    entry.layer,
    `events.insert[${index}]`,
    state,
  );
  if (!events) {
    return;
  }
  const event = structuredClone(entry.event);
  const id = validateInsertId(state, event, `events.insert[${index}].event`);
  if (!id) {
    return;
  }
  event.id = id;
  const nextEvent = { start: 0, end: 0, ...event };
  if (entry.event.id === undefined) {
    markChartObjectIdNormalized(nextEvent);
  }
  events.push(nextEvent);
  appendObjectIdView(events, id);
  const layerIndex =
    entry.layer === "extended" ||
    (entry.layer === undefined && (EXTENDED_TYPES as readonly string[]).includes(entry.eventType))
      ? -1
      : typeof entry.layer === "number"
        ? entry.layer
        : 0;
  registerEventInIndex(
    state.chart,
    located.index,
    layerIndex,
    entry.eventType,
    id,
    events.length - 1,
  );
  (state.changedEvents ??= new Set()).add({
    event: nextEvent,
    lineIndex: located.index,
    layerIndex,
    track: entry.eventType,
    eventIndex: events.length - 1,
  });
  addAffected(state, id);
  addAffected(state, line.id);
}

/** Applies note updates, UUID-preserving moves, and deletes, rejecting duplicate operations per id. */
function updateNotes(
  state: MutableTransactionState,
  updates: readonly TransactionObjectUpdate[],
  moves: readonly TransactionNoteMove[],
  deletes: readonly unknown[],
): void {
  const touched = new Set<ChartObjectId>();
  // Two or more id lookups amortize one index build; a single lookup stays a
  // direct scan so small edits do not pay for a whole-chart index.
  if (updates.length + moves.length + deletes.length > 1) {
    ensureChartLocations(state.chart);
  }
  for (const [index, update] of updates.entries()) {
    if (!isRecord(update)) {
      state.issues.push(issue("note.update.object.required", `notes.update[${index}]`));
      continue;
    }
    const id = validateObjectId(update.id, `notes.update[${index}].id`, state);
    if (!id) {
      continue;
    }
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", `notes.update[${index}].id`, id));
      continue;
    }
    touched.add(id);
    const locateStarted = performance.now();
    const located = locateNote(state.chart, id);
    reportApplyTiming("apply.notes.locate", performance.now() - locateStarted);
    if (!located) {
      state.issues.push(issue("note.id.notFound", `notes.update[${index}].id`, id));
      continue;
    }
    const previousWeight = noteScoringWeight(located.note);
    const previousNotes = located.notes;
    const cloneStarted = performance.now();
    const line = mutableLine(state, { line: located.line, index: located.lineIndex });
    const notes = mutableNotes(state, line, located.lineIndex);
    inheritObjectIdView(previousNotes, notes);
    reportApplyTiming("apply.notes.clone", performance.now() - cloneStarted);
    const patchStarted = performance.now();
    applyPatch(
      mutableNote(notes, located.noteIndex),
      update.patch,
      NOTE_PATCH_BLOCKLIST,
      `notes.update[${index}].patch`,
      state.issues,
    );
    reportApplyTiming("apply.notes.patch", performance.now() - patchStarted);
    const changedNote = notes[located.noteIndex];
    if (changedNote) {
      (state.changedNotes ??= new Set()).add({
        note: changedNote,
        lineIndex: located.lineIndex,
        noteIndex: located.noteIndex,
      });
      const timingChanged =
        located.note.startTime !== changedNote.startTime ||
        located.note.endTime !== changedNote.endTime ||
        (located.note.yOffset ?? 0) !== (changedNote.yOffset ?? 0) ||
        (located.note.speed ?? 1) !== (changedNote.speed ?? 1) ||
        (located.note.visibleTime ?? 999999) !== (changedNote.visibleTime ?? 999999) ||
        located.note.type !== changedNote.type ||
        noteIsFake(located.note) !== noteIsFake(changedNote);
      markNoteChange(
        state,
        located.lineIndex,
        located.noteIndex,
        timingChanged ? "timing" : "visual",
        located.note.type !== changedNote.type ||
          (located.note.positionX ?? 0) !== (changedNote.positionX ?? 0),
      );
    }
    adjustNoteCount(line, noteScoringWeight(changedNote) - previousWeight);
    addAffected(state, id);
    addAffected(state, line.id);
  }

  // Resolve every move before mutating any line's notes array so multi-note
  // transfers and cross-line swaps preserve original UUIDs and accurate counts.
  const movedOutByLine = new Map<
    number,
    {
      readonly indices: number[];
      readonly ids: ChartObjectId[];
      readonly notes: JudgeLineNote[];
    }
  >();
  const movedInByLine = new Map<
    number,
    { readonly id: ChartObjectId; readonly note: JudgeLineNote }[]
  >();
  for (const [index, move] of moves.entries()) {
    if (!isRecord(move)) {
      state.issues.push(issue("note.move.object.required", `notes.move[${index}]`));
      continue;
    }
    const id = validateObjectId(move.id, `notes.move[${index}].id`, state);
    if (!id) {
      continue;
    }
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", `notes.move[${index}].id`, id));
      continue;
    }
    touched.add(id);
    const located = locateNote(state.chart, id);
    if (!located) {
      state.issues.push(issue("note.id.notFound", `notes.move[${index}].id`, id));
      continue;
    }
    const targetLine = findLine(state.chart, move, `notes.move[${index}]`, state);
    if (!targetLine) {
      continue;
    }
    if (located.lineIndex === targetLine.index) {
      if (move.patch === undefined) {
        continue;
      }
      const previousWeight = noteScoringWeight(located.note);
      const previousNotes = located.notes;
      const line = mutableLine(state, { line: located.line, index: located.lineIndex });
      const notes = mutableNotes(state, line, located.lineIndex);
      inheritObjectIdView(previousNotes, notes);
      applyPatch(
        mutableNote(notes, located.noteIndex),
        move.patch,
        NOTE_PATCH_BLOCKLIST,
        `notes.move[${index}].patch`,
        state.issues,
      );
      const changedNote = notes[located.noteIndex];
      if (changedNote) {
        (state.changedNotes ??= new Set()).add({
          note: changedNote,
          lineIndex: located.lineIndex,
          noteIndex: located.noteIndex,
        });
        markNoteChange(state, located.lineIndex, located.noteIndex, "timing", true);
        adjustNoteCount(line, noteScoringWeight(changedNote) - previousWeight);
      }
      addAffected(state, id);
      addAffected(state, line.id);
      continue;
    }
    const movedNote: JudgeLineNote = { ...located.note, id };
    if (move.patch !== undefined) {
      applyPatch(
        movedNote,
        move.patch,
        NOTE_PATCH_BLOCKLIST,
        `notes.move[${index}].patch`,
        state.issues,
      );
    }
    const removed = movedOutByLine.get(located.lineIndex);
    if (removed) {
      removed.indices.push(located.noteIndex);
      removed.ids.push(id);
    } else {
      movedOutByLine.set(located.lineIndex, {
        indices: [located.noteIndex],
        ids: [id],
        notes: located.notes,
      });
    }
    const incoming = movedInByLine.get(targetLine.index);
    if (incoming) {
      incoming.push({ id, note: movedNote });
    } else {
      movedInByLine.set(targetLine.index, [{ id, note: movedNote }]);
    }
    addAffected(state, id);
    addAffected(state, located.line.id);
    addAffected(state, targetLine.line.id);
  }
  for (const [sourceLineIndex, removed] of movedOutByLine) {
    const lines = state.chart.judgeLineList;
    if (
      !Array.isArray(lines) ||
      typeof sourceLineIndex !== "number" ||
      !Number.isInteger(sourceLineIndex) ||
      sourceLineIndex < 0 ||
      sourceLineIndex >= lines.length
    ) {
      continue;
    }
    const safeSourceIndex = Math.trunc(sourceLineIndex);
    const sourceLineRef = lines.at(safeSourceIndex);
    if (!sourceLineRef) {
      continue;
    }
    const sourceLine = mutableLine(state, { line: sourceLineRef, index: safeSourceIndex });
    const sourceNotes = mutableNotes(state, sourceLine, safeSourceIndex);
    inheritObjectIdView(removed.notes, sourceNotes);
    removeValueContentFingerprint(sourceNotes, sourceNotes, removed.indices);
    let removedWeight = 0;
    for (const noteIndex of removed.indices) {
      removedWeight += noteScoringWeight(sourceNotes[noteIndex]);
    }
    for (const noteIndex of [...removed.indices].sort((left, right) => right - left)) {
      sourceNotes.splice(noteIndex, 1);
    }
    sourceLine.notes = sourceNotes;
    markChartObjectCollectionNormalized(sourceNotes);
    noteLineSpliced(state.chart, safeSourceIndex, removed.indices, removed.ids);
    adjustNoteTrackingAfterSplice(state, safeSourceIndex, removed.indices);
    adjustNoteCount(sourceLine, -removedWeight);
  }
  for (const [targetLineIndex, incoming] of movedInByLine) {
    const lines = state.chart.judgeLineList;
    if (
      !Array.isArray(lines) ||
      typeof targetLineIndex !== "number" ||
      !Number.isInteger(targetLineIndex) ||
      targetLineIndex < 0 ||
      targetLineIndex >= lines.length
    ) {
      continue;
    }
    const safeTargetIndex = Math.trunc(targetLineIndex);
    const targetLineRef = lines.at(safeTargetIndex);
    if (!targetLineRef) {
      continue;
    }
    const previousNotes = targetLineRef.notes;
    const targetLine = mutableLine(state, { line: targetLineRef, index: safeTargetIndex });
    const targetNotes = mutableNotes(state, targetLine, safeTargetIndex);
    if (previousNotes && previousNotes !== targetNotes) {
      inheritObjectIdView(previousNotes, targetNotes);
    }
    const targetWasSpliced = movedOutByLine.has(safeTargetIndex);
    for (const entry of incoming) {
      const nextIndex = targetNotes.length;
      markChartObjectIdNormalized(entry.note);
      targetNotes.push(entry.note);
      markValueContentFingerprintDirty(targetNotes, targetWasSpliced ? undefined : nextIndex);
      appendObjectIdView(targetNotes, entry.id);
      (state.changedNotes ??= new Set()).add({
        note: entry.note,
        lineIndex: safeTargetIndex,
        noteIndex: nextIndex,
      });
      markNoteChange(state, safeTargetIndex, nextIndex, "structure", true);
      registerNoteInIndex(state.chart, safeTargetIndex, entry.id, nextIndex);
      adjustNoteCount(targetLine, noteScoringWeight(entry.note));
    }
  }

  const deletedByLine = new Map<
    number,
    {
      readonly indices: number[];
      readonly ids: ChartObjectId[];
      readonly notes: JudgeLineNote[];
    }
  >();
  for (const [index, value] of deletes.entries()) {
    const id = validateObjectId(value, `notes.delete[${index}]`, state);
    if (!id) {
      continue;
    }
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", `notes.delete[${index}]`, id));
      continue;
    }
    touched.add(id);
    const located = locateNote(state.chart, id);
    if (!located) {
      state.issues.push(issue("note.id.notFound", `notes.delete[${index}]`, id));
      continue;
    }
    mutableLine(state, { line: located.line, index: located.lineIndex });
    const deleted = deletedByLine.get(located.lineIndex);
    if (deleted) {
      deleted.indices.push(located.noteIndex);
      deleted.ids.push(id);
    } else {
      deletedByLine.set(located.lineIndex, {
        indices: [located.noteIndex],
        ids: [id],
        notes: located.notes,
      });
    }
    addAffected(state, id);
    addAffected(state, located.line.id);
  }
  for (const [lineIndex, deleted] of deletedByLine) {
    const lines = state.chart.judgeLineList;
    if (
      !Array.isArray(lines) ||
      typeof lineIndex !== "number" ||
      !Number.isInteger(lineIndex) ||
      lineIndex < 0 ||
      lineIndex >= lines.length
    ) {
      continue;
    }
    const safeLineIndex = Math.trunc(lineIndex);
    const line = lines.at(safeLineIndex);
    if (!line) {
      continue;
    }
    const sourceNotes = mutableNotes(state, line, safeLineIndex);
    inheritObjectIdView(deleted.notes, sourceNotes);
    removeValueContentFingerprint(sourceNotes, sourceNotes, deleted.indices);
    let removedWeight = 0;
    for (const noteIndex of deleted.indices) {
      removedWeight += noteScoringWeight(sourceNotes[noteIndex]);
    }
    for (const noteIndex of [...deleted.indices].sort((left, right) => right - left)) {
      sourceNotes.splice(noteIndex, 1);
    }
    line.notes = sourceNotes;
    markChartObjectCollectionNormalized(sourceNotes);
    noteLineSpliced(state.chart, safeLineIndex, deleted.indices, deleted.ids);
    adjustNoteTrackingAfterSplice(state, safeLineIndex, deleted.indices);
    adjustNoteCount(line, -removedWeight);
  }
}

/** Resolves a located event's index after copy-on-write replaced the track array. */
function currentEventIndex(
  events: Record<string, unknown>[],
  located: { readonly event: Record<string, unknown>; readonly eventIndex: number },
): number {
  return events[located.eventIndex] === located.event
    ? located.eventIndex
    : events.indexOf(located.event);
}

/** Applies event updates, UUID-preserving moves, and deletes, batching lookups and splices. */
function updateEvents(
  state: MutableTransactionState,
  updates: readonly TransactionObjectUpdate[],
  moves: readonly TransactionEventMove[],
  deletes: readonly unknown[],
): void {
  const touched = new Set<ChartObjectId>();
  // Two or more id lookups amortize one index build; a single lookup stays a
  // direct scan so small edits do not pay for a whole-chart index.
  if (updates.length + moves.length + deletes.length > 1) {
    ensureChartLocations(state.chart);
  }
  for (const [index, update] of updates.entries()) {
    if (!isRecord(update)) {
      state.issues.push(issue("event.update.object.required", `events.update[${index}]`));
      continue;
    }
    const id = validateObjectId(update.id, `events.update[${index}].id`, state);
    if (!id) {
      continue;
    }
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", `events.update[${index}].id`, id));
      continue;
    }
    touched.add(id);
    const located = findEvent(state.chart, id);
    if (!located) {
      state.issues.push(issue("event.id.notFound", `events.update[${index}].id`, id));
      continue;
    }
    const events = mutableEventListFor(state, located);
    if (events !== located.events) {
      inheritObjectIdView(located.events, events);
    }
    const eventIndex = currentEventIndex(events, located);
    if (eventIndex < 0) {
      continue;
    }
    const mutable = { ...events[eventIndex] };
    events[eventIndex] = mutable;
    applyPatch(
      mutable,
      update.patch,
      EVENT_PATCH_BLOCKLIST,
      `events.update[${index}].patch`,
      state.issues,
    );
    if (located.line && located.track && located.layerIndex !== null) {
      (state.changedEvents ??= new Set()).add({
        event: mutable as unknown as JudgeLineEvent,
        lineIndex: located.line.index,
        layerIndex: located.layerIndex,
        track: located.track,
        eventIndex,
      });
    }
    addAffected(state, id);
    addAffected(state, located.line?.line.id);
  }

  // Resolve all event moves before mutating any track arrays so cross-line,
  // cross-layer, and cross-track transfers preserve original UUIDs atomically.
  const moveRemovals: {
    readonly events: Record<string, unknown>[];
    readonly lineIndex: number;
    readonly layerIndex: number;
    readonly track: string;
    readonly eventIndex: number;
    readonly id: ChartObjectId;
  }[] = [];
  const moveInsertions: {
    readonly id: ChartObjectId;
    readonly targetLine: LocatedLine;
    readonly targetLayerIndex: number;
    readonly targetTrack: string;
    readonly event: Record<string, unknown>;
  }[] = [];
  for (const [index, move] of moves.entries()) {
    const path = `events.move[${index}]`;
    if (!isRecord(move)) {
      state.issues.push(issue("event.move.object.required", path));
      continue;
    }
    const id = validateObjectId(move.id, `${path}.id`, state);
    if (!id) {
      continue;
    }
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", `${path}.id`, id));
      continue;
    }
    touched.add(id);
    if (
      move.lineId === undefined &&
      move.lineIndex === undefined &&
      move.eventType === undefined &&
      move.layer === undefined
    ) {
      state.issues.push(issue("event.move.target.required", path, id));
      continue;
    }
    const located = findEvent(state.chart, id);
    if (!located) {
      state.issues.push(issue("event.id.notFound", `${path}.id`, id));
      continue;
    }
    if (!located.line || !located.track || located.layerIndex === null) {
      state.issues.push(issue("event.move.rootUnsupported", path, id));
      continue;
    }
    const targetLine =
      move.lineId !== undefined || move.lineIndex !== undefined
        ? findLine(state.chart, move, path, state)
        : located.line;
    if (!targetLine) {
      continue;
    }
    if (move.eventType !== undefined && typeof move.eventType !== "string") {
      state.issues.push(issue("event.type.required", `${path}.eventType`));
      continue;
    }
    const targetTrack = move.eventType ?? located.track;
    const isExtendedTarget = (EXTENDED_TYPES as readonly string[]).includes(targetTrack);
    const requestedLayer: number | "extended" | undefined =
      move.layer !== undefined
        ? move.layer
        : isExtendedTarget
          ? "extended"
          : located.layerIndex >= 0
            ? located.layerIndex
            : 0;
    const targetLayerIndex = resolveEventLayerIndex(targetTrack, requestedLayer, path, state);
    if (targetLayerIndex === null) {
      continue;
    }
    const sameLocation =
      targetLine.index === located.line.index &&
      targetLayerIndex === located.layerIndex &&
      targetTrack === located.track;
    if (sameLocation) {
      if (move.patch === undefined) {
        continue;
      }
      const events = mutableEventListFor(state, located);
      if (events !== located.events) {
        inheritObjectIdView(located.events, events);
      }
      const eventIndex = currentEventIndex(events, located);
      if (eventIndex < 0) {
        continue;
      }
      const mutable = { ...events[eventIndex], id };
      events[eventIndex] = mutable;
      applyPatch(mutable, move.patch, EVENT_PATCH_BLOCKLIST, `${path}.patch`, state.issues);
      (state.changedEvents ??= new Set()).add({
        event: mutable as unknown as JudgeLineEvent,
        lineIndex: located.line.index,
        layerIndex: located.layerIndex,
        track: located.track,
        eventIndex,
      });
      addAffected(state, id);
      addAffected(state, located.line.line.id);
      continue;
    }
    const sourceEvents = mutableEventListFor(state, located);
    if (sourceEvents !== located.events) {
      inheritObjectIdView(located.events, sourceEvents);
    }
    const sourceIndex = currentEventIndex(sourceEvents, located);
    if (sourceIndex < 0) {
      continue;
    }
    const movedEvent: Record<string, unknown> = { ...sourceEvents[sourceIndex], id };
    if (move.patch !== undefined) {
      applyPatch(movedEvent, move.patch, EVENT_PATCH_BLOCKLIST, `${path}.patch`, state.issues);
    }
    if (targetTrack !== located.track) {
      if (movedEvent.trajectory && targetTrack !== "moveXEvents") {
        state.issues.push(
          issue(
            "event.move.trajectoryTrackIncompatible",
            `${path}.eventType`,
            id,
            `Trajectory events cannot move to ${targetTrack}`,
          ),
        );
        continue;
      }
      if (
        targetTrack !== "paintEvents" &&
        (!validEventValue(movedEvent.start as LineEventValue, targetTrack) ||
          !validEventValue(movedEvent.end as LineEventValue, targetTrack))
      ) {
        state.issues.push(
          issue(
            "event.move.trackValueIncompatible",
            `${path}.eventType`,
            id,
            `Event values are incompatible with target track ${targetTrack}; supply a compatible patch`,
          ),
        );
        continue;
      }
    }
    moveRemovals.push({
      events: sourceEvents,
      lineIndex: located.line.index,
      layerIndex: located.layerIndex,
      track: located.track,
      eventIndex: sourceIndex,
      id,
    });
    moveInsertions.push({
      id,
      targetLine,
      targetLayerIndex,
      targetTrack,
      event: movedEvent,
    });
    addAffected(state, id);
    addAffected(state, located.line.line.id);
    addAffected(state, targetLine.line.id);
  }
  if (moveRemovals.length) {
    const byList = new Map<
      Record<string, unknown>[],
      {
        readonly lineIndex: number;
        readonly layerIndex: number;
        readonly track: string;
        readonly indexes: number[];
        readonly ids: ChartObjectId[];
      }
    >();
    for (const removal of moveRemovals) {
      const list = byList.get(removal.events);
      if (list) {
        list.indexes.push(removal.eventIndex);
        list.ids.push(removal.id);
      } else {
        byList.set(removal.events, {
          lineIndex: removal.lineIndex,
          layerIndex: removal.layerIndex,
          track: removal.track,
          indexes: [removal.eventIndex],
          ids: [removal.id],
        });
      }
    }
    for (const [events, removed] of byList) {
      removed.indexes.sort((left, right) => right - left);
      for (const eventIndex of removed.indexes) {
        events.splice(eventIndex, 1);
      }
      eventTrackSpliced(state.chart, events, removed.indexes, removed.ids);
      adjustEventTrackingAfterSplice(
        state,
        removed.lineIndex,
        removed.layerIndex,
        removed.track,
        removed.indexes,
      );
    }
    for (const insertion of moveInsertions) {
      const targetLine = mutableLine(state, insertion.targetLine);
      const targetEvents = mutableEventTrack(
        state,
        targetLine,
        insertion.targetLine.index,
        insertion.targetLayerIndex,
        insertion.targetTrack,
      );
      const nextIndex = targetEvents.length;
      targetEvents.push(insertion.event);
      appendObjectIdView(targetEvents, insertion.id);
      registerEventInIndex(
        state.chart,
        insertion.targetLine.index,
        insertion.targetLayerIndex,
        insertion.targetTrack,
        insertion.id,
        nextIndex,
      );
      (state.changedEvents ??= new Set()).add({
        event: insertion.event as unknown as JudgeLineEvent,
        lineIndex: insertion.targetLine.index,
        layerIndex: insertion.targetLayerIndex,
        track: insertion.targetTrack,
        eventIndex: nextIndex,
      });
    }
    if (moveRemovals.length > 1 || deletes.length > 0) {
      rebuildChartLocations(state.chart);
    }
  }

  // Resolve every deletion against the index before mutating any track, then
  // splice each list from the end. This keeps the cached positions valid and
  // avoids one invalidation per deleted event.
  const deletions: {
    readonly events: Record<string, unknown>[];
    readonly lineIndex: number | null;
    readonly layerIndex: number | null;
    readonly track: string | null;
    readonly eventIndex: number;
    readonly id: ChartObjectId;
  }[] = [];
  for (const [index, value] of deletes.entries()) {
    const id = validateObjectId(value, `events.delete[${index}]`, state);
    if (!id) {
      continue;
    }
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", `events.delete[${index}]`, id));
      continue;
    }
    touched.add(id);
    const located = findEvent(state.chart, id);
    if (!located) {
      state.issues.push(issue("event.id.notFound", `events.delete[${index}]`, id));
      continue;
    }
    const events = mutableEventListFor(state, located);
    if (events !== located.events) {
      inheritObjectIdView(located.events, events);
    }
    const eventIndex = currentEventIndex(events, located);
    if (eventIndex < 0) {
      continue;
    }
    deletions.push({
      events,
      lineIndex: located.line?.index ?? null,
      layerIndex: located.layerIndex,
      track: located.track,
      eventIndex,
      id,
    });
    addAffected(state, id);
    addAffected(state, located.line?.line.id);
  }
  if (deletions.length) {
    const byList = new Map<
      Record<string, unknown>[],
      {
        readonly lineIndex: number | null;
        readonly layerIndex: number | null;
        readonly track: string | null;
        readonly indexes: number[];
        readonly ids: ChartObjectId[];
      }
    >();
    for (const deletion of deletions) {
      const list = byList.get(deletion.events);
      if (list) {
        list.indexes.push(deletion.eventIndex);
        list.ids.push(deletion.id);
      } else {
        byList.set(deletion.events, {
          lineIndex: deletion.lineIndex,
          layerIndex: deletion.layerIndex,
          track: deletion.track,
          indexes: [deletion.eventIndex],
          ids: [deletion.id],
        });
      }
    }
    for (const [events, deleted] of byList) {
      deleted.indexes.sort((left, right) => right - left);
      for (const eventIndex of deleted.indexes) {
        events.splice(eventIndex, 1);
      }
      eventTrackSpliced(state.chart, events, deleted.indexes, deleted.ids);
      if (deleted.lineIndex !== null && deleted.layerIndex !== null && deleted.track !== null) {
        adjustEventTrackingAfterSplice(
          state,
          deleted.lineIndex,
          deleted.layerIndex,
          deleted.track,
          deleted.indexes,
        );
      }
    }
    if (deletions.length > 1) {
      rebuildChartLocations(state.chart);
    }
  }
}

/** Record one line and every note/event it owns as affected by the edit. */
function addLineAffected(state: MutableTransactionState, line: JudgeLine): void {
  addAffected(state, line.id);
  for (const note of line.notes ?? []) {
    addAffected(state, note.id);
  }
  for (const layer of [...(line.eventLayers ?? []), line.extended]) {
    if (!layer) {
      continue;
    }
    for (const value of Object.values(layer)) {
      if (!Array.isArray(value)) {
        continue;
      }
      for (const event of value) {
        if (isRecord(event)) {
          addAffected(state, event.id);
        }
      }
    }
  }
}

/**
 * Removes judge lines by id.
 *
 * Deletion runs before line inserts and updates, so no later operation needs
 * its index-keyed copy-on-write state re-based. A child whose parent is deleted
 * moves to the root; every later line shifts down and its `father` is remapped.
 */
function deleteLines(state: MutableTransactionState, entries: readonly unknown[]): void {
  const lines = state.chart.judgeLineList ?? [];
  const deletions = new Map<number, ChartObjectId>();
  const seen = new Set<ChartObjectId>();
  for (const [position, entry] of entries.entries()) {
    const id = validateObjectId(entry, `lines.delete[${position}]`, state);
    if (!id) {
      continue;
    }
    if (seen.has(id)) {
      state.issues.push(issue("object.operation.conflict", `lines.delete[${position}]`, id));
      continue;
    }
    seen.add(id);
    const index = lines.findIndex((line) => line.id === id);
    if (index < 0) {
      state.issues.push(issue("line.id.notFound", `lines.delete[${position}]`, id));
      continue;
    }
    deletions.set(index, id);
  }
  if (!deletions.size) {
    return;
  }
  if (lines.length - deletions.size < 1) {
    state.issues.push(issue("lines.delete.lastLine", "lines.delete"));
    return;
  }
  for (const index of deletions.keys()) {
    const line = lines[index];
    if (line) {
      addLineAffected(state, line);
    }
  }
  const destinations = new Map<number, number>();
  let destination = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (!deletions.has(index)) {
      destinations.set(index, destination);
      destination += 1;
    }
  }
  const nextLines = lines.flatMap((line, index) => {
    if (deletions.has(index)) {
      return [];
    }
    const rawFather = line.father;
    if (rawFather === undefined || rawFather === null) {
      return [line];
    }
    const father = Number(rawFather);
    if (!Number.isSafeInteger(father) || father < 0) {
      return [line];
    }
    const nextFather = deletions.has(father) ? -1 : (destinations.get(father) ?? -1);
    if (nextFather === father) {
      return [line];
    }
    addAffected(state, line.id);
    if (line.id) {
      state.relationTouched.add(line.id);
    }
    return [{ ...line, father: nextFather }];
  });
  const remapped = remapShaderLines(
    state.chart,
    { ...state.chart, judgeLineList: nextLines },
    destinations,
  );
  state.chart.judgeLineList = remapped.judgeLineList ?? nextLines;
  if (remapped.effects !== undefined) {
    state.chart.effects = remapped.effects;
  }
  if (remapped.shaderEvents !== undefined) {
    state.chart.shaderEvents = remapped.shaderEvents;
  }
  if (remapped.META !== undefined) {
    state.chart.META = remapped.META;
  }
  rebuildChartLocations(state.chart);
}

/** Inserts one judge line and then applies its editable patch fields. */
function insertLine(
  state: MutableTransactionState,
  entry: TransactionLineInsert,
  index: number,
): void {
  if (!isRecord(entry) || !isRecord(entry.line)) {
    state.issues.push(issue("line.insert.line.required", `lines.insert[${index}].line`));
    return;
  }
  const path = `lines.insert[${index}].line`;
  const line = createLine(typeof entry.line.Name === "string" ? entry.line.Name : undefined);
  const id = nextId(state, entry.line.id, `${path}.id`);
  if (!id) {
    return;
  }
  line.id = id;
  if (entry.line.id === undefined) {
    markChartObjectIdNormalized(line);
  }
  state.chart.judgeLineList ??= [];
  state.chart.judgeLineList.push(line);
  state.clonedLines.add(state.chart.judgeLineList.length - 1);
  (state.fullLineValidation ??= new Set()).add(state.chart.judgeLineList.length - 1);
  registerLineInIndex(state.chart, state.chart.judgeLineList.length - 1);
  applyJudgeLinePatch(
    state.chart,
    state.issues,
    state.relationTouched,
    line,
    id,
    entry.line,
    path,
    applyPatch,
  );
  addAffected(state, id);
}

/** Applies line patches and records parent-relation changes for validation. */
function updateLines(
  state: MutableTransactionState,
  updates: readonly TransactionJudgeLineUpdate[],
): void {
  const touched = new Set<ChartObjectId>();
  // Two or more id lookups amortize one index build; a single lookup stays a
  // direct scan so small edits do not pay for a whole-chart index.
  if (updates.length > 1) {
    ensureChartLocations(state.chart);
  }
  for (const [index, update] of updates.entries()) {
    if (!isRecord(update)) {
      state.issues.push(issue("line.update.object.required", `lines.update[${index}]`));
      continue;
    }
    const id = validateObjectId(update.id, `lines.update[${index}].id`, state);
    if (!id) {
      continue;
    }
    if (touched.has(id)) {
      state.issues.push(issue("object.operation.conflict", `lines.update[${index}].id`, id));
      continue;
    }
    touched.add(id);
    const located = locateLine(state.chart, id);
    if (!located) {
      state.issues.push(issue("line.id.notFound", `lines.update[${index}].id`, id));
      continue;
    }
    const mutable = mutableLine(state, located);
    applyJudgeLinePatch(
      state.chart,
      state.issues,
      state.relationTouched,
      mutable,
      id,
      update.patch,
      `lines.update[${index}].patch`,
      applyPatch,
    );
    addAffected(state, id);
  }
}

/** Normalize a folder name to the token-safe form used by line selectors. */
function lineGroupName(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const name = value.replace(LINE_GROUP_NAME_FORBIDDEN, "").trim();
  return name || null;
}

/** Read the chart's flat folder list, preserving an omitted default folder. */
function mutableLineGroupNames(state: MutableTransactionState): string[] {
  const current = state.chart.judgeLineGroup;
  if (Array.isArray(current)) {
    return [...current].map((value) => String(value ?? ""));
  }
  return [""];
}

/** Resolve a folder name or index after all requested folders have been created. */
function resolveLineGroup(
  names: readonly string[],
  value: unknown,
  path: string,
  state: MutableTransactionState,
): number | null {
  if (typeof value === "string") {
    const wanted = value.trim().toLocaleLowerCase();
    const byName = names.findIndex((name) => name.trim().toLocaleLowerCase() === wanted);
    if (byName >= 0) {
      return byName;
    }
  }
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value < names.length) {
    return value;
  }
  state.issues.push(issue("lineGroup.target.notFound", path));
  return null;
}

/** Assign lines to folders without allowing an ambiguous double assignment. */
function assignLineGroups(
  state: MutableTransactionState,
  operations: TransactionLineGroupOperations,
  names: readonly string[],
): void {
  const assignments = readArray(operations.assign, "lineGroups.assign", state);
  const touched = new Set<ChartObjectId>();
  for (const [index, raw] of assignments.entries()) {
    if (!isRecord(raw)) {
      state.issues.push(issue("lineGroup.assign.object.required", `lineGroups.assign[${index}]`));
      continue;
    }
    const group = resolveLineGroup(names, raw.group, `lineGroups.assign[${index}].group`, state);
    if (group === null) {
      continue;
    }
    const lineIds = readArray(raw.lineIds, `lineGroups.assign[${index}].lineIds`, state);
    const lineIndices = readArray(
      raw.lineIndices,
      `lineGroups.assign[${index}].lineIndices`,
      state,
    );
    if (!lineIds.length && !lineIndices.length) {
      state.issues.push(issue("lineGroup.assign.targets.required", `lineGroups.assign[${index}]`));
      continue;
    }
    const targets: { line: JudgeLine; index: number }[] = [];
    for (const [targetIndex, value] of lineIds.entries()) {
      if (!isChartObjectId(value)) {
        state.issues.push(
          issue(
            "lineGroup.assign.lineId.invalid",
            `lineGroups.assign[${index}].lineIds[${targetIndex}]`,
          ),
        );
        continue;
      }
      const located = locateLine(state.chart, value);
      if (!located) {
        state.issues.push(
          issue(
            "lineGroup.assign.lineId.notFound",
            `lineGroups.assign[${index}].lineIds[${targetIndex}]`,
            value,
          ),
        );
        continue;
      }
      targets.push({ line: located.line, index: located.index });
    }
    for (const [targetIndex, value] of lineIndices.entries()) {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
        state.issues.push(
          issue(
            "lineGroup.assign.lineIndex.invalid",
            `lineGroups.assign[${index}].lineIndices[${targetIndex}]`,
          ),
        );
        continue;
      }
      const lines = state.chart.judgeLineList;
      const safeIndex = Math.trunc(value);
      const line =
        Array.isArray(lines) && safeIndex >= 0 && safeIndex < lines.length
          ? lines.at(safeIndex)
          : undefined;
      if (!line) {
        state.issues.push(
          issue(
            "lineGroup.assign.lineIndex.notFound",
            `lineGroups.assign[${index}].lineIndices[${targetIndex}]`,
          ),
        );
        continue;
      }
      targets.push({ line, index: safeIndex });
    }
    for (const target of targets) {
      const id = target.line.id;
      if (!isChartObjectId(id)) {
        state.issues.push(issue("lineGroup.assign.line.id.invalid", `lineGroups.assign[${index}]`));
        continue;
      }
      if (touched.has(id)) {
        state.issues.push(issue("lineGroup.assign.conflict", `lineGroups.assign[${index}]`, id));
        continue;
      }
      touched.add(id);
      if (Number(target.line.Group ?? 0) === group) {
        continue;
      }
      const mutable = mutableLine(state, { line: target.line, index: target.index });
      mutable.Group = group;
      addAffected(state, id);
    }
  }
}

/** Apply folder creation and assignment after line inserts are available. */
function updateLineGroups(
  state: MutableTransactionState,
  operations: TransactionLineGroupOperations,
): void {
  if (!isRecord(operations)) {
    state.issues.push(issue("lineGroups.object.required", "lineGroups"));
    return;
  }
  const names = mutableLineGroupNames(state);
  const created = readArray(operations.create, "lineGroups.create", state);
  for (const [index, raw] of created.entries()) {
    if (!isRecord(raw)) {
      state.issues.push(issue("lineGroup.create.object.required", `lineGroups.create[${index}]`));
      continue;
    }
    const name = lineGroupName(raw.name);
    if (!name) {
      state.issues.push(
        issue("lineGroup.create.name.required", `lineGroups.create[${index}].name`),
      );
      continue;
    }
    if (
      names.some((existing) => existing.trim().toLocaleLowerCase() === name.toLocaleLowerCase())
    ) {
      state.issues.push(
        issue("lineGroup.create.name.duplicate", `lineGroups.create[${index}].name`),
      );
      continue;
    }
    names.push(name);
  }
  if (created.length && names.length !== (state.chart.judgeLineGroup?.length ?? 1)) {
    state.chart.judgeLineGroup = names;
  }
  assignLineGroups(state, operations, names);
}

/** Reads an optional operation array, recording an issue for other shapes. */
function readArray(
  value: unknown,
  path: string,
  state: MutableTransactionState,
): readonly unknown[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    state.issues.push(issue("operations.array.required", path));
    return [];
  }
  return value;
}

/** Apply metadata, timing, line, note and event operations to a mutable transaction state. */
export function applyRequest(
  state: MutableTransactionState,
  request: ChartTransactionRequest,
): void {
  const beforeChart: Chart = {
    ...state.chart,
    META: { ...state.chart.META },
    BPMList: state.chart.BPMList,
    judgeLineList: state.chart.judgeLineList ? [...state.chart.judgeLineList] : undefined,
  };
  const origin = requestOrigins.get(request);
  if (origin) {
    chartOrigins.set(state.chart, origin);
  }
  if (request.metadata !== undefined) {
    applyPatch(state.chart.META, request.metadata, new Set(), "metadata", state.issues);
  }
  if (request.timing !== undefined) {
    applyTiming(state.chart, request.timing, state.issues);
  }
  if (request.lines !== undefined) {
    if (!isRecord(request.lines)) {
      state.issues.push(issue("lines.object.required", "lines"));
    } else {
      deleteLines(state, readArray(request.lines.delete, "lines.delete", state));
      for (const [index, entry] of readArray(
        request.lines.insert,
        "lines.insert",
        state,
      ).entries()) {
        insertLine(state, entry as TransactionLineInsert, index);
      }
      updateLines(
        state,
        readArray(
          request.lines.update,
          "lines.update",
          state,
        ) as readonly TransactionJudgeLineUpdate[],
      );
    }
  }
  if (request.lineGroups !== undefined) {
    updateLineGroups(state, request.lineGroups);
  }
  if (request.notes !== undefined) {
    if (!isRecord(request.notes)) {
      state.issues.push(issue("notes.object.required", "notes"));
    } else {
      for (const [index, entry] of readArray(
        request.notes.insert,
        "notes.insert",
        state,
      ).entries()) {
        insertNote(state, entry as TransactionNoteInsert, index);
      }
      updateNotes(
        state,
        readArray(
          request.notes.update,
          "notes.update",
          state,
        ) as readonly TransactionObjectUpdate[],
        readArray(request.notes.move, "notes.move", state) as readonly TransactionNoteMove[],
        readArray(request.notes.delete, "notes.delete", state),
      );
    }
  }
  if (request.events !== undefined) {
    if (!isRecord(request.events)) {
      state.issues.push(issue("events.object.required", "events"));
    } else {
      for (const [index, entry] of readArray(
        request.events.insert,
        "events.insert",
        state,
      ).entries()) {
        insertEvent(state, entry as TransactionEventInsert, index);
      }
      updateEvents(
        state,
        readArray(
          request.events.update,
          "events.update",
          state,
        ) as readonly TransactionObjectUpdate[],
        readArray(request.events.move, "events.move", state) as readonly TransactionEventMove[],
        readArray(request.events.delete, "events.delete", state),
      );
    }
  }
  const advancedHelpers = {
    readArray,
    nextId,
    addAffected,
    findLine,
    applyPatch,
    markNoteChange,
  };
  if (request.shaderEvents !== undefined) {
    applyShaderEvents(state, request.shaderEvents, advancedHelpers);
  }
  if (request.effects !== undefined) {
    applyEffects(state, request.effects, advancedHelpers);
  }
  if (request.blockAreas !== undefined) {
    applyBlockAreas(state, request.blockAreas, advancedHelpers);
  }
  if (request.markers !== undefined) {
    applyMarkers(state, request.markers, advancedHelpers);
  }
  if (request.curveNotes !== undefined) {
    applyCurveNotes(state, request.curveNotes, advancedHelpers);
  }
  if (request.workspaceShaders !== undefined) {
    stageWorkspaceShaders(
      state,
      request.workspaceShaders,
      advancedHelpers,
      requestOwners.get(request),
    );
  }
  validateTouchedLineRelations(state.chart, state.relationTouched, state.issues);
  validateChangedBeatBounds(state);
  if (state.issues.length === 0) {
    const macro = macroPayloadFromTransaction(request, beforeChart, state.chart);
    if (macro) {
      chartMacroPayloads.set(state.chart, macro);
    }
  }
}

/** Return the caller label or the localized default transaction label. */
export function transactionLabel(request: ChartTransactionRequest): string {
  return request.label?.trim() || t("editor.session.transaction");
}

/** Commit a planned chart once, returning unchanged/conflict/committed with history details. */
export function commitTransaction(
  session: EditorSession,
  chart: Chart,
  label: string,
  beforeFingerprint: string,
  affectedObjectIds: readonly ChartObjectId[],
  options: TransactionCommitOptions = {},
): ChartTransactionResult {
  const currentFingerprintStarted = performance.now();
  const currentFingerprint = fingerprint(session.chart);
  const timingProbe = (
    globalThis as typeof globalThis & {
      __reduxTransactionTimingProbe?: (value: { stage: string; durationMs: number }) => void;
    }
  ).__reduxTransactionTimingProbe;
  timingProbe?.({
    stage: "commit.beforeFingerprint",
    durationMs: performance.now() - currentFingerprintStarted,
  });
  const expectedFingerprint = options.expectedFingerprint ?? beforeFingerprint;
  if (currentFingerprint !== expectedFingerprint || currentFingerprint !== beforeFingerprint) {
    const conflict: TransactionConflict = {
      code: "chartFingerprint",
      expectedFingerprint:
        currentFingerprint !== expectedFingerprint ? expectedFingerprint : beforeFingerprint,
      currentFingerprint,
    };
    return result("conflict", currentFingerprint, currentFingerprint, [], [], null, conflict);
  }
  const hasWorkspaceShaders = hasWorkspaceShaderOperations(options.workspaceShaders);
  if (hasWorkspaceShaders) {
    if (!session.editable) {
      return result(
        "rejected",
        beforeFingerprint,
        beforeFingerprint,
        [],
        [issue("editor.readOnly")],
        null,
      );
    }
    if (session.collaborationActive) {
      return result(
        "rejected",
        beforeFingerprint,
        beforeFingerprint,
        [],
        [
          issue(
            "workspaceShaders.collaboration.unsupported",
            "workspaceShaders",
            undefined,
            "Workspace shader passes cannot be mutated during an active collaboration session",
          ),
        ],
        null,
      );
    }
    const shaderIssues = validateWorkspaceShaderCommit(
      options.workspaceShaders,
      options.workspaceShaderOwner,
    );
    if (shaderIssues.length > 0) {
      return result("rejected", beforeFingerprint, beforeFingerprint, [], shaderIssues, null);
    }
  }
  const origin = options.origin ?? chartOrigins.get(chart);
  const macro = chartMacroPayloads.get(chart);
  const metadata: HistoryEntryMetadata = {
    affectedObjectIds,
    issues: [],
    ...(origin ? { origin } : {}),
    ...(macro ? { macro } : {}),
  };
  const afterFingerprint = options.afterFingerprint ?? fingerprint(chart);
  if (beforeFingerprint === afterFingerprint) {
    if (hasWorkspaceShaders) {
      const shaderCommit = commitWorkspaceShaderOperations(
        options.workspaceShaders,
        options.workspaceShaderOwner,
      );
      if (shaderCommit.changed && shaderCommit.sideEffect) {
        const committed = session.commitChart(
          label,
          session.chart,
          session.selectionState(),
          metadata,
          {
            validatedNoise: true,
            beforeFingerprint,
            afterFingerprint,
            normalized: true,
            sideEffect: shaderCommit.sideEffect,
            allowUnchangedChart: true,
          },
        );
        if (!committed) {
          shaderCommit.sideEffect.undo();
          return result(
            "rejected",
            beforeFingerprint,
            fingerprint(session.chart),
            [],
            [issue("commit.rejected")],
            null,
          );
        }
        const entry = session.history.undoStack.at(-1);
        if (!entry) {
          shaderCommit.sideEffect.undo();
          return result(
            "rejected",
            beforeFingerprint,
            beforeFingerprint,
            [],
            [issue("history.record.missing")],
            null,
          );
        }
        const history = {
          entryId: entry.id,
          label: entry.label,
          beforeFingerprint: entry.beforeFingerprint,
          afterFingerprint: entry.afterFingerprint,
          affectedObjectIds: entry.affectedObjectIds,
          issues: entry.issues,
          origin: entry.origin ? Object.freeze({ ...entry.origin }) : null,
        } satisfies TransactionHistorySummary;
        return result(
          "committed",
          entry.beforeFingerprint,
          entry.afterFingerprint,
          entry.affectedObjectIds,
          [],
          history,
          null,
          options.diff,
        );
      }
    }
    return result(
      "unchanged",
      beforeFingerprint,
      afterFingerprint,
      [],
      [],
      null,
      null,
      options.diff,
    );
  }
  let shaderCommit: WorkspaceShaderCommitResult | null = null;
  if (hasWorkspaceShaders) {
    shaderCommit = commitWorkspaceShaderOperations(
      options.workspaceShaders,
      options.workspaceShaderOwner,
    );
  }
  // The commit boundary invalidates the committed chart's cache so old history
  // snapshots do not retain it; carry the planned chart's index across and hand
  // it to the document the session keeps next.
  const locations = detachChartLocations(chart);
  const commitOptions = {
    validatedNoise: options.validatedNoise,
    estimatedBytes: options.estimatedBytes,
    beforeFingerprint,
    afterFingerprint,
    normalized: true,
    changedLineIndexes: options.changedLineIndexes,
    noteChangeHints: options.noteChangeHints,
    ...(shaderCommit?.sideEffect ? { sideEffect: shaderCommit.sideEffect } : {}),
  };
  const commitStarted = performance.now();
  const committed = session.commitChart(
    label,
    chart,
    session.selectionState(),
    metadata,
    commitOptions,
  );
  timingProbe?.({ stage: "commit.session", durationMs: performance.now() - commitStarted });
  if (!committed) {
    shaderCommit?.sideEffect?.undo();
    adoptChartLocations(chart, locations);
    return result(
      "rejected",
      beforeFingerprint,
      fingerprint(session.chart),
      [],
      [issue("commit.rejected")],
      null,
    );
  }
  adoptChartLocations(session.chart, locations);
  const entry = session.history.undoStack.at(-1);
  if (!entry) {
    return result(
      "rejected",
      beforeFingerprint,
      beforeFingerprint,
      [],
      [issue("history.record.missing")],
      null,
    );
  }
  const history = {
    entryId: entry.id,
    label: entry.label,
    beforeFingerprint: entry.beforeFingerprint,
    afterFingerprint: entry.afterFingerprint,
    affectedObjectIds: entry.affectedObjectIds,
    issues: entry.issues,
    origin: entry.origin ? Object.freeze({ ...entry.origin }) : null,
  } satisfies TransactionHistorySummary;
  return result(
    "committed",
    entry.beforeFingerprint,
    entry.afterFingerprint,
    entry.affectedObjectIds,
    [],
    history,
    null,
    options.diff,
  );
}
