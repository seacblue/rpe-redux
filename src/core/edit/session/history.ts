/**
 * The undo and redo history of one editor session.
 *
 * An entry keeps the chart on both sides of a change plus the selection around
 * it, so undo restores what was selected as well as what existed. `record`
 * rejects the current chart object by identity, and a retained-byte cap keeps
 * a long editing session from growing without limit. The saved baseline is the
 * canonical chart fingerprint, so replacing the document with equal content
 * does not mark it dirty.
 */
import {
  assertChart,
  countScoringNotes,
  normalizeChartObjectIds,
  type Chart,
  type JudgeLine,
} from "../../global/chart/chart.ts";
import { MCP_HISTORY_ORIGIN } from "../../mcp/constants.ts";
import { applyChartChanges, diffCharts } from "../../collaboration/changes.ts";
import type { ChartDocument } from "../../global/chart/streaming/chartDocument.ts";
import type { ChartHeader } from "../../global/chart/streaming/chartStreamTypes.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import { chartFingerprint } from "../document/chartRevision.ts";
import { retainedChangeBytes } from "./historyBytes.ts";
export { retainedChangeBytes } from "./historyBytes.ts";
import { invalidateChartLocations } from "../transaction/locations.ts";
import { createValue } from "../../state/values.ts";
import { remapSelection, sameSelection, type SelectionState } from "./selectionHistory.ts";
import type { EditorShortcutDefinition } from "../shortcuts/declarations.ts";
import { freezeMacroPayload, type MacroActionPayload } from "./macroPayload.ts";

export interface EditorHistorySnapshot {
  canUndo: boolean;
  canRedo: boolean;
}

const historySnapshot = createValue<EditorHistorySnapshot>({
  initial: { canUndo: false, canRedo: false },
});
/** Whether the editor currently has undo and redo entries. */
export const getEditorHistorySnapshot = historySnapshot.get;
/** Publishes undo/redo availability to the toolbar. */
export function setEditorHistorySnapshot(next: EditorHistorySnapshot): void {
  historySnapshot.update(next);
}

/** The editor selection captured around one undoable change. */
export interface HistorySelection {
  beforeSelection?: SelectionState;
  afterSelection?: SelectionState;
}

/** A diagnostic attached to a history entry without coupling history to an editor feature. */
export interface HistoryEntryIssue {
  readonly code: string;
  readonly path?: string;
  readonly objectId?: ChartObjectId;
  readonly message?: string;
}

/** The recipe snapshot that produced one history entry. */
export interface HistoryEntryRecipe {
  readonly id: string;
  readonly name: string;
  readonly version: number;
  readonly params: unknown;
}

/** Identifies the actor that created a history entry. */
export interface HistoryEntryOrigin {
  readonly kind: string;
  readonly clientId?: string;
  readonly requestId?: string;
  /** Owning MCP run id shared across serial transactions from the same cell. */
  readonly cellId?: string;
  /** The room transaction this entry compensates, when it is a collaborative undo. */
  readonly undoOf?: string;
  /** The local history marker set after this transaction was compensated in the room. */
  readonly compensated?: boolean;
  /** True when applied from a remote collaboration peer even when preserving a non-human kind. */
  readonly remote?: boolean;
}

/** Reversible non-chart side effect coupled to one history command (e.g. workspace shaders). */
export interface HistorySideEffect {
  /** Revert the side effect when this command is undone or the session closes. */
  undo(): void;
  /** Reapply the side effect when this command is redone. */
  redo(): void;
}

/** Metadata shared by history producers, including transaction-based edits. */
export interface HistoryEntryMetadata {
  affectedObjectIds?: readonly ChartObjectId[];
  issues?: readonly HistoryEntryIssue[];
  recipe?: HistoryEntryRecipe;
  origin?: HistoryEntryOrigin;
  macro?: MacroActionPayload;
}

/** A beat interval a history surface can reveal after undo or redo. */
export interface HistoryBeatRange {
  start: number;
  end: number;
}

