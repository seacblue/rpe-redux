/**
 * Pre-commit collaboration lock verification seam.
 *
 * Keeps the transaction planner and recipe planner decoupled from the
 * collaboration runtime while letting an active room reject local writes that
 * touch objects leased by another member before they mutate the session.
 */
import type { Chart } from "../../global/chart/chart.ts";
import type { ChartObjectId } from "../../global/chart/identity.ts";
import type { EditorSession } from "./session.ts";

/** One active room lock held by another member that blocks a local write. */
export interface CollaborationLockConflict {
  readonly id: string;
  readonly ownerId: string;
  readonly scope: "chart" | "line" | "object";
}

/** Evaluates whether committing `after` over `before` collides with peer locks. */
export type CollaborationLockChecker = (
  before: Chart,
  after: Chart,
  affectedObjectIds: readonly ChartObjectId[],
) => readonly CollaborationLockConflict[];

const sessionLockCheckers = new WeakMap<EditorSession, CollaborationLockChecker>();

/** Bind or clear the pre-commit collaboration lock checker for one session. */
export function registerSessionLockChecker(
  session: EditorSession,
  checker: CollaborationLockChecker | null,
): () => void {
  if (!checker) {
    sessionLockCheckers.delete(session);
    return () => {};
  }
  sessionLockCheckers.set(session, checker);
  return () => {
    if (sessionLockCheckers.get(session) === checker) {
      sessionLockCheckers.delete(session);
    }
  };
}

/** Check whether a planned chart edit conflicts with active peer room locks. */
export function checkSessionCollaborationLocks(
  session: EditorSession,
  before: Chart,
  after: Chart,
  affectedObjectIds: readonly ChartObjectId[],
): readonly CollaborationLockConflict[] {
  const checker = sessionLockCheckers.get(session);
  if (!checker) {
    return Object.freeze([]);
  }
  const conflicts = checker(before, after, affectedObjectIds);
  return conflicts.length ? Object.freeze([...conflicts]) : Object.freeze([]);
}
