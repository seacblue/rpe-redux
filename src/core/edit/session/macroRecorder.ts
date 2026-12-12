/* eslint-disable max-lines -- recorder state, single-transaction replay, and declarative script conversion share one session module. */
/**
 * Macro recorder state, undo synchronization, draft isolation across charts,
 * single-transaction replay, and conversion to declarative workbench scripts.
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
  beatValue,
  compareBeats,
  fromNumber,
  normalizeBeat,
  type Beat,
} from "../../global/chart/timing/beat.ts";
import { remapShaderLines } from "../../global/chart/shader/shaderEvents.ts";
import type {
  ExtensionScriptStep,
  StepAssignmentValue,
  StepSchemaField,
} from "../../extensions/steps.ts";
import type { EditorSession } from "./session.ts";
import type { HistoryCommand, HistoryEntrySummary } from "./history.ts";
import {
  combineMacroPayloads,
  countMacroPayloadAffected,
  inferMacroPayloadFromChartDiff,
  isMacroActionPayload,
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

/** Options controlling declarative script generation from recorded macro steps. */
export interface MacroToScriptOptions {
  readonly beatOffset?: number | MacroBeat;
  readonly targetLineIndex?: number;
}

/** Diagnostic entry describing one recorded step that could not convert to script steps. */
export interface MacroToScriptSkipped {
  readonly historyId: number;
  readonly label: string;
  readonly reason: string;
}

/** Output of converting recorded macro steps into declarative workbench steps. */
export interface MacroToScriptResult {
  readonly steps: readonly ExtensionScriptStep[];
  readonly convertedCount: number;
  readonly skipped: readonly MacroToScriptSkipped[];
}

interface MacroDraft {
  readonly startedAt: number | null;
  readonly steps: readonly MacroRecorderStep[];
}

const ZERO_BEAT: Beat = [0, 0, 1];
const EPSILON = 1e-6;
const MAX_DOCUMENT_KEY_DRAFTS = 32;
const EMPTY_STEPS: readonly MacroRecorderStep[] = Object.freeze([]);
const SAFE_EVENT_ASSIGN_FIELDS = [
  "startTime",
  "endTime",
  "easingType",
  "easingLeft",
  "easingRight",
  "linkgroup",
] as const;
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
]);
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
          ? inferMacroPayloadFromChartDiff(command.before, command.after, command.beforeSelection)
          : undefined;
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
    const combined = [...retainedSteps, ...additions];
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
  return {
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
}

