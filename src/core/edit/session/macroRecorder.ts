/* eslint-disable max-lines -- recorder state, undo synchronization, draft isolation, and single-transaction replay share one session module. */
/**
 * Macro recorder state, undo synchronization, draft isolation across charts,
 * and single-transaction replay.
 */
import {
  assertChart,
  countScoringNotes,
  createLine,
  EVENT_TYPES,
  EXTENDED_TYPES,
  normalizeChartObjectIds,
  type Chart,
  type JudgeLine,
  type JudgeLineEvent,
  type JudgeLineNote,
  type LineEventLayer,
} from "../../global/chart/chart.ts";
import { MAX_BASE_EVENT_LAYERS } from "../../global/chart/chartVocabulary.ts";
import {
  createChartObjectId,
  isChartObjectId,
  type ChartObjectId,
} from "../../global/chart/identity.ts";
import {
  addBeats,
  compareBeats,
  fromNumber,
  normalizeBeat,
  type Beat,
} from "../../global/chart/timing/beat.ts";
import { remapShaderLines } from "../../global/chart/shader/shaderEvents.ts";
import { lineAllowsNotes } from "../../global/chart/line/lineTraits.ts";
import { extendFields } from "../../global/chart/extendFields.ts";
import { parseEventKey } from "../events/eventTracks.ts";
import { previewEventClone } from "../multiEdit/clone.ts";
import { previewMultiEdit } from "../multiEdit/plan.ts";
import type { BatchEditRecipe, CloneParameters, MultiEditKind } from "../multiEdit/parameters.ts";
import type { SelectionSnapshot } from "../selection/snapshot.ts";
import { freshRandomSeed } from "../../utils/random.ts";
import type { EditorSession } from "./session.ts";
import type { HistoryCommand, HistoryEntrySummary } from "./history.ts";
import {
  combineMacroPayloads,
  countMacroPayloadAffected,
  inferMacroPayloadFromChartDiff,
  isMacroActionPayload,
  macroPayloadFromRecipe,
  MAX_MACRO_STEPS,
  type MacroActionPayload,
  type MacroBeat,
  type MacroEventMatcher,
  type MacroEventPatch,
  type MacroEventSnapshot,
  type MacroNoteMatcher,
  type MacroNotePatch,
  type MacroNoteSnapshot,
} from "./macroPayload.ts";
import { mergeCreatedObjectEdits } from "./macroCreateMerge.ts";
import { errorMessage } from "../../utils/errors.ts";

/** One local chart edit captured during a recording session. */
export interface MacroRecorderStep {
  readonly historyId: number;
  readonly label: string;
  readonly affectedCount: number;
  readonly at: number;
  readonly origin?: HistoryEntrySummary["origin"];
  readonly replayable: boolean;
  readonly payload?: MacroActionPayload;
}

/** The recorder state exposed to the Inspector surface. */
export interface MacroRecorderSnapshot {
  readonly recording: boolean;
  readonly startedAt: number | null;
  readonly steps: readonly MacroRecorderStep[];
}

/** Options controlling how a recorded macro replays onto a target chart session. */
export interface ReplayMacroOptions {
  readonly beatOffset?: number | MacroBeat;
  readonly targetLineIndex?: number;
  readonly label?: string;
}

/** Structured outcome reported after attempting one single-transaction macro replay. */
export interface ReplayMacroResult {
  readonly ok: boolean;
  readonly appliedSteps: number;
  readonly skippedSteps: number;
  readonly affectedCount: number;
  readonly reason?: string;
}

interface MacroDraft {
  readonly startedAt: number | null;
  readonly steps: readonly MacroRecorderStep[];
}

const ZERO_BEAT: Beat = [0, 0, 1];
const EPSILON = 1e-6;
const MAX_DOCUMENT_KEY_DRAFTS = 32;
const EMPTY_STEPS: readonly MacroRecorderStep[] = Object.freeze([]);
const WRITABLE_LINE_SCRIPT_FIELDS = new Set([
  "Name",
  "Group",
  "Texture",
  "bpmfactor",
  "father",
  "rotateWithFather",
  "isCover",
  "zOrder",
  "isGif",
  "attachUI",
  "anchor",
  "alphaControl",
  "posControl",
  "sizeControl",
  "skewControl",
  "yControl",
]);

const SCRIPT_EXTEND_FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** Whether a judge-line patch key is a built-in script field or a live extendFields registration. */
function isWritableLineField(key: string): boolean {
  return (
    WRITABLE_LINE_SCRIPT_FIELDS.has(key) ||
    (SCRIPT_EXTEND_FIELD.test(key) && extendFields.findByField(key, "judgeLine") !== null)
  );
}
const BASE_EVENT_TYPE_SET = new Set<string>(EVENT_TYPES);
const EXTENDED_EVENT_TYPE_SET = new Set<string>(EXTENDED_TYPES);

let snapshot: MacroRecorderSnapshot = Object.freeze({
  recording: false,
  startedAt: null,
  steps: EMPTY_STEPS,
});
let boundSession: EditorSession | null = null;
let boundDocumentKey: string | undefined;
let disposeHistory: (() => void) | null = null;
let seenHistoryIds = new Set<number>();
const sessionDrafts = new WeakMap<EditorSession, MacroDraft>();
const documentKeyDrafts = new Map<string, MacroDraft>();
const listeners = new Set<() => void>();

/** Notifies every recorder surface after a state transition. */
function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Insert or refresh a document-key draft while keeping the cache bounded (LRU). */
function setDocumentKeyDraft(key: string, draft: MacroDraft): void {
  if (documentKeyDrafts.has(key)) {
    documentKeyDrafts.delete(key);
  }
  documentKeyDrafts.set(key, draft);
  while (documentKeyDrafts.size > MAX_DOCUMENT_KEY_DRAFTS) {
    const oldest = documentKeyDrafts.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    documentKeyDrafts.delete(oldest);
  }
}

/** Read a document-key draft and refresh its LRU recency. */
function getDocumentKeyDraft(key: string): MacroDraft | undefined {
  const existing = documentKeyDrafts.get(key);
  if (!existing) {
    return undefined;
  }
  documentKeyDrafts.delete(key);
  documentKeyDrafts.set(key, existing);
  return existing;
}

