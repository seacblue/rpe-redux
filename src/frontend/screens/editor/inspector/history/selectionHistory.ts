/**
 * Shared selection-history snapshot subscription for inspector panes.
 *
 * History and AI sessions render the same session history cell and change
 * events, so both panes read and subscribe through this one contract.
 */
import { getSelectionSession } from "../../../../../core/edit/selection/api.ts";
import type { HistoryEntries } from "../../../../../core/edit/session/history.ts";

/** Frozen empty snapshot shown when no selection session is available. */
export const EMPTY_SELECTION_HISTORY: HistoryEntries = Object.freeze({
  undo: Object.freeze([]),
  redo: Object.freeze([]),
  discarded: 0,
  discardedEntries: Object.freeze([]),
});

/** Subscribe to the selection session's history cell and change events. */
export function subscribeSelectionHistory(listener: () => void): () => void {
  const session = getSelectionSession();
  if (!session) {
    return () => {};
  }
  const disposeHistory = session.history.subscribe(listener);
  const onChange = () => listener();
  session.addEventListener("change", onChange);
  return () => {
    disposeHistory();
    session.removeEventListener("change", onChange);
  };
}

/** Read the live selection history, or the frozen empty snapshot. */
export function readSelectionHistory(): HistoryEntries {
  return getSelectionSession()?.historyEntries() ?? EMPTY_SELECTION_HISTORY;
}