/** Instantiates a live chart event from a macro snapshot with a fresh id. */
function eventFromSnapshot(snap: MacroEventSnapshot, beatOffset: Beat): JudgeLineEvent | null {
  const startTime = shiftBeatNonNegative(snap.startTime, beatOffset);
  const endTime = shiftBeatNonNegative(snap.endTime, beatOffset);
  if (!startTime || !endTime) {
    return null;
  }
  return {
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
  readonly affectedIds: Set<ChartObjectId>;
  selectedNoteIdsByLine: Map<number, Set<ChartObjectId>>;
  selectedEventIdsByTrack: Map<string, Set<ChartObjectId>>;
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
      if (!line) {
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
      if (!targetLine) {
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
          if (WRITABLE_LINE_SCRIPT_FIELDS.has(key)) {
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
        if (WRITABLE_LINE_SCRIPT_FIELDS.has(key)) {
          (line as Record<string, unknown>)[key] = structuredClone(value);
        }
      }
      if (isChartObjectId(line.id)) {
        ctx.affectedIds.add(line.id);
      }
      return { applied: true };
    }

    case "bpm.replace": {
      ctx.chart.BPMList = payload.bpmList
        .map((entry) => ({
          startTime: normalizeBeat(entry.startTime),
          bpm: entry.bpm,
        }))
        .sort((left, right) => beatValue(left.startTime) - beatValue(right.startTime));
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
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

// --------------------------------------------------- declarative script export

/** Formats RGB or RGBA channel arrays into the hex string accepted by script schemas. */
function channelsToHex(channels: readonly number[], includeAlpha = false): string {
  const count = includeAlpha && channels.length >= 4 ? 4 : 3;
  const parts = channels.slice(0, count).map((channel) =>
    Math.max(0, Math.min(255, Math.round(channel)))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${parts.join("")}`;
}

/** Builds a `chart.lines[lineIndex]` expression resolving to a line entity id. */
function chartLineIdExpr(lineIndex: number): StepAssignmentValue {
  return {
    kind: "index",
    receiver: { kind: "member", receiver: { kind: "chart" }, name: "lines" },
    index: lineIndex,
  };
}

/** Builds a `selection.<family>` collection expression for `forEach` loops. */
function selectionCollectionExpr(family: "lines" | "notes" | "events"): StepAssignmentValue {
  return { kind: "member", receiver: { kind: "selection" }, name: family };
}

/** Builds a beat triple shifted by `beatOffset` (clamped at zero if negative). */
function scriptBeat(beat: MacroBeat, beatOffset: Beat): [number, number, number] {
  const shifted =
    compareBeats(beatOffset, ZERO_BEAT) === 0 ? normalizeBeat(beat) : addBeats(beat, beatOffset);
  return compareBeats(shifted, ZERO_BEAT) < 0 ? [0, 0, 1] : shifted;
}

/** Converts one note snapshot into validated `create` schema fields. */
function noteCreateFields(
  lineIndex: number,
  note: MacroNoteSnapshot,
  beatOffset: Beat,
): StepSchemaField[] {
  const fields: StepSchemaField[] = [
    { field: "lineId", value: chartLineIdExpr(lineIndex) },
    { field: "type", value: note.type },
    { field: "startTime", value: scriptBeat(note.startTime, beatOffset) },
    {
      field: "endTime",
      value: scriptBeat(note.type === 2 ? note.endTime : note.startTime, beatOffset),
    },
    { field: "positionX", value: note.positionX },
  ];
  if (note.above !== undefined) {
    fields.push({ field: "above", value: note.above });
  }
  if (note.isFake !== undefined) {
    fields.push({ field: "isFake", value: note.isFake ? 1 : 0 });
  }
  for (const field of ["speed", "size", "yOffset", "visibleTime", "alpha"] as const) {
    if (note[field] !== undefined) {
      fields.push({ field, value: note[field] as number });
    }
  }
  if (note.color && note.color.length >= 3) {
    fields.push({ field: "color", value: channelsToHex(note.color, note.color.length >= 4) });
  }
  return fields;
}

/** Converts a judge-line field value into a script expression if supported by `LINE_PROPERTIES`. */
function lineFieldValue(key: string, value: unknown): StepAssignmentValue | undefined {
  if (!WRITABLE_LINE_SCRIPT_FIELDS.has(key)) {
    return undefined;
  }
  if (key === "anchor") {
    if (Array.isArray(value) && value.every((entry) => typeof entry === "number")) {
      return { kind: "numberList", items: [...value] } as unknown as StepAssignmentValue;
    }
    return undefined;
  }
  if (key === "rotateWithFather" || key === "isGif") {
    return typeof value === "boolean" ? value : Boolean(value);
  }
  if (key === "Name" || key === "Texture" || key === "attachUI") {
    return typeof value === "string" ? value : undefined;
  }
  if (key === "Group" || key === "father") {
    return typeof value === "number" || typeof value === "string" ? value : undefined;
  }
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Converts replayable macro steps into validated `ExtensionScriptStep[]` ready
 * for `programFromSteps` + `compileProgram` + `runProgram`.
 */
export function macroStepsToDeclarativeScript(
  steps: readonly MacroRecorderStep[],
  options: MacroToScriptOptions = {},
): MacroToScriptResult {
  const beatOffset = resolveBeatOffset(options.beatOffset);
  const output: ExtensionScriptStep[] = [];
  const skipped: MacroToScriptSkipped[] = [];
  let convertedCount = 0;
  let bindingCounter = 1;
  const nextBinding = (prefix: string): string => `${prefix}${bindingCounter++}`;

  const convertPayload = (
    step: MacroRecorderStep,
    payload: MacroActionPayload,
  ): { converted: boolean } => {
    const resolveLine = (index: number): number => options.targetLineIndex ?? index;
    switch (payload.kind) {
      case "notes.create": {
        const lineIndex = resolveLine(payload.lineIndex);
        for (const note of payload.notes) {
          output.push({
            op: "create",
            object: "notes",
            binding: nextBinding("macroNote"),
            fields: noteCreateFields(lineIndex, note, beatOffset),
          });
        }
        return { converted: payload.notes.length > 0 };
      }

      case "notes.delete": {
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("notes"),
          binding: "note",
          steps: [
            {
              op: "delete",
              object: "notes",
              id: { kind: "member", receiver: { kind: "identifier", name: "note" }, name: "id" },
            },
          ],
        });
        return { converted: true };
      }

      case "notes.update": {
        const assigns: ExtensionScriptStep[] = [];
        const noteId: StepAssignmentValue = { kind: "identifier", name: "note" };
        for (const field of [
          "positionX",
          "above",
          "type",
          "isFake",
          "speed",
          "size",
          "yOffset",
          "visibleTime",
          "alpha",
        ] as const) {
          const value = payload.patch[field];
          if (value !== undefined) {
            assigns.push({
              op: "assign",
              target: { kind: "member", receiver: noteId, name: field },
              value: field === "isFake" ? (value ? 1 : 0) : value,
            });
          }
        }
        if (payload.patch.color && payload.patch.color.length >= 3) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: noteId, name: "color" },
            value: channelsToHex(payload.patch.color, payload.patch.color.length >= 4),
          });
        }
        if (payload.patch.startTime) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: noteId, name: "startTime" },
            value: scriptBeat(payload.patch.startTime, beatOffset),
          });
        }
        if (payload.patch.endTime) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: noteId, name: "endTime" },
            value: scriptBeat(payload.patch.endTime, beatOffset),
          });
        }
        if (assigns.length === 0) {
          skipped.push({
            historyId: step.historyId,
            label: step.label,
            reason: "No script-assignable fields in note update patch",
          });
          return { converted: false };
        }
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("notes"),
          binding: "note",
          steps: assigns,
        });
        return { converted: true };
      }

      case "notes.move": {
        const assigns: ExtensionScriptStep[] = [];
        const noteRef: StepAssignmentValue = { kind: "identifier", name: "note" };
        if (Math.abs(payload.deltaX) > EPSILON) {
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: noteRef, name: "positionX" },
            value: {
              kind: "binary",
              operator: "add",
              left: { kind: "member", receiver: noteRef, name: "positionX" },
              right: payload.deltaX,
            },
          });
        }
        const beatCmp = compareBeats(payload.deltaBeat, ZERO_BEAT);
        if (beatCmp !== 0) {
          const delta = normalizeBeat(payload.deltaBeat);
          const timeFields =
            beatCmp > 0 ? (["endTime", "startTime"] as const) : (["startTime", "endTime"] as const);
          for (const field of timeFields) {
            assigns.push({
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: field },
              value: {
                kind: "binary",
                operator: "add",
                left: { kind: "member", receiver: noteRef, name: field },
                right: delta,
              },
            });
          }
        }
        if (assigns.length === 0) {
          skipped.push({
            historyId: step.historyId,
            label: step.label,
            reason: "Cross-line note moves without beat/X delta are not supported in scripts",
          });
          return { converted: false };
        }
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("notes"),
          binding: "note",
          steps: assigns,
        });
        return { converted: true };
      }

      case "notes.transform": {
        const noteRef: StepAssignmentValue = { kind: "identifier", name: "note" };
        let bodyStep: ExtensionScriptStep;
        switch (payload.transform) {
          case "mirrorX":
            bodyStep = {
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: "positionX" },
              value: {
                kind: "unary",
                operator: "negate",
                value: { kind: "member", receiver: noteRef, name: "positionX" },
              },
            };
            break;
          case "flipAbove":
            bodyStep = {
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: "above" },
              value: {
                kind: "conditional",
                condition: {
                  kind: "binary",
                  operator: "equal",
                  left: { kind: "member", receiver: noteRef, name: "above" },
                  right: 1,
                },
                whenTrue: 2,
                whenFalse: 1,
              },
            };
            break;
          case "changeType":
            bodyStep = {
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: "type" },
              value: payload.value ?? 1,
            };
            break;
          case "setSpeed":
            bodyStep = {
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: "speed" },
              value: payload.value ?? 1,
            };
            break;
          case "setFake":
            bodyStep = {
              op: "assign",
              target: { kind: "member", receiver: noteRef, name: "isFake" },
              value: payload.value ? 1 : 0,
            };
            break;
        }
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("notes"),
          binding: "note",
          steps: [bodyStep],
        });
        return { converted: true };
      }

      case "events.create": {
        const lineIndex = resolveLine(payload.lineIndex);
        const isExtended =
          payload.layerIndex < 0 ||
          (EXTENDED_TYPES as readonly string[]).includes(payload.eventType);
        let createdAny = false;
        for (const event of payload.events) {
          const fields: StepSchemaField[] = [
            { field: "lineId", value: chartLineIdExpr(lineIndex) },
            { field: "eventType", value: payload.eventType },
            ...(!isExtended ? [{ field: "layer", value: payload.layerIndex }] : []),
            { field: "startTime", value: scriptBeat(event.startTime, beatOffset) },
            { field: "endTime", value: scriptBeat(event.endTime, beatOffset) },
          ];
          if (payload.eventType === "colorEvents") {
            if (Array.isArray(event.start) && event.start.length >= 3) {
              fields.push({ field: "startValue", value: channelsToHex(event.start) });
            }
            if (Array.isArray(event.end) && event.end.length >= 3) {
              fields.push({ field: "endValue", value: channelsToHex(event.end) });
            }
          } else if (typeof event.start === "number" && typeof event.end === "number") {
            fields.push({ field: "startValue", value: event.start });
            fields.push({ field: "endValue", value: event.end });
          } else {
            skipped.push({
              historyId: step.historyId,
              label: step.label,
              reason: `Event track "${payload.eventType}" values are not supported by script create`,
            });
            continue;
          }
          for (const field of ["easingType", "easingLeft", "easingRight", "linkgroup"] as const) {
            if (event[field] !== undefined) {
              fields.push({ field, value: event[field] as number });
            }
          }
          output.push({
            op: "create",
            object: "events",
            binding: nextBinding("macroEvent"),
            fields,
          });
          createdAny = true;
        }
        return { converted: createdAny };
      }

      case "events.delete": {
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("events"),
          binding: "event",
          steps: [
            {
              op: "delete",
              object: "events",
              id: { kind: "member", receiver: { kind: "identifier", name: "event" }, name: "id" },
            },
          ],
        });
        return { converted: true };
      }

      case "events.update": {
        const eventRef: StepAssignmentValue = { kind: "identifier", name: "event" };
        const assigns: ExtensionScriptStep[] = [];
        for (const field of SAFE_EVENT_ASSIGN_FIELDS) {
          const value = payload.patch[field];
          if (value === undefined) {
            continue;
          }
          assigns.push({
            op: "assign",
            target: { kind: "member", receiver: eventRef, name: field },
            value:
              field === "startTime" || field === "endTime"
                ? scriptBeat(value as MacroBeat, beatOffset)
                : (value as number),
          });
        }
        const unsupportedKeys = Object.keys(payload.patch).filter(
          (key) => !(SAFE_EVENT_ASSIGN_FIELDS as readonly string[]).includes(key),
        );
        if (assigns.length === 0) {
          skipped.push({
            historyId: step.historyId,
            label: step.label,
            reason: `Unsupported event update fields in declarative scripts: ${unsupportedKeys.join(", ") || "none"}`,
          });
          return { converted: false };
        }
        if (unsupportedKeys.length > 0) {
          skipped.push({
            historyId: step.historyId,
            label: step.label,
            reason: `Omitted unsupported event fields: ${unsupportedKeys.join(", ")}`,
          });
        }
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("events"),
          binding: "event",
          steps: assigns,
        });
        return { converted: true };
      }

      case "lines.create": {
        const fields: StepSchemaField[] = [{ field: "Name", value: payload.name }];
        if (payload.props) {
          for (const [key, value] of Object.entries(payload.props)) {
            const converted = lineFieldValue(key, value);
            if (converted !== undefined) {
              fields.push({ field: key, value: converted });
            }
          }
        }
        output.push({
          op: "create",
          object: "lines",
          binding: nextBinding("macroLine"),
          fields,
        });
        return { converted: true };
      }

      case "lines.delete": {
        output.push({
          op: "forEach",
          source: selectionCollectionExpr("lines"),
          binding: "line",
          steps: [
            {
              op: "delete",
              object: "lines",
              id: { kind: "member", receiver: { kind: "identifier", name: "line" }, name: "id" },
            },
          ],
        });
        return { converted: true };
      }

      case "lines.update": {
        const lineIndex = resolveLine(payload.lineIndex);
        const lineRef = chartLineIdExpr(lineIndex);
        let emitted = false;
        for (const [key, value] of Object.entries(payload.patch)) {
          const converted = lineFieldValue(key, value);
          if (converted !== undefined) {
            output.push({
              op: "assign",
              target: { kind: "member", receiver: lineRef, name: key },
              value: converted,
            });
            emitted = true;
          }
        }
        if (!emitted) {
          skipped.push({
            historyId: step.historyId,
            label: step.label,
            reason: "No script-assignable judge line fields in patch",
          });
          return { converted: false };
        }
        return { converted: true };
      }

      case "bpm.replace":
        skipped.push({
          historyId: step.historyId,
          label: step.label,
          reason: "BPM list replacement is not supported in declarative scripts",
        });
        return { converted: false };

      case "transaction.batch": {
        let anyConverted = false;
        for (const subAction of payload.actions) {
          if (convertPayload(step, subAction).converted) {
            anyConverted = true;
          }
        }
        return { converted: anyConverted };
      }
    }
  };

  for (const step of steps) {
    if (!step.replayable || !step.payload) {
      skipped.push({
        historyId: step.historyId,
        label: step.label,
        reason: "Step is audit-only and has no replayable payload",
      });
      continue;
    }
    if (convertPayload(step, step.payload).converted) {
      convertedCount += 1;
    }
  }

  return Object.freeze({
    steps: Object.freeze(output),
    convertedCount,
    skipped: Object.freeze(skipped),
  });
}
