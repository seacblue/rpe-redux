/** Core script compiler module.
 * Committing a planned script run.
 *
 * A plan describes one detached chart and the ids it touched. Committing it is
 * the only place a script changes the document, so it is also the only place that
 * decides what the run did to the user's selection: surviving selection objects
 * and newly created objects stay addressable, active line indices are clamped
 * when lines are removed, and the whole plan lands as one history entry.
 *
 * The chart fingerprint is the guard between planning and committing. A chart that
 * changed after the plan was computed rejects the commit instead of writing a plan
 * derived from a chart that no longer exists.
 */

import type { Chart } from "../../global/chart/chart.ts";
import { isChartObjectId } from "../../global/chart/identity.ts";
import type { EditorFocus, EditorSession } from "../../edit/session/session.ts";
import { checkSessionCollaborationLocks } from "../../edit/session/collaborationLockSeam.ts";
import type { HistoryEntryMetadata } from "../../edit/session/history.ts";
import { eventKey } from "../../edit/events/eventTracks.ts";
import { fingerprint } from "../../edit/transaction/service.ts";
import { captureSelection } from "../../edit/selection/snapshot.ts";
import { commitSelectionEdit, type SelectionEditResult } from "../../edit/selection/edits.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import { locateAllEvents } from "./chartAccess.ts";

/** What one planned run produced, in the terms a commit needs. */
export interface CommittableRun {
  readonly beforeFingerprint: string;
  readonly afterFingerprint: string;
  readonly chart: Chart;
  readonly affectedObjectIds: readonly ChartObjectId[];
  readonly currentObjectIds: readonly ChartObjectId[];
  readonly createdObjectIds?: readonly ChartObjectId[];
  /** True when the script ran an explicit `setSelection` statement. */
  readonly selectionChanged?: boolean;
  /** True when the script ran an explicit `switchLine` statement. */
  readonly activeLineChanged?: boolean;
  readonly focus: EditorFocus;
  readonly lineIndex: number;
  readonly eventLayer: number;
}

/** Reason category for a rejected commit outcome. */
export type CommitRejectionCode = "stale" | "read_only" | "locked" | "commit_failed";

/** Whether a plan was committed, made no change, or was rejected. */
export type CommitOutcome =
  | { readonly status: "committed"; readonly plan: CommittableRun }
  | { readonly status: "unchanged"; readonly plan: CommittableRun }
  | {
      readonly status: "rejected";
      readonly reason: string;
      readonly code?: CommitRejectionCode;
      readonly plan: CommittableRun;
    };

/** Commit one planned run as a single history entry. */
export function commitRun(
  session: EditorSession,
  plan: CommittableRun,
  label: string,
  metadata: HistoryEntryMetadata = {},
): CommitOutcome {
  if (fingerprint(session.chart) !== plan.beforeFingerprint) {
    return { status: "rejected", code: "stale", reason: "Script plan is stale", plan };
  }
  const selectionEdit = selectionResultForPlan(plan);
  const selectedLineIndices = selectedLineIndicesForPlan(plan);
  if (plan.afterFingerprint === plan.beforeFingerprint) {
    if (plan.selectionChanged || plan.activeLineChanged) {
      applySelectionOnlyToSession(session, plan, selectionEdit, selectedLineIndices);
    }
    return { status: "unchanged", plan };
  }
  if (session.readOnly) {
    return { status: "rejected", code: "read_only", reason: "Editor is read-only", plan };
  }
  const lockConflicts = checkSessionCollaborationLocks(
    session,
    session.chart,
    plan.chart,
    plan.affectedObjectIds,
  );
  if (lockConflicts.length > 0) {
    const first = lockConflicts[0];
    return {
      status: "rejected",
      code: "locked",
      reason: `Target ${first.id} is locked by collaborator ${first.ownerId}`,
      plan,
    };
  }
  const committed = commitSelectionEdit(session, selectionEdit, label, {
    ...metadata,
    affectedObjectIds: plan.affectedObjectIds,
  });
  if (!committed) {
    return {
      status: "rejected",
      code: "commit_failed",
      reason: "Script plan could not be committed",
      plan,
    };
  }
  applyExplicitLineSelection(session, plan, selectionEdit, selectedLineIndices);
  return { status: "committed", plan };
}