export interface HistoryRecordOptions {
  /** The editor mutation already preserved chart object IDs. */
  normalized?: boolean;
  /** The caller has already validated a structurally conservative edit. */
  skipValidation?: boolean;
  /** Optional bounded estimate for a deletion-only change. */
  estimatedBytes?: number;
  /** The edited beat span, used to reveal the change after undo or redo. */
  beatRange?: HistoryBeatRange;
  /** Trusted revision computed before the commit boundary, when available. */
  beforeFingerprint?: string;
  /** Trusted revision computed for the next chart, when available. */
  afterFingerprint?: string;
  /**
   * Line slots changed by a copy-on-write transaction. The paged document can
   * update only these summaries when the line count and tempo map are stable.
   */
  changedLineIndexes?: readonly number[];
  /**
   * Preserve and rebase non-conflicting entries on the redo stack instead of
   * clearing them unconditionally. Used for AI writes and single-player AI
   * rollbacks so unrelated user redo work is not discarded.
   */
  preserveRedo?: boolean;
  /** Reversible non-chart side effect applied alongside this entry. */
  sideEffect?: HistorySideEffect;
  /** Allow recording an entry whose chart snapshot is unchanged when `sideEffect` is set. */
  allowUnchangedChart?: boolean;
  /** History entry id compensated by a single-player selective undo so undo/redo restores its flag. */
  compensatedEntryId?: number;
}

/** One undoable document change, with the bytes it is estimated to retain. */
export interface HistoryCommand {
  id: number;
  at: number;
  label: string;
  before: Chart;
  after: Chart;
  bytes: number;
  beforeFingerprint: string;
  afterFingerprint: string;
  affectedObjectIds: readonly ChartObjectId[];
  issues: readonly HistoryEntryIssue[];
  origin?: HistoryEntryOrigin;
  recipe?: HistoryEntryRecipe;
  macro?: MacroActionPayload;
  beforeSelection?: SelectionState;
  afterSelection?: SelectionState;
  /** The edited beat span, when an owner supplied or the session derived one. */
  beatRange?: HistoryBeatRange;
  /** Paged history snapshots: line references and header at each revision. */
  beforeLines?: readonly JudgeLine[];
  afterLines?: readonly JudgeLine[];
  beforeHeader?: ChartHeader;
  afterHeader?: ChartHeader;
  /** Reversible non-chart side effect owned by this command. */
  sideEffect?: HistorySideEffect;
  /** Original AI entry id whose `compensated` marker follows this solo compensation command. */
  compensatedEntryId?: number;
}

/** A read-only history row for surfaces that render the undo and redo stacks. */
export interface HistoryEntrySummary {
  readonly id: number;
  readonly label: string;
  readonly at: number;
  readonly affectedCount: number;
  /** Bounded authored beat span when the edit owner supplied one. */
  readonly beatRange?: HistoryBeatRange;
  readonly discarded: boolean;
  /** Safe actor and compensation metadata; chart snapshots stay private. */
  readonly origin?: HistoryEntryOrigin;
  readonly macro?: MacroActionPayload;
}

/** Metadata needed by history surfaces without exposing retained chart snapshots. */
export interface HistoryEntryDetail extends HistoryEntrySummary {
  readonly affectedObjectIds: readonly ChartObjectId[];
  readonly issues: readonly HistoryEntryIssue[];
  readonly origin?: HistoryEntryOrigin;
  readonly recipe?: HistoryEntryRecipe;
  readonly macro?: MacroActionPayload;
}

/** The immutable read model for both history stacks and trimmed entries. */
export interface HistoryEntries {
  readonly undo: readonly HistoryEntrySummary[];
  readonly redo: readonly HistoryEntrySummary[];
  readonly discarded: number;
  readonly discardedEntries: readonly HistoryEntrySummary[];
}

/** Undo/redo stacks plus the committed chart, with bounded retention. */
export class History {
  document: Chart;
  /** Fingerprint of the last saved document; null means the session must be saved. */
  savedFingerprint: string | null;
  undoStack: HistoryCommand[];
  redoStack: HistoryCommand[];
  limit: number;
  byteLimit: number;
  retainedBytes: number;
  /** Bumped whenever the document or either stack changes. */
  revision: number;
  /**
   * Bumped whenever the committed document content changes.
   *
   * A paged document mutates its facade chart in place, so consumers that key
   * on chart identity cannot observe these edits. This revision changes on
   * commits, undo, and redo, but not on selection-only history entries.
   */
  contentRevision: number;