/** Persists the active draft under the currently bound session and document key. */
function saveDraft(next: MacroRecorderSnapshot): void {
  if (!boundSession) {
    return;
  }
  if (next.steps.length === 0) {
    sessionDrafts.delete(boundSession);
    if (boundDocumentKey !== undefined) {
      documentKeyDrafts.delete(boundDocumentKey);
    }
    return;
  }
  const draft: MacroDraft = { startedAt: next.startedAt, steps: next.steps };
  sessionDrafts.set(boundSession, draft);
  if (boundDocumentKey !== undefined) {
    setDocumentKeyDraft(boundDocumentKey, draft);
  }
}

/** Replaces the immutable recorder state, updates its draft, and notifies observers. */
function publish(next: MacroRecorderSnapshot): void {
  snapshot = Object.freeze(next);
  saveDraft(snapshot);
  notify();
}

/** Looks up the retained undo command for one history entry id, when available. */
function undoCommandFor(session: EditorSession, id: number): HistoryCommand | undefined {
  const stack = (session.history as { undoStack?: readonly HistoryCommand[] }).undoStack;
  if (!Array.isArray(stack)) {
    return undefined;
  }
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index]?.id === id) {
      return stack[index];
    }
  }
  return undefined;
}

/** BPM-list replacement is outside the macro vocabulary and must not emit even an audit step. */
function isBpmOnlyChartEdit(before: Chart, after: Chart): boolean {
  if (before.BPMList === after.BPMList) {
    return false;
  }
  const withoutBpm = (chart: Chart): Record<string, unknown> => {
    const rest: Record<string, unknown> = { ...(chart as unknown as Record<string, unknown>) };
    delete rest.BPMList;
    return rest;
  };
  return JSON.stringify(withoutBpm(before)) === JSON.stringify(withoutBpm(after));
}

/** Synchronizes undo pruning and captures new local chart edits while recording. */
function captureHistory(): void {
  if (!boundSession || !snapshot.recording) {
    return;
  }
  const entries = boundSession.history.entries();
  const undoEntries = entries.undo;
  const activeUndoIds = new Set(undoEntries.map((entry) => entry.id));
  const redoIds = new Set(entries.redo.map((entry) => entry.id));
  const discardedIds = new Set(entries.discardedEntries.map((entry) => entry.id));
  const oldestUndoId = undoEntries[0]?.id;

  let pruned = false;
  const retainedSteps: MacroRecorderStep[] = [];
  for (const step of snapshot.steps) {
    // Only prune steps that were genuinely undone (moved to redo or rolled back
    // inside the live stack). Early steps evicted by history capacity limits must stay.
    const evictedByHistoryLimit =
      !redoIds.has(step.historyId) &&
      (discardedIds.has(step.historyId) ||
        (oldestUndoId !== undefined && step.historyId < oldestUndoId));
    if (activeUndoIds.has(step.historyId) || evictedByHistoryLimit) {
      retainedSteps.push(step);
    } else {
      pruned = true;
      seenHistoryIds.delete(step.historyId);
    }
  }

  const additions: MacroRecorderStep[] = [];
  for (const entry of undoEntries) {
    if (seenHistoryIds.has(entry.id)) {
      continue;
    }
    seenHistoryIds.add(entry.id);
    if (entry.origin?.kind.startsWith("collaboration-") === true) {
      continue;
    }
    const command = undoCommandFor(boundSession, entry.id);
    // Selection-only entries keep the exact same chart reference on both sides.
    if (command && command.before === command.after) {
      continue;
    }
    const payload =
      entry.macro !== undefined
        ? structuredClone(entry.macro)
        : command
          ? ((command.recipe ? macroPayloadFromRecipe(command.recipe) : undefined) ??
            inferMacroPayloadFromChartDiff(command.before, command.after, command.beforeSelection))
          : undefined;
    if (payload === undefined && command && isBpmOnlyChartEdit(command.before, command.after)) {
      continue;
    }
    if (entry.affectedCount === 0 && payload === undefined) {
      continue;
    }
    const affectedCount =
      entry.affectedCount > 0
        ? entry.affectedCount
        : payload
          ? countMacroPayloadAffected(payload)
          : 0;
    additions.push(
      Object.freeze({
        historyId: entry.id,
        label: entry.label,
        affectedCount,
        at: entry.at,
        ...(entry.origin ? { origin: entry.origin } : {}),
        replayable: payload !== undefined,
        ...(payload ? { payload } : {}),
      }),
    );
  }

  if (pruned || additions.length > 0) {
    const combined = mergeCreatedObjectEdits([...retainedSteps, ...additions]);
    const bounded = combined.length > MAX_MACRO_STEPS ? combined.slice(-MAX_MACRO_STEPS) : combined;
    publish({
      ...snapshot,
      steps: Object.freeze(bounded),
    });
  }
}

/**
 * Binds recording to the active editor session while protecting unsaved drafts
 * across document/session switches.
 */
export function bindMacroRecorderSession(session: EditorSession, documentKey?: string): void {
  if (boundSession === session) {
    if (boundDocumentKey !== documentKey) {
      boundDocumentKey = documentKey;
      saveDraft(snapshot);
    }
    return;
  }
  saveDraft(snapshot);
  disposeHistory?.();
  boundSession = session;
  boundDocumentKey = documentKey;
  disposeHistory = session.history.subscribe(captureHistory);
  const restored =
    (documentKey !== undefined ? getDocumentKeyDraft(documentKey) : undefined) ??
    sessionDrafts.get(session);
  seenHistoryIds = new Set(session.history.entries().undo.map((entry) => entry.id));
  snapshot = Object.freeze({
    recording: false,
    startedAt: restored?.startedAt ?? null,
    steps: restored?.steps ?? EMPTY_STEPS,
  });
  notify();
}

/** Starts a new recording after the current history has been marked as baseline. */
export function startMacroRecording(startedAt = Date.now()): boolean {
  if (!boundSession) {
    return false;
  }
  seenHistoryIds = new Set(boundSession.history.entries().undo.map((entry) => entry.id));
  publish({ recording: true, startedAt, steps: EMPTY_STEPS });
  return true;
}

/** Stops recording while keeping the captured steps available for inspection. */
export function stopMacroRecording(): void {
  if (!snapshot.recording) {
    return;
  }
  publish({ ...snapshot, recording: false });
}

/** Clears the current draft and returns the recorder to its idle state. */
export function clearMacroRecording(): void {
  seenHistoryIds = new Set(boundSession?.history.entries().undo.map((entry) => entry.id) ?? []);
  publish({ recording: false, startedAt: null, steps: EMPTY_STEPS });
}