/** Return the 0-based indices of judge lines present in `plan.currentObjectIds`. */
function selectedLineIndicesForPlan(plan: CommittableRun): number[] {
  const idSet = new Set(plan.currentObjectIds);
  const indices: number[] = [];
  for (const [index, line] of (plan.chart.judgeLineList ?? []).entries()) {
    if (isChartObjectId(line.id) && idSet.has(line.id)) {
      indices.push(index);
    }
  }
  return indices;
}

/** Combine explicitly selected lines with lines spanned by selected notes or events. */
function effectiveMultiLineIndices(
  selectedLineIndices: readonly number[],
  selectionEdit: SelectionEditResult,
): number[] {
  const combined = new Set<number>(selectedLineIndices);
  for (const lineIndex of selectionEdit.multiLineSelection?.keys() ?? []) {
    combined.add(lineIndex);
  }
  for (const lineIndex of selectionEdit.multiEventSelection?.keys() ?? []) {
    combined.add(lineIndex);
  }
  return [...combined].sort((left, right) => left - right);
}

/** Synchronize multi-line rendering and active multi-line field with one explicit selection. */
function applyMultiLineState(
  session: EditorSession,
  effectiveLines: readonly number[],
  selectionEdit: SelectionEditResult,
): boolean {
  if (effectiveLines.length >= 2) {
    session.setMultiLineSelection(effectiveLines, { persist: false });
    const hasNotes = (selectionEdit.multiLineSelection?.size ?? 0) > 0;
    const hasEvents = (selectionEdit.multiEventSelection?.size ?? 0) > 0;
    if (hasEvents && !hasNotes) {
      session.multiLineMode = "events";
    } else if (hasNotes) {
      session.multiLineMode = "notes";
    } else if (session.multiLineMode === "noise") {
      session.multiLineMode = "noise";
    }
    return true;
  }
  if (session.multiLineEnabled && session.multiLineMode !== "noise") {
    session.setMultiLineEnabled(false);
    return true;
  }
  return false;
}

/** Apply explicit line-switch or multi-line selection after commit without pushing extra history. */
function applyExplicitLineSelection(
  session: EditorSession,
  plan: CommittableRun,
  selectionEdit: SelectionEditResult,
  selectedLineIndices: readonly number[],
): void {
  let changed = false;
  const effectiveLines = effectiveMultiLineIndices(selectedLineIndices, selectionEdit);
  if (plan.selectionChanged && applyMultiLineState(session, effectiveLines, selectionEdit)) {
    changed = true;
  }
  const shouldUpdateLineIndex =
    plan.activeLineChanged ||
    (plan.selectionChanged &&
      (effectiveLines.length <= 1 || !effectiveLines.includes(session.lineIndex)));
  if (shouldUpdateLineIndex && session.lineIndex !== selectionEdit.lineIndex) {
    session.lineIndex = selectionEdit.lineIndex;
    changed = true;
  }
  if (changed) {
    session.notify();
  }
}

/** Apply selection and active-line mutations when a script made no chart edits. */
function applySelectionOnlyToSession(
  session: EditorSession,
  plan: CommittableRun,
  selectionEdit: SelectionEditResult,
  selectedLineIndices: readonly number[],
): void {
  const effectiveLines = effectiveMultiLineIndices(selectedLineIndices, selectionEdit);
  if (plan.selectionChanged) {
    session.focus = selectionEdit.focus;
    session.eventLayer = selectionEdit.eventLayer;
    session.selection = new Set(selectionEdit.selection);
    session.eventSelection = new Set(selectionEdit.eventSelection);
    session.multiLineSelection = new Map(
      [...(selectionEdit.multiLineSelection ?? [])].map(([line, values]): [number, Set<number>] => [
        line,
        new Set(values),
      ]),
    );
    session.multiEventSelection = new Map(
      [...(selectionEdit.multiEventSelection ?? [])].map(
        ([line, values]): [number, Set<string>] => [line, new Set(values)],
      ),
    );
    applyMultiLineState(session, effectiveLines, selectionEdit);
  }
  if (
    plan.activeLineChanged ||
    (plan.selectionChanged &&
      (effectiveLines.length <= 1 || !effectiveLines.includes(session.lineIndex)))
  ) {
    session.lineIndex = selectionEdit.lineIndex;
  }
  session.notify();
}

