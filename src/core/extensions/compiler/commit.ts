/**
 * Committing a planned script run.
 *
 * A plan describes one detached chart and the ids it touched. Committing it is
 * the only place a script changes the document, so it is also the only place that
 * decides what the run did to the user's selection: the notes and events the run
 * still selects become the live selection, and the whole plan lands as one history
 * entry.
 *
 * The chart fingerprint is the guard between planning and committing. A chart that
 * changed after the plan was computed rejects the commit instead of writing a plan
 * derived from a chart that no longer exists.
 */

import type { Chart } from "../../global/chart/chart.ts";
import { isChartObjectId } from "../../global/chart/identity.ts";
import type { EditorFocus, EditorSession } from "../../edit/session/session.ts";
import type { HistoryEntryMetadata } from "../../edit/session/history.ts";
import { eventKey } from "../../edit/events/eventTracks.ts";
import { fingerprint } from "../../edit/transaction/service.ts";
import { captureSelection } from "../../edit/selection/snapshot.ts";
import { commitSelectionEdit, type SelectionEditResult } from "../../edit/selection/edits.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import { eventsAtLayer } from "./chartAccess.ts";

/** What one planned run produced, in the terms a commit needs. */
export interface CommittableRun {
  readonly beforeFingerprint: string;
  readonly afterFingerprint: string;
  readonly chart: Chart;
  readonly affectedObjectIds: readonly ChartObjectId[];
  readonly currentObjectIds: readonly ChartObjectId[];
  readonly focus: EditorFocus;
  readonly lineIndex: number;
  readonly eventLayer: number;
}

/** Whether a plan was committed, made no change, or was rejected. */
export type CommitOutcome =
  | { readonly status: "committed"; readonly plan: CommittableRun }
  | { readonly status: "unchanged"; readonly plan: CommittableRun }
  | { readonly status: "rejected"; readonly reason: string; readonly plan: CommittableRun };

/** Commit one planned run as a single history entry. */
export function commitRun(
  session: EditorSession,
  plan: CommittableRun,
  label: string,
  metadata: HistoryEntryMetadata = {},
): CommitOutcome {
  if (fingerprint(session.chart) !== plan.beforeFingerprint) {
    return { status: "rejected", reason: "Script plan is stale", plan };
  }
  if (plan.afterFingerprint === plan.beforeFingerprint) {
    return { status: "unchanged", plan };
  }
  const committed = commitSelectionEdit(session, selectionResultForPlan(plan), label, {
    ...metadata,
    affectedObjectIds: plan.affectedObjectIds,
  });
  return committed
    ? { status: "committed", plan }
    : { status: "rejected", reason: "Script plan could not be committed", plan };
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

/** The selection edit a plan produces on commit. */
function selectionResultForPlan(plan: CommittableRun): SelectionEditResult {
  const noteEntries = (plan.chart.judgeLineList ?? []).flatMap((line, lineIndex) =>
    (line.notes ?? []).flatMap((note, index) =>
      isChartObjectId(note.id) && plan.currentObjectIds.includes(note.id)
        ? [{ lineIndex, index }]
        : [],
    ),
  );
  const eventEntries = eventsAtLayer(plan.chart, new Set(plan.currentObjectIds), plan.eventLayer);
  const selection = new Set(
    noteEntries.filter((entry) => entry.lineIndex === plan.lineIndex).map((entry) => entry.index),
  );
  const eventSelection = new Set(
    eventEntries
      .filter((entry) => entry.lineIndex === plan.lineIndex)
      .map((entry) => eventKey(entry.type, entry.index)),
  );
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
  return {
    chart: plan.chart,
    lineIndex: plan.lineIndex,
    eventLayer: plan.eventLayer,
    focus: plan.focus,
    selection,
    eventSelection,
    ...(multiLineSelection.size > 1 ? { multiLineSelection } : {}),
    ...(multiEventSelection.size > 1 ? { multiEventSelection } : {}),
  };
}