/** Replaces the active draft with imported macro steps and stops any active recording. */
export function loadImportedMacroSteps(steps: readonly MacroRecorderStep[]): void {
  const limited = steps.length > MAX_MACRO_STEPS ? steps.slice(0, MAX_MACRO_STEPS) : steps;
  const cloned = Object.freeze(
    limited.map((step) => {
      const validPayload = step.payload !== undefined && isMacroActionPayload(step.payload);
      return Object.freeze({
        historyId: step.historyId,
        label: step.label,
        affectedCount: step.affectedCount,
        at: step.at,
        ...(step.origin ? { origin: structuredClone(step.origin) } : {}),
        replayable: step.replayable && validPayload,
        ...(validPayload ? { payload: structuredClone(step.payload) } : {}),
      });
    }),
  );
  seenHistoryIds = new Set(boundSession?.history.entries().undo.map((entry) => entry.id) ?? []);
  publish({ recording: false, startedAt: null, steps: cloned });
}

/** Returns the current recorder snapshot. */
export function getMacroRecorderSnapshot(): MacroRecorderSnapshot {
  return snapshot;
}

/** Subscribes to recording state and captured-step changes. */
export function subscribeMacroRecorder(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ---------------------------------------------------------------------- replay

/** Resolves an optional numeric or triple beat offset into a canonical beat triple. */
function resolveBeatOffset(offset: number | MacroBeat | undefined): Beat {
  if (offset === undefined) {
    return ZERO_BEAT;
  }
  if (typeof offset === "number") {
    return Number.isFinite(offset) ? fromNumber(offset) : ZERO_BEAT;
  }
  return normalizeBeat(offset);
}

/** Shifts a beat by `offset` and rejects results before beat zero. */
function shiftBeatNonNegative(beat: MacroBeat, offset: Beat): Beat | null {
  const shifted =
    compareBeats(offset, ZERO_BEAT) === 0 ? normalizeBeat(beat) : addBeats(beat, offset);
  return compareBeats(shifted, ZERO_BEAT) < 0 ? null : shifted;
}

/** Instantiates a live chart note from a macro snapshot with a fresh id. */
function noteFromSnapshot(snap: MacroNoteSnapshot, beatOffset: Beat): JudgeLineNote | null {
  const startTime = shiftBeatNonNegative(snap.startTime, beatOffset);
  const endTime = shiftBeatNonNegative(snap.endTime, beatOffset);
  if (!startTime || !endTime) {
    return null;
  }
  const created: JudgeLineNote = {
    id: createChartObjectId(),
    type: snap.type,
    startTime,
    endTime: snap.type === 2 ? endTime : startTime,
    positionX: snap.positionX,
    above: snap.above ?? 1,
    isFake: snap.isFake ?? 0,
    speed: snap.speed ?? 1,
    size: snap.size ?? 1,
    yOffset: snap.yOffset ?? 0,
    visibleTime: snap.visibleTime ?? 999999,
    alpha: snap.alpha ?? 255,
    ...(snap.color ? { color: [...snap.color] } : {}),
    ...(snap.hitSound ? { hitSound: snap.hitSound } : {}),
  };
  for (const definition of extendFields.list()) {
    if (
      definition.objectKind === "note" &&
      SCRIPT_EXTEND_FIELD.test(definition.field) &&
      snap[definition.field] !== undefined
    ) {
      (created as Record<string, unknown>)[definition.field] = structuredClone(
        snap[definition.field],
      );
    }
  }
  return created;
}

/** Instantiates a live chart event from a macro snapshot with a fresh id. */
function eventFromSnapshot(snap: MacroEventSnapshot, beatOffset: Beat): JudgeLineEvent | null {
  const startTime = shiftBeatNonNegative(snap.startTime, beatOffset);
  const endTime = shiftBeatNonNegative(snap.endTime, beatOffset);
  if (!startTime || !endTime) {
    return null;
  }
  const created: JudgeLineEvent = {
    id: createChartObjectId(),
    startTime,
    endTime,
    start: structuredClone(snap.start) as JudgeLineEvent["start"],
    end: structuredClone(snap.end) as JudgeLineEvent["end"],
    easingType: snap.easingType ?? 1,
    easingLeft: snap.easingLeft ?? 0,
    easingRight: snap.easingRight ?? 1,
    bezier: snap.bezier ?? 0,
    bezierPoints: snap.bezierPoints ? [...snap.bezierPoints] : [0, 0, 1, 1],
    linkgroup: snap.linkgroup ?? 0,
    ...(snap.inst !== undefined ? { inst: snap.inst } : {}),
    ...(snap.font !== undefined ? { font: snap.font } : {}),
  };
  for (const definition of extendFields.list()) {
    if (
      definition.objectKind === "event" &&
      SCRIPT_EXTEND_FIELD.test(definition.field) &&
      snap[definition.field] !== undefined
    ) {
      (created as Record<string, unknown>)[definition.field] = structuredClone(
        snap[definition.field],
      );
    }
  }
  return created;
}

/** Ensures a validated mutable event track array exists on `line` at `layerIndex` and `eventType`. */
function ensureReplayEventTrack(
  line: JudgeLine,
  layerIndex: number,
  eventType: string,
): JudgeLineEvent[] | null {
  if (layerIndex === -1) {
    if (!EXTENDED_EVENT_TYPE_SET.has(eventType)) {
      return null;
    }
    line.extended ??= {};
    const container = line.extended as Record<string, JudgeLineEvent[] | undefined>;
    container[eventType] ??= [];
    return container[eventType] as JudgeLineEvent[];
  }
  if (
    !Number.isInteger(layerIndex) ||
    layerIndex < 0 ||
    layerIndex >= MAX_BASE_EVENT_LAYERS ||
    !BASE_EVENT_TYPE_SET.has(eventType)
  ) {
    return null;
  }
  line.eventLayers ??= [];
  while (line.eventLayers.length <= layerIndex) {
    line.eventLayers.push({});
  }
  line.eventLayers[layerIndex] ??= {};
  const layer = line.eventLayers[layerIndex] as Record<string, JudgeLineEvent[] | undefined>;
  layer[eventType] ??= [];
  return layer[eventType] as JudgeLineEvent[];
}

interface ReplayContext {
  chart: Chart;
  readonly beatOffset: Beat;
  readonly targetLineIndex?: number;
  readonly eventLayer: number;
  readonly affectedIds: Set<ChartObjectId>;
  selectedNoteIdsByLine: Map<number, Set<ChartObjectId>>;
  selectedEventIdsByTrack: Map<string, Set<ChartObjectId>>;
}

/** Rebuilds the planner input from the replay chart and the replay selection IDs. */
function selectionSnapshotForReplay(ctx: ReplayContext): SelectionSnapshot {
  const notes: SelectionSnapshot["notes"] = [];
  for (const [lineIndex, selectedIds] of ctx.selectedNoteIdsByLine) {
    const line = ctx.chart.judgeLineList?.[lineIndex];
    for (const [index, note] of (line?.notes ?? []).entries()) {
      if (isChartObjectId(note.id) && selectedIds.has(note.id)) {
        notes.push({ lineIndex, index, note });
      }
    }
  }

  const events: SelectionSnapshot["events"] = [];
  for (const [trackKey, selectedIds] of ctx.selectedEventIdsByTrack) {
    const [lineText, layerText, ...typeParts] = trackKey.split(":");
    const lineIndex = Number(lineText);
    const layerIndex = Number(layerText);
    const type = typeParts.join(":");
    const line = ctx.chart.judgeLineList?.[lineIndex];
    const layer = layerIndex < 0 ? line?.extended : line?.eventLayers?.[layerIndex];
    const list = (layer as Record<string, readonly JudgeLineEvent[] | undefined> | undefined)?.[
      type
    ];
    for (const [index, event] of (list ?? []).entries()) {
      if (isChartObjectId(event.id) && selectedIds.has(event.id)) {
        events.push({ type, index, lineIndex, event });
      }
    }
  }
  const firstLine = notes[0]?.lineIndex ?? events[0]?.lineIndex ?? 0;
  return {
    chart: ctx.chart,
    lineIndex: ctx.targetLineIndex ?? firstLine,
    eventLayer: ctx.eventLayer,
    focus: notes.length > 0 ? "notes" : "events",
    notes,
    events,
  };
}

/** Replaces replay selection IDs with the result selection produced by a batch planner. */
function updateReplaySelectionFromBatch(
  ctx: ReplayContext,
  result: {
    chart: Chart;
    lineIndex: number;
    eventLayer: number;
    selection: Set<number>;
    eventSelection: Set<string>;
    multiLineSelection?: Map<number, Iterable<number>>;
    multiEventSelection?: Map<number, Iterable<string>>;
  },
): void {
  ctx.selectedNoteIdsByLine.clear();
  ctx.selectedEventIdsByTrack.clear();
  const noteEntries = new Map<number, Set<number>>();
  for (const [lineIndex, indices] of result.multiLineSelection ?? []) {
    noteEntries.set(lineIndex, new Set(indices));
  }
  if (result.selection.size > 0) {
    noteEntries.set(result.lineIndex, new Set(result.selection));
  }
  for (const [lineIndex, indices] of noteEntries) {
    const notes = result.chart.judgeLineList?.[lineIndex]?.notes ?? [];
    const ids = new Set<ChartObjectId>();
    for (const index of indices) {
      const id = notes[index]?.id;
      if (isChartObjectId(id)) {
        ids.add(id);
      }
    }
    if (ids.size > 0) {
      ctx.selectedNoteIdsByLine.set(lineIndex, ids);
    }
  }
  const eventEntries = new Map<number, Set<string>>();
  for (const [lineIndex, keys] of result.multiEventSelection ?? []) {
    eventEntries.set(lineIndex, new Set(keys));
  }
  if (result.eventSelection.size > 0) {
    eventEntries.set(result.lineIndex, new Set(result.eventSelection));
  }
  for (const [lineIndex, keys] of eventEntries) {
    for (const key of keys) {
      const parsed = parseEventKey(String(key));
      if (!parsed) {
        continue;
      }
      const layerIndex = (EXTENDED_TYPES as readonly string[]).includes(parsed.type)
        ? -1
        : result.eventLayer;
      const line = result.chart.judgeLineList?.[lineIndex];
      const layer = layerIndex < 0 ? line?.extended : line?.eventLayers?.[layerIndex];
      const event = (layer as Record<string, readonly JudgeLineEvent[] | undefined> | undefined)?.[
        parsed.type
      ]?.[parsed.index];
      if (!event || !isChartObjectId(event.id)) {
        continue;
      }
      const trackKey = `${lineIndex}:${layerIndex}:${parsed.type}`;
      const ids = ctx.selectedEventIdsByTrack.get(trackKey) ?? new Set<ChartObjectId>();
      ids.add(event.id);
      ctx.selectedEventIdsByTrack.set(trackKey, ids);
    }
  }
}

/** Resolves the note indices on `line` targeted by a note mutation payload. */
function resolveNoteIndices(
  ctx: ReplayContext,
  lineIndex: number,
  notes: readonly JudgeLineNote[],
  targets: readonly MacroNoteMatcher[] | undefined,
  scope: "selection" | "explicit" | undefined,
): number[] {
  const selectedIds = ctx.selectedNoteIdsByLine.get(lineIndex);
  const fromSelection = (): number[] => {
    if (!selectedIds || selectedIds.size === 0) {
      return [];
    }
    const indices: number[] = [];
    notes.forEach((note, index) => {
      if (isChartObjectId(note.id) && selectedIds.has(note.id)) {
        indices.push(index);
      }
    });
    return indices;
  };
  const fromTargets = (): number[] => {
    if (!targets || targets.length === 0) {
      return [];
    }
    const matched = new Set<number>();
    for (const matcher of targets) {
      const shiftedStart = matcher.startTime
        ? shiftBeatNonNegative(matcher.startTime, ctx.beatOffset)
        : null;
      const findMatch = (expectedStart: MacroBeat | null): number =>
        notes.findIndex((note, index) => {
          if (matched.has(index)) {
            return false;
          }
          if (matcher.type !== undefined && note.type !== matcher.type) {
            return false;
          }
          if (
            matcher.positionX !== undefined &&
            Math.abs(Number(note.positionX ?? 0) - matcher.positionX) > EPSILON
          ) {
            return false;
          }
          if (expectedStart && compareBeats(note.startTime, expectedStart) !== 0) {
            return false;
          }
          return true;
        });
      const hasStructuralCriteria =
        matcher.startTime !== undefined ||
        matcher.positionX !== undefined ||
        matcher.type !== undefined;
      let hit = shiftedStart ? findMatch(shiftedStart) : -1;
      if (hit < 0 && matcher.startTime) {
        hit = findMatch(matcher.startTime);
      }
      if (hit < 0 && !matcher.startTime && hasStructuralCriteria) {
        hit = findMatch(null);
      }
      // Never fall back blindly to a recorded array index when structural criteria
      // failed to match — doing so would corrupt an unrelated note on another chart.
      if (
        hit < 0 &&
        !hasStructuralCriteria &&
        matcher.index !== undefined &&
        matcher.index >= 0 &&
        matcher.index < notes.length &&
        !matched.has(matcher.index)
      ) {
        hit = matcher.index;
      }
      if (hit >= 0) {
        matched.add(hit);
      }
    }
    return [...matched].sort((left, right) => left - right);
  };

  if (scope === "selection") {
    const sel = fromSelection();
    return sel.length > 0 ? sel : fromTargets();
  }
  if (targets && targets.length > 0) {
    return fromTargets();
  }
  return fromSelection();
}

/** Resolves the event indices on a track targeted by an event mutation payload. */
function resolveEventIndices(
  ctx: ReplayContext,
  trackKey: string,
  events: readonly JudgeLineEvent[],
  targets: readonly MacroEventMatcher[] | undefined,
  scope: "selection" | "explicit" | undefined,
): number[] {
  const selectedIds = ctx.selectedEventIdsByTrack.get(trackKey);
  const fromSelection = (): number[] => {
    if (!selectedIds || selectedIds.size === 0) {
      return [];
    }
    const indices: number[] = [];
    events.forEach((event, index) => {
      if (isChartObjectId(event.id) && selectedIds.has(event.id)) {
        indices.push(index);
      }
    });
    return indices;
  };
  const fromTargets = (): number[] => {
    if (!targets || targets.length === 0) {
      return [];
    }
    const matched = new Set<number>();
    for (const matcher of targets) {
      const shiftedStart = matcher.startTime
        ? shiftBeatNonNegative(matcher.startTime, ctx.beatOffset)
        : null;
      const shiftedEnd = matcher.endTime
        ? shiftBeatNonNegative(matcher.endTime, ctx.beatOffset)
        : null;
      const findMatch = (start: MacroBeat | null, end: MacroBeat | null): number =>
        events.findIndex((event, index) => {
          if (matched.has(index)) {
            return false;
          }
          if (start && compareBeats(event.startTime, start) !== 0) {
            return false;
          }
          if (end && compareBeats(event.endTime, end) !== 0) {
            return false;
          }
          return true;
        });
      const hasStructuralCriteria =
        matcher.startTime !== undefined || matcher.endTime !== undefined;
      let hit = shiftedStart || shiftedEnd ? findMatch(shiftedStart, shiftedEnd) : -1;
      if (hit < 0 && hasStructuralCriteria) {
        hit = findMatch(matcher.startTime ?? null, matcher.endTime ?? null);
      }
      // Never fall back blindly to a recorded array index when structural criteria
      // failed to match — doing so would corrupt an unrelated event on another chart.
      if (
        hit < 0 &&
        !hasStructuralCriteria &&
        matcher.index !== undefined &&
        matcher.index >= 0 &&
        matcher.index < events.length &&
        !matched.has(matcher.index)
      ) {
        hit = matcher.index;
      }
      if (hit >= 0) {
        matched.add(hit);
      }
    }
    return [...matched].sort((left, right) => left - right);
  };

  if (scope === "selection") {
    const sel = fromSelection();
    return sel.length > 0 ? sel : fromTargets();
  }
  if (targets && targets.length > 0) {
    return fromTargets();
  }
  return fromSelection();
}

/** Applies one `MacroNotePatch` onto a cloned note, honoring `beatOffset`. */
function applyNotePatch(
  note: JudgeLineNote,
  patch: MacroNotePatch,
  beatOffset: Beat,
): JudgeLineNote | null {
  const next: JudgeLineNote = { ...note };
  if (patch.type !== undefined) {
    next.type = patch.type;
  }
  if (patch.startTime !== undefined) {
    const shifted = shiftBeatNonNegative(patch.startTime, beatOffset);
    if (!shifted) {
      return null;
    }
    next.startTime = shifted;
  }
  if (patch.endTime !== undefined) {
    const shifted = shiftBeatNonNegative(patch.endTime, beatOffset);
    if (!shifted) {
      return null;
    }
    next.endTime = shifted;
  } else if (patch.type !== undefined && patch.type !== 2) {
    next.endTime = [...next.startTime];
  }
  for (const field of [
    "positionX",
    "above",
    "isFake",
    "speed",
    "size",
    "yOffset",
    "visibleTime",
    "alpha",
  ] as const) {
    if (patch[field] !== undefined) {
      next[field] = patch[field];
    }
  }
  if (patch.color !== undefined) {
    next.color = [...patch.color];
  }
  if (patch.hitSound !== undefined) {
    next.hitSound = patch.hitSound;
  }
  for (const definition of extendFields.list()) {
    if (
      definition.objectKind === "note" &&
      SCRIPT_EXTEND_FIELD.test(definition.field) &&
      patch[definition.field] !== undefined
    ) {
      (next as Record<string, unknown>)[definition.field] = structuredClone(
        patch[definition.field],
      );
    }
  }
  return next;
}

/** Applies one `MacroEventPatch` onto a cloned event, honoring `beatOffset`. */
function applyEventPatch(
  event: JudgeLineEvent,
  patch: MacroEventPatch,
  beatOffset: Beat,
): JudgeLineEvent | null {
  const next: JudgeLineEvent = { ...event };
  if (patch.startTime !== undefined) {
    const shifted = shiftBeatNonNegative(patch.startTime, beatOffset);
    if (!shifted) {
      return null;
    }
    next.startTime = shifted;
  }
  if (patch.endTime !== undefined) {
    const shifted = shiftBeatNonNegative(patch.endTime, beatOffset);
    if (!shifted) {
      return null;
    }
    next.endTime = shifted;
  }
  if (patch.start !== undefined) {
    next.start = structuredClone(patch.start) as JudgeLineEvent["start"];
  }
  if (patch.end !== undefined) {
    next.end = structuredClone(patch.end) as JudgeLineEvent["end"];
  }
  for (const field of [
    "easingType",
    "easingLeft",
    "easingRight",
    "bezier",
    "linkgroup",
    "inst",
    "font",
  ] as const) {
    if (patch[field] !== undefined) {
      (next as Record<string, unknown>)[field] = patch[field];
    }
  }
  if (patch.bezierPoints !== undefined) {
    next.bezierPoints = [...patch.bezierPoints];
  }
  for (const definition of extendFields.list()) {
    if (
      definition.objectKind === "event" &&
      SCRIPT_EXTEND_FIELD.test(definition.field) &&
      patch[definition.field] !== undefined
    ) {
      (next as Record<string, unknown>)[definition.field] = structuredClone(
        patch[definition.field],
      );
    }
  }
  return next;
}

/** Applies one replayable payload onto the mutable replay chart context. */
function applyPayloadToReplay(
  ctx: ReplayContext,
  payload: MacroActionPayload,
): { applied: boolean; error?: string } {
  const lines = (ctx.chart.judgeLineList ??= []);
  const resolveLine = (index: number): number => ctx.targetLineIndex ?? index;

  switch (payload.kind) {
    case "notes.create": {
      const lineIndex = resolveLine(payload.lineIndex);
      const line = lines[lineIndex];
      if (!line || !lineAllowsNotes(line)) {
        return { applied: false };
      }
      const created: JudgeLineNote[] = [];
      for (const snap of payload.notes) {
        const note = noteFromSnapshot(snap, ctx.beatOffset);
        if (!note) {
          return { applied: false, error: "Replay beat offset produced a negative note beat" };
        }
        created.push(note);
      }
      line.notes = [...(line.notes ?? []), ...created];
      line.numOfNotes = countScoringNotes(line.notes);
      const createdIds = new Set<ChartObjectId>();
      for (const note of created) {
        if (isChartObjectId(note.id)) {
          ctx.affectedIds.add(note.id);
          createdIds.add(note.id);
        }
      }
      ctx.selectedNoteIdsByLine.set(lineIndex, createdIds);
      return { applied: created.length > 0 };
    }

    case "notes.delete": {
      const lineIndex = resolveLine(payload.lineIndex);
      const line = lines[lineIndex];
      if (!line || !line.notes?.length) {
        return { applied: false };
      }
      const indices = resolveNoteIndices(
        ctx,
        lineIndex,
        line.notes,
        payload.targets,
        payload.scope,
      );
      if (indices.length === 0) {
        return { applied: false };
      }
      const removeSet = new Set(indices);
      for (const index of indices) {
        const id = line.notes[index]?.id;
        if (isChartObjectId(id)) {
          ctx.affectedIds.add(id);
        }
      }
      line.notes = line.notes.filter((_, index) => !removeSet.has(index));
      line.numOfNotes = countScoringNotes(line.notes);
      ctx.selectedNoteIdsByLine.delete(lineIndex);
      return { applied: true };
    }

    case "notes.update": {
      const lineIndex = resolveLine(payload.lineIndex);
      const line = lines[lineIndex];
      if (!line || !line.notes?.length) {
        return { applied: false };
      }
      const indices = resolveNoteIndices(
        ctx,
        lineIndex,
        line.notes,
        payload.targets,
        payload.scope,
      );
      if (indices.length === 0) {
        return { applied: false };
      }
      for (const index of indices) {
        const updated = applyNotePatch(line.notes[index], payload.patch, ctx.beatOffset);
        if (!updated) {
          return { applied: false, error: "Replay beat offset produced a negative note beat" };
        }
        line.notes[index] = updated;
        if (isChartObjectId(updated.id)) {
          ctx.affectedIds.add(updated.id);
        }
      }
      line.numOfNotes = countScoringNotes(line.notes);
      return { applied: true };
    }

    case "notes.move": {
      const sourceIndex = resolveLine(payload.lineIndex);
      const sourceLine = lines[sourceIndex];
      if (!sourceLine || !sourceLine.notes?.length) {
        return { applied: false };
      }
      const indices = resolveNoteIndices(
        ctx,
        sourceIndex,
        sourceLine.notes,
        payload.targets,
        payload.scope,
      );
      if (indices.length === 0) {
        return { applied: false };
      }
      const lineDelta = payload.targetLineDelta ?? 0;
      const targetIndex = sourceIndex + lineDelta;
      if (targetIndex < 0 || targetIndex >= lines.length) {
        return {
          applied: false,
          error: `Macro move target line index ${targetIndex} is out of range`,
        };
      }
      const targetLine = lines[targetIndex];
      if (!targetLine || (targetIndex !== sourceIndex && !lineAllowsNotes(targetLine))) {
        return { applied: false };
      }
      const movedNotes: { index: number; note: JudgeLineNote }[] = [];
      for (const index of indices) {
        const existing = sourceLine.notes[index];
        const nextStart = addBeats(existing.startTime, payload.deltaBeat);
        const nextEnd = addBeats(existing.endTime, payload.deltaBeat);
        if (compareBeats(nextStart, ZERO_BEAT) < 0 || compareBeats(nextEnd, ZERO_BEAT) < 0) {
          return { applied: false, error: "Macro move produced a negative note beat" };
        }
        const moved: JudgeLineNote = {
          ...existing,
          startTime: nextStart,
          endTime: nextEnd,
          positionX: Number(existing.positionX ?? 0) + payload.deltaX,
        };
        movedNotes.push({ index, note: moved });
        if (isChartObjectId(moved.id)) {
          ctx.affectedIds.add(moved.id);
        }
      }
      if (targetIndex === sourceIndex) {
        for (const entry of movedNotes) {
          sourceLine.notes[entry.index] = entry.note;
        }
      } else {
        const removeSet = new Set(indices);
        sourceLine.notes = sourceLine.notes.filter((_, index) => !removeSet.has(index));
        sourceLine.numOfNotes = countScoringNotes(sourceLine.notes);
        targetLine.notes = [...(targetLine.notes ?? []), ...movedNotes.map((entry) => entry.note)];
        targetLine.numOfNotes = countScoringNotes(targetLine.notes);
        const movedIds = new Set(
          movedNotes
            .map((entry) => entry.note.id)
            .filter((id): id is ChartObjectId => isChartObjectId(id)),
        );
        ctx.selectedNoteIdsByLine.delete(sourceIndex);
        ctx.selectedNoteIdsByLine.set(targetIndex, movedIds);
      }
      return { applied: true };
    }

    case "notes.transform": {
      const lineIndex = resolveLine(payload.lineIndex ?? 0);
      const line = lines[lineIndex];
      if (!line || !line.notes?.length) {
        return { applied: false };
      }
      const indices = resolveNoteIndices(
        ctx,
        lineIndex,
        line.notes,
        payload.targets,
        payload.scope,
      );
      if (indices.length === 0) {
        return { applied: false };
      }
      for (const index of indices) {
        const note = { ...line.notes[index] };
        switch (payload.transform) {
          case "mirrorX":
            note.positionX = -Number(note.positionX ?? 0);
            break;
          case "flipAbove":
            note.above = Number(note.above ?? 1) === 1 ? 2 : 1;
            break;
          case "changeType":
            note.type = payload.value ?? 1;
            if (note.type !== 2) {
              note.endTime = [...note.startTime];
            }
            break;
          case "setSpeed":
            note.speed = payload.value ?? 1;
            break;
          case "setFake":
            note.isFake = payload.value ? 1 : 0;
            break;
        }
        line.notes[index] = note;
        if (isChartObjectId(note.id)) {
          ctx.affectedIds.add(note.id);
        }
      }
      line.numOfNotes = countScoringNotes(line.notes);
      return { applied: true };
    }

    case "events.create": {
      const lineIndex = resolveLine(payload.lineIndex);
      const line = lines[lineIndex];
      if (!line) {
        return { applied: false };
      }
      const track = ensureReplayEventTrack(line, payload.layerIndex, payload.eventType);
      if (!track) {
        return {
          applied: false,
          error: `Invalid event track "${payload.eventType}" or layer ${payload.layerIndex}`,
        };
      }
      const created: JudgeLineEvent[] = [];
      for (const snap of payload.events) {
        const event = eventFromSnapshot(snap, ctx.beatOffset);
        if (!event) {
          return { applied: false, error: "Replay beat offset produced a negative event beat" };
        }
        created.push(event);
      }
      track.push(...created);
      const createdIds = new Set<ChartObjectId>();
      for (const event of created) {
        if (isChartObjectId(event.id)) {
          ctx.affectedIds.add(event.id);
          createdIds.add(event.id);
        }
      }
      ctx.selectedEventIdsByTrack.set(
        `${lineIndex}:${payload.layerIndex}:${payload.eventType}`,
        createdIds,
      );
      return { applied: created.length > 0 };
    }

    case "events.delete": {
      const lineIndex = resolveLine(payload.lineIndex);
      const line = lines[lineIndex];
      if (!line) {
        return { applied: false };
      }
      const track = ensureReplayEventTrack(line, payload.layerIndex, payload.eventType);
      if (!track) {
        return {
          applied: false,
          error: `Invalid event track "${payload.eventType}" or layer ${payload.layerIndex}`,
        };
      }
      const trackKey = `${lineIndex}:${payload.layerIndex}:${payload.eventType}`;
      const indices = resolveEventIndices(ctx, trackKey, track, payload.targets, payload.scope);
      if (indices.length === 0) {
        return { applied: false };
      }
      for (const index of [...indices].sort((left, right) => right - left)) {
        const id = track[index]?.id;
        if (isChartObjectId(id)) {
          ctx.affectedIds.add(id);
        }
        track.splice(index, 1);
      }
      ctx.selectedEventIdsByTrack.delete(trackKey);
      return { applied: true };
    }

    case "events.update": {
      const lineIndex = resolveLine(payload.lineIndex);
      const line = lines[lineIndex];
      if (!line) {
        return { applied: false };
      }
      const track = ensureReplayEventTrack(line, payload.layerIndex, payload.eventType);
      if (!track) {
        return {
          applied: false,
          error: `Invalid event track "${payload.eventType}" or layer ${payload.layerIndex}`,
        };
      }
      const trackKey = `${lineIndex}:${payload.layerIndex}:${payload.eventType}`;
      const indices = resolveEventIndices(ctx, trackKey, track, payload.targets, payload.scope);
      if (indices.length === 0) {
        return { applied: false };
      }
      for (const index of indices) {
        const updated = applyEventPatch(track[index], payload.patch, ctx.beatOffset);
        if (!updated) {
          return { applied: false, error: "Replay beat offset produced a negative event beat" };
        }
        track[index] = updated;
        if (isChartObjectId(updated.id)) {
          ctx.affectedIds.add(updated.id);
        }
      }
      return { applied: true };
    }

    case "lines.create": {
      const created = createLine(payload.name);
      if (payload.props) {
        for (const [key, value] of Object.entries(payload.props)) {
          if (isWritableLineField(key)) {
            (created as Record<string, unknown>)[key] = structuredClone(value);
          }
        }
      }
      lines.push(created);
      if (isChartObjectId(created.id)) {
        ctx.affectedIds.add(created.id);
      }
      return { applied: true };
    }

    case "lines.delete": {
      const lineIndex = payload.lineIndex;
      if (lines.length <= 1 || lineIndex < 0 || lineIndex >= lines.length) {
        return { applied: false };
      }
      const removed = lines[lineIndex];
      if (isChartObjectId(removed?.id)) {
        ctx.affectedIds.add(removed.id);
      }
      const destinations = new Map<number, number>();
      let destination = 0;
      for (let index = 0; index < lines.length; index += 1) {
        if (index !== lineIndex) {
          destinations.set(index, destination);
          destination += 1;
        }
      }
      const nextLines = lines.flatMap((line, index) => {
        if (index === lineIndex) {
          return [];
        }
        const father = Number(line.father);
        if (
          line.father === undefined ||
          line.father === null ||
          !Number.isSafeInteger(father) ||
          father < 0
        ) {
          return [line];
        }
        const nextFather = father === lineIndex ? -1 : (destinations.get(father) ?? -1);
        return nextFather === father ? [line] : [{ ...line, father: nextFather }];
      });
      const remapped = remapShaderLines(
        ctx.chart,
        { ...ctx.chart, judgeLineList: nextLines },
        destinations,
      );
      ctx.chart = { ...ctx.chart, ...remapped, judgeLineList: remapped.judgeLineList ?? nextLines };
      return { applied: true };
    }

    case "lines.update": {
      const lineIndex = resolveLine(payload.lineIndex);
      const line = lines[lineIndex];
      if (!line) {
        return { applied: false };
      }
      for (const [key, value] of Object.entries(payload.patch)) {
        if (isWritableLineField(key)) {
          (line as Record<string, unknown>)[key] = structuredClone(value);
        }
      }
      if (isChartObjectId(line.id)) {
        ctx.affectedIds.add(line.id);
      }
      return { applied: true };
    }

    case "batch.edit": {
      const snapshot = selectionSnapshotForReplay(ctx);
      const values = structuredClone(payload.values) as BatchEditRecipe;
      const result = previewMultiEdit(snapshot, payload.object as MultiEditKind, {
        ...values,
        seed: freshRandomSeed(),
      });
      if (result.changes.length === 0) {
        return { applied: false };
      }
      ctx.chart = result.chart;
      for (const change of result.changes) {
        if (isChartObjectId(change.before.id)) {
          ctx.affectedIds.add(change.before.id);
        }
        if (isChartObjectId(change.after.id)) {
          ctx.affectedIds.add(change.after.id);
        }
      }
      updateReplaySelectionFromBatch(ctx, result);
      return { applied: true };
    }
    case "batch.clone": {
      const snapshot = selectionSnapshotForReplay(ctx);
      const result = previewEventClone(
        snapshot,
        structuredClone(payload.values) as CloneParameters,
        payload.division,
        freshRandomSeed(),
      ).result;
      if (result.changes.length === 0) {
        return { applied: false };
      }
      ctx.chart = result.chart;
      for (const change of result.changes) {
        if (isChartObjectId(change.before.id)) {
          ctx.affectedIds.add(change.before.id);
        }
        if (isChartObjectId(change.after.id)) {
          ctx.affectedIds.add(change.after.id);
        }
      }
      updateReplaySelectionFromBatch(ctx, result);
      return { applied: true };
    }

    case "transaction.batch": {
      let anyApplied = false;
      for (const subAction of payload.actions) {
        const subResult = applyPayloadToReplay(ctx, subAction);
        if (subResult.error) {
          return subResult;
        }
        if (subResult.applied) {
          anyApplied = true;
        }
      }
      return { applied: anyApplied };
    }
  }
}

/** Captures the target session's currently selected note and event object ids for replay. */
function initialReplaySelection(session: EditorSession): {
  notes: Map<number, Set<ChartObjectId>>;
  events: Map<string, Set<ChartObjectId>>;
} {
  const notes = new Map<number, Set<ChartObjectId>>();
  for (const entry of session.selectedNoteEntries()) {
    if (!isChartObjectId(entry.note.id)) {
      continue;
    }
    const set = notes.get(entry.lineIndex) ?? new Set<ChartObjectId>();
    set.add(entry.note.id);
    notes.set(entry.lineIndex, set);
  }
  const events = new Map<string, Set<ChartObjectId>>();
  const recordEventKey = (lineIndex: number, key: string): void => {
    const separator = key.lastIndexOf(":");
    if (separator <= 0) {
      return;
    }
    const eventType = key.slice(0, separator);
    const index = Number(key.slice(separator + 1));
    const isExtended = (EXTENDED_TYPES as readonly string[]).includes(eventType);
    const layerIndex = isExtended ? -1 : session.eventLayer;
    const line = session.chart.judgeLineList?.[lineIndex];
    const layer: LineEventLayer | null | undefined = isExtended
      ? line?.extended
      : line?.eventLayers?.[session.eventLayer];
    const list = (layer as Record<string, JudgeLineEvent[] | undefined> | undefined)?.[eventType];
    const id = list?.[index]?.id;
    if (!isChartObjectId(id)) {
      return;
    }
    const trackKey = `${lineIndex}:${layerIndex}:${eventType}`;
    const set = events.get(trackKey) ?? new Set<ChartObjectId>();
    set.add(id);
    events.set(trackKey, set);
  };
  if (session.multiLineActive && session.multiLineMode === "events") {
    for (const [lineIndex, keys] of session.multiEventSelection) {
      for (const key of keys) {
        recordEventKey(lineIndex, key);
      }
    }
  } else {
    for (const key of session.eventSelection) {
      recordEventKey(session.lineIndex, key);
    }
  }
  return { notes, events };
}

/**
 * Replays every replayable macro step onto `session` and commits the combined
 * chart change as one atomic undo entry.
 */
export function replayMacro(
  steps: readonly MacroRecorderStep[],
  session: EditorSession,
  options: ReplayMacroOptions = {},
): ReplayMacroResult {
  if (!session.editable) {
    return {
      ok: false,
      appliedSteps: 0,
      skippedSteps: steps.length,
      affectedCount: 0,
      reason: "Editor session is read-only",
    };
  }
  const beatOffset = resolveBeatOffset(options.beatOffset);
  if (
    options.targetLineIndex !== undefined &&
    (!Number.isInteger(options.targetLineIndex) ||
      options.targetLineIndex < 0 ||
      options.targetLineIndex >= (session.chart.judgeLineList?.length ?? 0))
  ) {
    return {
      ok: false,
      appliedSteps: 0,
      skippedSteps: steps.length,
      affectedCount: 0,
      reason: "Target line index is out of range",
    };
  }

  try {
    const initialSelection = initialReplaySelection(session);
    const ctx: ReplayContext = {
      chart: structuredClone(session.chart) as Chart,
      beatOffset,
      targetLineIndex: options.targetLineIndex,
      eventLayer: session.eventLayer,
      affectedIds: new Set(),
      selectedNoteIdsByLine: initialSelection.notes,
      selectedEventIdsByTrack: initialSelection.events,
    };

    let appliedSteps = 0;
    let skippedSteps = 0;
    const appliedPayloads: MacroActionPayload[] = [];
    for (const step of steps) {
      if (!step.replayable || !step.payload) {
        skippedSteps += 1;
        continue;
      }
      if (!isMacroActionPayload(step.payload)) {
        return {
          ok: false,
          appliedSteps: 0,
          skippedSteps: steps.length,
          affectedCount: 0,
          reason: "Macro step contains an invalid action payload",
        };
      }
      const outcome = applyPayloadToReplay(ctx, step.payload);
      if (outcome.error) {
        return {
          ok: false,
          appliedSteps: 0,
          skippedSteps: steps.length,
          affectedCount: 0,
          reason: outcome.error,
        };
      }
      if (outcome.applied) {
        appliedSteps += 1;
        appliedPayloads.push(step.payload);
      } else {
        skippedSteps += 1;
      }
    }

    if (appliedSteps === 0) {
      return {
        ok: false,
        appliedSteps: 0,
        skippedSteps,
        affectedCount: 0,
        reason: "No replayable steps matched the target chart",
      };
    }

    const normalizedChart = normalizeChartObjectIds(ctx.chart, undefined, session.chart);
    assertChart(normalizedChart);

    const beforeSelection = session.selectionState();
    const combinedMacro = combineMacroPayloads(appliedPayloads);
    const label = options.label ?? `Replay macro (${appliedSteps})`;
    const committed = session.commitChart(
      label,
      normalizedChart,
      beforeSelection,
      {
        affectedObjectIds: [...ctx.affectedIds],
        ...(combinedMacro ? { macro: combinedMacro } : {}),
      },
      { normalized: true },
    );
    if (!committed) {
      return {
        ok: false,
        appliedSteps: 0,
        skippedSteps: steps.length,
        affectedCount: 0,
        reason: "Chart commit was rejected",
      };
    }
    return {
      ok: true,
      appliedSteps,
      skippedSteps,
      affectedCount: Math.max(ctx.affectedIds.size, appliedSteps),
    };
  } catch (error) {
    return {
      ok: false,
      appliedSteps: 0,
      skippedSteps: steps.length,
      affectedCount: 0,
      reason: errorMessage(error),
    };
  }
}