  private nextId: number;
  private discardedCount: number;
  private discardedEntries: HistoryEntryDetail[];
  private entriesSnapshot: HistoryEntries;
  private readonly listeners = new Set<() => void>();
  /** Paged document backing a streamed chart facade. */
  readonly chartDocument?: ChartDocument;
  /** Keeps the initial saved token provisional until background digests finish. */
  private pendingInitialFingerprint = false;

  /** Starts from a normalized document with empty stacks. */
  constructor(document: Chart, limit = 150, chartDocument?: ChartDocument) {
    this.chartDocument = chartDocument;
    this.document = chartDocument ? document : normalizeChartObjectIds(document);
    this.savedFingerprint = chartDocument
      ? chartDocument.fingerprint()
      : chartFingerprint(this.document);
    if (chartDocument && !chartDocument.fingerprintReady) {
      this.pendingInitialFingerprint = true;
      void chartDocument.whenFingerprintReady().then(() => {
        if (
          !this.pendingInitialFingerprint ||
          this.undoStack.length ||
          this.redoStack.length ||
          this.document !== chartDocument.chart
        ) {
          return;
        }
        this.savedFingerprint = chartDocument.fingerprint();
        this.pendingInitialFingerprint = false;
        this.notify();
      });
    }
    this.undoStack = [];
    this.redoStack = [];
    this.limit = limit;
    this.byteLimit = 64 * 1024 ** 2;
    this.retainedBytes = 0;
    this.revision = 0;
    this.contentRevision = 0;
    this.nextId = 1;
    this.discardedCount = 0;
    this.discardedEntries = [];
    this.entriesSnapshot = Object.freeze({
      undo: Object.freeze([]),
      redo: Object.freeze([]),
      discarded: 0,
      discardedEntries: Object.freeze([]),
    });
  }

  /** Observe changes to the immutable history read model. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Return stack summaries without exposing mutable history commands. */
  entries(): HistoryEntries {
    return this.entriesSnapshot;
  }

  /** Rebuilds the frozen read model from both stacks and discarded entries. */
  private createEntriesSnapshot(): HistoryEntries {
    const summarize = (command: HistoryCommand, discarded = false): HistoryEntrySummary =>
      Object.freeze({
        id: command.id,
        label: command.label,
        at: command.at,
        affectedCount: command.affectedObjectIds.length,
        ...(command.beatRange ? { beatRange: Object.freeze({ ...command.beatRange }) } : {}),
        discarded,
        ...(command.origin ? { origin: Object.freeze({ ...command.origin }) } : {}),
        ...(command.macro ? { macro: command.macro } : {}),
      });
    return Object.freeze({
      undo: Object.freeze(this.undoStack.map((command) => summarize(command))),
      redo: Object.freeze(this.redoStack.map((command) => summarize(command))),
      discarded: this.discardedCount,
      discardedEntries: Object.freeze(
        this.discardedEntries.map((entry) => Object.freeze({ ...entry })),
      ),
    });
  }

  /** Read metadata for one retained or discarded entry without exposing its chart snapshots. */
  entry(id: number): HistoryEntryDetail | null {
    const command = [...this.undoStack, ...this.redoStack].find((candidate) => candidate.id === id);
    if (command) {
      return detail(command, false);
    }
    return this.discardedEntries.find((candidate) => candidate.id === id) ?? null;
  }