/** The ids the session had selected before planning began. */
export function originalObjectIds(session: EditorSession): Set<ChartObjectId> {
  const snapshot = captureSelection(session);
  const ids = new Set<ChartObjectId>();
  for (const lineIndex of session.targetLineIndices) {
    const line = session.chart.judgeLineList?.[lineIndex];
    if (line && isChartObjectId(line.id)) {
      ids.add(line.id);
    }
  }
  for (const entry of snapshot.notes) {
    if (isChartObjectId(entry.note.id)) {
      ids.add(entry.note.id);
    }
  }
  for (const entry of snapshot.events) {
    if (isChartObjectId(entry.event.id)) {
      ids.add(entry.event.id);
    }
  }
  return ids;
}

/** The selection edit a plan produces on commit, clamping removed lines and retaining new objects. */
function selectionResultForPlan(plan: CommittableRun): SelectionEditResult {
  const lineCount = plan.chart.judgeLineList?.length ?? 0;
  const clampedLineIndex =
    lineCount === 0 ? 0 : Math.min(Math.max(0, plan.lineIndex), lineCount - 1);
  // When the script explicitly ran `setSelection`, honour its exact `currentObjectIds`
  // instead of automatically re-selecting newly created objects.
  const selectedIdSet = new Set<ChartObjectId>(
    plan.selectionChanged
      ? plan.currentObjectIds
      : [...plan.currentObjectIds, ...(plan.createdObjectIds ?? [])],
  );

  const noteEntries = (plan.chart.judgeLineList ?? []).flatMap((line, lineIndex) =>
    (line.notes ?? []).flatMap((note, index) =>
      isChartObjectId(note.id) && selectedIdSet.has(note.id) ? [{ lineIndex, index }] : [],
    ),
  );
  const allEventEntries = locateAllEvents(plan.chart, selectedIdSet);
  const activeLayerEvents = allEventEntries.filter(
    (entry) => entry.layer === plan.eventLayer || entry.layer === -1,
  );
  const eventEntries = activeLayerEvents.length > 0 ? activeLayerEvents : allEventEntries;
  const resolvedEventLayer =
    activeLayerEvents.length > 0 || eventEntries.length === 0
      ? plan.eventLayer
      : eventEntries[0].layer !== undefined && eventEntries[0].layer >= 0
        ? eventEntries[0].layer
        : plan.eventLayer;

  const multiLineSelection = new Map<number, Set<number>>();
  for (const entry of noteEntries) {
    const line = multiLineSelection.get(entry.lineIndex) ?? new Set<number>();
    line.add(entry.index);
    multiLineSelection.set(entry.lineIndex, line);
  }
  const multiEventSelection = new Map<number, Set<string>>();
  for (const entry of eventEntries) {
    const line = multiEventSelection.get(entry.lineIndex) ?? new Set<string>();
    line.add(eventKey(entry.type, entry.index));
    multiEventSelection.set(entry.lineIndex, line);
  }

  let effectiveLineIndex = clampedLineIndex;
  if (!plan.activeLineChanged) {
    if (
      !multiLineSelection.has(effectiveLineIndex) &&
      !multiEventSelection.has(effectiveLineIndex)
    ) {
      const selectedLineIndices = selectedLineIndicesForPlan(plan);
      const firstNoteLine = multiLineSelection.keys().next().value;
      const firstEventLine = multiEventSelection.keys().next().value;
      if (plan.selectionChanged && selectedLineIndices.length > 0) {
        effectiveLineIndex = selectedLineIndices[0];
      } else if (firstNoteLine !== undefined) {
        effectiveLineIndex = firstNoteLine;
      } else if (firstEventLine !== undefined) {
        effectiveLineIndex = firstEventLine;
      }
    }
  }

  const selection = new Set(multiLineSelection.get(effectiveLineIndex) ?? []);
  const eventSelection = new Set(multiEventSelection.get(effectiveLineIndex) ?? []);
  const needsMultiNotes =
    multiLineSelection.size > 1 ||
    (multiLineSelection.size === 1 && !multiLineSelection.has(effectiveLineIndex));
  const needsMultiEvents =
    multiEventSelection.size > 1 ||
    (multiEventSelection.size === 1 && !multiEventSelection.has(effectiveLineIndex));

  return {
    chart: plan.chart,
    lineIndex: effectiveLineIndex,
    eventLayer: resolvedEventLayer,
    focus: plan.focus,
    selection,
    eventSelection,
    ...(needsMultiNotes ? { multiLineSelection } : {}),
    ...(needsMultiEvents ? { multiEventSelection } : {}),
  };
}