  /** Record one already-prepared chart change without knowing about the editor UI. */
  record(
    label: string,
    next: Chart,
    selectionState: HistorySelection = {},
    metadata: HistoryEntryMetadata = {},
    options: HistoryRecordOptions = {},
  ): boolean {
    const allowSideEffectOnly = Boolean(options.allowUnchangedChart && options.sideEffect);
    if (next === this.document && !allowSideEffectOnly) {
      return false;
    }
    const shouldPreserveRedo =
      options.preserveRedo === true ||
      (options.preserveRedo !== false &&
        metadata.origin?.kind === MCP_HISTORY_ORIGIN &&
        metadata.origin?.remote !== true &&
        !metadata.origin?.clientId);
    this.pendingInitialFingerprint = false;
    if (this.chartDocument?.fingerprintReady === false) {
      this.savedFingerprint = null;
    }
    if (next === this.document && allowSideEffectOnly) {
      const fp = options.beforeFingerprint ?? this.fingerprint();
      const command: HistoryCommand = {
        id: this.nextId,
        at: Date.now(),
        label,
        before: this.document,
        after: this.document,
        bytes: 64,
        beforeFingerprint: fp,
        afterFingerprint: fp,
        affectedObjectIds: Object.freeze([...(metadata.affectedObjectIds ?? [])]),
        issues: Object.freeze([...(metadata.issues ?? [])]),
        origin: metadata.origin ? structuredClone(metadata.origin) : undefined,
        recipe: metadata.recipe ? structuredClone(metadata.recipe) : undefined,
        macro: metadata.macro ? freezeMacroPayload(structuredClone(metadata.macro)) : undefined,
        ...(options.beatRange ? { beatRange: Object.freeze({ ...options.beatRange }) } : {}),
        ...(options.sideEffect ? { sideEffect: options.sideEffect } : {}),
        ...(options.compensatedEntryId !== undefined
          ? { compensatedEntryId: options.compensatedEntryId }
          : {}),
        ...selectionState,
      };
      this.pushCommand(command, this.document, shouldPreserveRedo);
      return true;
    }
    if (this.chartDocument) {
      const beforeLines = [...(this.document.judgeLineList ?? [])];
      // The facade's line array is mutated in place, so history keeps detached
      // header snapshots rather than aliases of the current document.
      const before = { ...this.document, judgeLineList: beforeLines } as Chart;
      const beforeHeader = this.chartDocument.header;
      const beforeFingerprint = options.beforeFingerprint ?? this.chartDocument.fingerprint();
      const afterLines = [...(next.judgeLineList ?? [])];
      this.chartDocument.syncFromChart(next, {
        changedLineIndexes: options.changedLineIndexes,
        normalized: options.normalized,
      });
      const afterFingerprint = options.afterFingerprint ?? this.chartDocument.fingerprint();
      // The planner already hashed the changed lines, or `fingerprint()` just
      // did. Keep that aggregate so the next history or coordinator read does
      // not map every slot again.
      this.chartDocument.cacheFingerprint(afterFingerprint);
      const after = { ...this.chartDocument.chart, judgeLineList: afterLines } as Chart;
      invalidateChartLocations(this.chartDocument.chart);
      const command: HistoryCommand = {
        id: this.nextId,
        at: Date.now(),
        label,
        before,
        after,
        bytes: options.estimatedBytes ?? Math.max(64, afterLines.length * 8),
        beforeFingerprint,
        afterFingerprint,
        affectedObjectIds: Object.freeze([...(metadata.affectedObjectIds ?? [])]),
        issues: Object.freeze([...(metadata.issues ?? [])]),
        origin: metadata.origin ? structuredClone(metadata.origin) : undefined,
        recipe: metadata.recipe ? structuredClone(metadata.recipe) : undefined,
        macro: metadata.macro ? freezeMacroPayload(structuredClone(metadata.macro)) : undefined,
        beforeLines,
        afterLines,
        beforeHeader,
        afterHeader: this.chartDocument.header,
        ...(options.beatRange ? { beatRange: Object.freeze({ ...options.beatRange }) } : {}),
        ...(options.sideEffect ? { sideEffect: options.sideEffect } : {}),
        ...(options.compensatedEntryId !== undefined
          ? { compensatedEntryId: options.compensatedEntryId }
          : {}),
        ...selectionState,
      };
      this.pushCommand(command, this.chartDocument.chart, shouldPreserveRedo);
      return true;
    }
    // Every committed chart is a persistence boundary; normalize ids here so
    // derived events (for example trajectory fragments) carry a stable identity.
    // The previous document lets unchanged line objects and notes keep their
    // normalized ids without walking the whole chart again.
    if (!options.normalized) {
      next = normalizeChartObjectIds(next, undefined, this.document);
    }
    if (next === this.document) {
      return false;
    }
    const bytes = options.estimatedBytes ?? retainedChangeBytes(this.document, next);
    const before = this.document;
    invalidateChartLocations(before);
    invalidateChartLocations(next);
    const command: HistoryCommand = {
      id: this.nextId,
      at: Date.now(),
      label,
      before,
      after: next,
      bytes,
      beforeFingerprint: options.beforeFingerprint ?? chartFingerprint(before),
      afterFingerprint: options.afterFingerprint ?? chartFingerprint(next),
      affectedObjectIds: Object.freeze([...(metadata.affectedObjectIds ?? [])]),
      issues: Object.freeze([...(metadata.issues ?? [])]),
      origin: metadata.origin ? structuredClone(metadata.origin) : undefined,
      recipe: metadata.recipe ? structuredClone(metadata.recipe) : undefined,
      macro: metadata.macro ? freezeMacroPayload(structuredClone(metadata.macro)) : undefined,
      ...(options.beatRange ? { beatRange: Object.freeze({ ...options.beatRange }) } : {}),
      ...(options.sideEffect ? { sideEffect: options.sideEffect } : {}),
      ...(options.compensatedEntryId !== undefined
        ? { compensatedEntryId: options.compensatedEntryId }
        : {}),
      ...selectionState,
    };
    this.pushCommand(command, command.after, shouldPreserveRedo);
    return true;
  }

  /** Set or clear the `compensated` marker on a retained undo entry. */
  setEntryCompensated(id: number, compensated: boolean, notify = true): boolean {
    const command = this.undoStack.find((candidate) => candidate.id === id);
    if (!command || !command.origin || Boolean(command.origin.compensated) === compensated) {
      return false;
    }
    if (compensated) {
      command.origin = { ...command.origin, compensated: true };
    } else {
      const { compensated: _removed, ...rest } = command.origin;
      command.origin = rest;
    }
    if (notify) {
      this.notify();
    }
    return true;
  }

  /** Mark a retained undo entry as compensated and refresh observable history views. */
  markEntryCompensated(id: number): boolean {
    return this.setEntryCompensated(id, true, true);
  }

  /** Revert all active non-chart side effects in reverse commit order when closing a document. */
  revertSideEffects(): void {
    for (let index = this.undoStack.length - 1; index >= 0; index -= 1) {
      const sideEffect = this.undoStack[index].sideEffect;
      if (sideEffect) {
        try {
          sideEffect.undo();
        } catch (error) {
          console.error("History side-effect revert failed", error);
        }
      }
    }
  }

  /**
   * Push one command, discard or rebase redo, trim, and publish the committed document.
   *
   * A paged session passes its live facade so history keeps the document object
   * that owns the line slots, while the command retains detached snapshots for
   * selective undo.
   */
  private pushCommand(
    command: HistoryCommand,
    liveDocument: Chart = command.after,
    preserveRedo = false,
  ): void {
    // A normal human edit discards the redo branch; non-conflicting AI writes
    // and AI rollbacks rebase compatible redo entries onto the new chart.
    const previousRedo = this.redoStack;
    this.retainedBytes -= previousRedo.reduce((sum, entry) => sum + entry.bytes, 0);
    this.redoStack =
      preserveRedo && previousRedo.length > 0 && !this.chartDocument
        ? rebaseRedoStack(previousRedo, command.after)
        : [];
    this.retainedBytes += this.redoStack.reduce((sum, entry) => sum + entry.bytes, 0);
    this.nextId += 1;
    this.undoStack.push(command);
    this.retainedBytes += command.bytes;
    // The newest operation must remain undoable even if it alone exceeds the
    // byte budget; the budget is consequently soft for that one entry.
    while (
      this.undoStack.length > Math.max(1, this.limit) ||
      (this.undoStack.length > 1 && this.retainedBytes > this.byteLimit)
    ) {
      const discarded = this.undoStack.shift();
      if (!discarded) {
        break;
      }
      this.retainedBytes -= discarded.bytes;
      this.discardedCount += 1;
      this.discardedEntries.push(detail(discarded, true));
      const retainedDiscardedLimit = Math.max(150, this.limit);
      if (this.discardedEntries.length > retainedDiscardedLimit) {
        this.discardedEntries.splice(0, this.discardedEntries.length - retainedDiscardedLimit);
      }
    }
    this.document = liveDocument;
    this.contentRevision += 1;
    this.notify();
  }

  /** Record a selection-only transition without marking the chart dirty. */
  recordSelection(
    label: string,
    beforeSelection: SelectionState,
    afterSelection: SelectionState,
  ): boolean {
    if (sameSelection(beforeSelection, afterSelection)) {
      return false;
    }
    const document = this.document;
    const command: HistoryCommand = {
      id: this.nextId++,
      at: Date.now(),
      label,
      before: document,
      after: document,
      bytes: 0,
      beforeFingerprint: chartFingerprint(document),
      afterFingerprint: chartFingerprint(document),
      affectedObjectIds: Object.freeze([]),
      issues: Object.freeze([]),
      beforeSelection,
      afterSelection,
    };
    this.retainedBytes -= this.redoStack.reduce((sum, entry) => sum + entry.bytes, 0);
    this.undoStack.push(command);
    this.redoStack = [];
    while (this.undoStack.length > Math.max(1, this.limit)) {
      const discarded = this.undoStack.shift();
      if (!discarded) {
        break;
      }
      this.retainedBytes -= discarded.bytes;
      this.discardedCount += 1;
      this.discardedEntries.push(detail(discarded, true));
      const retainedDiscardedLimit = Math.max(150, this.limit);
      if (this.discardedEntries.length > retainedDiscardedLimit) {
        this.discardedEntries.splice(0, this.discardedEntries.length - retainedDiscardedLimit);
      }
    }
    this.notify();
    return true;
  }

  /** Restores the previous document and moves its entry to the redo stack. */
  undo(): boolean {
    const command = this.undoStack.pop();
    if (!command) {
      return false;
    }
    this.redoStack.push(command);
    if (this.chartDocument && command.beforeLines && command.beforeHeader) {
      this.chartDocument.applyLineSnapshot(command.beforeLines, command.beforeHeader);
      this.chartDocument.cacheFingerprint(command.beforeFingerprint);
      this.document = this.chartDocument.chart;
    } else {
      this.document = command.before;
    }
    command.sideEffect?.undo();
    if (command.compensatedEntryId !== undefined) {
      this.setEntryCompensated(command.compensatedEntryId, false, false);
    }
    if (command.before !== command.after || command.sideEffect) {
      this.contentRevision += 1;
    }
    invalidateChartLocations(this.document);
    this.notify();
    return true;
  }

  /** Reapplies the next document and moves its entry back to the undo stack. */
  redo(): boolean {
    const command = this.redoStack.pop();
    if (!command) {
      return false;
    }
    this.undoStack.push(command);
    if (this.chartDocument && command.afterLines && command.afterHeader) {
      this.chartDocument.applyLineSnapshot(command.afterLines, command.afterHeader);
      this.chartDocument.cacheFingerprint(command.afterFingerprint);
      this.document = this.chartDocument.chart;
    } else {
      this.document = command.after;
    }
    command.sideEffect?.redo();
    if (command.compensatedEntryId !== undefined) {
      this.setEntryCompensated(command.compensatedEntryId, true, false);
    }
    if (command.before !== command.after || command.sideEffect) {
      this.contentRevision += 1;
    }
    invalidateChartLocations(this.document);
    this.notify();
    return true;
  }

  /** Marks a document as the saved baseline for dirty tracking. */
  markSaved(document: Chart = this.document): void {
    this.pendingInitialFingerprint = false;
    this.savedFingerprint =
      this.chartDocument && document === this.document
        ? this.chartDocument.fingerprint()
        : chartFingerprint(document);
  }
  /** Marks the session as requiring an initial save. */
  markUnsaved(): void {
    this.pendingInitialFingerprint = false;
    this.savedFingerprint = null;
  }
  /** True when the current document's content differs from the saved baseline. */
  get dirty(): boolean {
    return this.savedFingerprint === null || this.fingerprint() !== this.savedFingerprint;
  }

  /** True when the current chart fingerprint is semantic rather than provisional. */
  get fingerprintReady(): boolean {
    return this.chartDocument?.fingerprintReady ?? true;
  }

  /**
   * The current document's fingerprint.
   *
   * `chartFingerprint` is cached per chart/line, so a caller asking right after a
   * commit gets the value the commit already derived.
   */
  fingerprint(): string {
    return this.chartDocument ? this.chartDocument.fingerprint() : chartFingerprint(this.document);
  }

  /** Refreshes the read model and notifies subscribers after a transition. */
  private notify(): void {
    this.revision += 1;
    this.entriesSnapshot = this.createEntriesSnapshot();
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        // A subscriber runs after the state transition and must not make a
        // successful commit appear to have failed or block other observers.
        console.error("History listener failed", error);
      }
    }
  }
}

/** Copies one command's metadata without its chart snapshots. */
function detail(command: HistoryCommand, discarded: boolean): HistoryEntryDetail {
  return Object.freeze({
    id: command.id,
    label: command.label,
    at: command.at,
    affectedCount: command.affectedObjectIds.length,
    ...(command.beatRange ? { beatRange: Object.freeze({ ...command.beatRange }) } : {}),
    discarded,
    affectedObjectIds: Object.freeze([...command.affectedObjectIds]),
    issues: Object.freeze([...command.issues]),
    ...(command.origin ? { origin: structuredClone(command.origin) } : {}),
    ...(command.recipe ? { recipe: structuredClone(command.recipe) } : {}),
    ...(command.macro ? { macro: command.macro } : {}),
  });
}

const DERIVED_NOTE_COUNT_PATH = /^\/judgeLineList\/[^/]+\/numOfNotes$/u;

/**
 * Rebase compatible redo entries onto a newly committed chart, stopping at the
 * first entry that conflicts with the intervening edit.
 */
function rebaseRedoStack(stack: readonly HistoryCommand[], baseChart: Chart): HistoryCommand[] {
  let cursor = baseChart;
  const rebasedFromTop: HistoryCommand[] = [];
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const entry = stack[index];
    if (entry.before === entry.after) {
      const fp = chartFingerprint(cursor);
      rebasedFromTop.push({
        ...entry,
        before: cursor,
        after: cursor,
        beforeFingerprint: fp,
        afterFingerprint: fp,
        ...(entry.beforeSelection
          ? { beforeSelection: remapSelection(entry.before, cursor, entry.beforeSelection) }
          : {}),
        ...(entry.afterSelection
          ? { afterSelection: remapSelection(entry.after, cursor, entry.afterSelection) }
          : {}),
      });
      continue;
    }
    const changes = diffCharts(entry.before, entry.after).filter(
      (change) => !DERIVED_NOTE_COUNT_PATH.test(change.path),
    );
    if (!changes.length) {
      break;
    }
    const applied = applyChartChanges(cursor, changes);
    if (applied.conflicts.length > 0) {
      break;
    }
    const merged = applied.chart as Chart;
    const candidate: Chart = {
      ...merged,
      judgeLineList: merged.judgeLineList?.map((line) => {
        const count = countScoringNotes(line.notes ?? []);
        return line.numOfNotes === count ? line : { ...line, numOfNotes: count };
      }),
    };
    try {
      assertChart(candidate);
    } catch {
      break;
    }
    const nextChart = normalizeChartObjectIds(candidate, undefined, cursor);
    rebasedFromTop.push({
      ...entry,
      before: cursor,
      after: nextChart,
      bytes: retainedChangeBytes(cursor, nextChart),
      beforeFingerprint: chartFingerprint(cursor),
      afterFingerprint: chartFingerprint(nextChart),
      ...(entry.beforeSelection
        ? { beforeSelection: remapSelection(entry.before, cursor, entry.beforeSelection) }
        : {}),
      ...(entry.afterSelection
        ? { afterSelection: remapSelection(entry.after, nextChart, entry.afterSelection) }
        : {}),
    });
    cursor = nextChart;
  }
  return rebasedFromTop.reverse();
}

// ------------------------------------------------------------------ shortcuts

/**
 * Undo and redo belong to the history they move through.
 *
 * The global pages edit the same document and commit into the same history, so
 * these are workspace commands rather than editor commands: `Ctrl+Z` must undo
 * a metadata or timing edit without first switching back to the timeline. A
 * focused text field still owns native undo through the context rules.
 */
export const historyShortcuts: readonly EditorShortcutDefinition[] = [
  {
    id: "edit.undo",
    category: "editor.editing",
    title: "shortcuts.editor.undo",
    scope: "workspace",
    defaults: [{ key: "Z", modifiers: ["CTRL"] }],
  },
  {
    id: "edit.redo",
    category: "editor.editing",
    title: "shortcuts.editor.redo",
    scope: "workspace",
    // The Ctrl+Y alternative matches the migration map and the curve draft's
    // long-standing redo key.
    defaults: [
      { key: "Z", modifiers: ["CTRL", "SHIFT"] },
      { key: "Y", modifiers: ["CTRL"] },
    ],
  },
];
