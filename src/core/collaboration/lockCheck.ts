/**
 * Pre-commit collaboration lock verification for local and AI chart writes.
 *
 * Translates a candidate chart transition into chart, line, and object lease
 * scopes and checks them against active peer leases before a transaction
 * mutates the local session.
 */
import type { Chart } from "../global/chart/chart.ts";
import type { ChartObjectId } from "../global/chart/identity.ts";
import {
  registerSessionLockChecker,
  type CollaborationLockConflict,
} from "../edit/session/collaborationLockSeam.ts";
import type { EditorSession } from "../edit/session/session.ts";
import { changeLockKeys, diffCharts, parsePath } from "./changes.ts";
import type { CollaborationState } from "./types.ts";

/**
 * Evaluate whether applying `after` over `before` collides with active peer
 * leases in the current collaboration room.
 */
export function findCollaborationLockConflicts(
  state: Pick<CollaborationState, "roomId" | "memberId" | "locks">,
  before: Chart,
  after: Chart,
  affectedObjectIds: readonly ChartObjectId[] = [],
  now = Date.now(),
): readonly CollaborationLockConflict[] {
  if (!state.roomId || !state.locks.length) {
    return Object.freeze([]);
  }
  const activePeerLocks = state.locks.filter(
    (lock) => lock.ownerId !== state.memberId && lock.expiresAt > now,
  );
  if (!activePeerLocks.length) {
    return Object.freeze([]);
  }
  const changes = diffCharts(before, after);
  if (!changes.length && !affectedObjectIds.length) {
    return Object.freeze([]);
  }
  const keys = changeLockKeys(changes);
  let touchesChart = keys.chart;
  const touchedLines = new Set<string>(keys.lines);
  const touchedObjects = new Set<string>(keys.objects);

  // `changeLockKeys` inspects `tokens[3]` for notes/eventLayers; nested event
  // ids live deeper under `eventLayers/<layer>/<track>/$eventId` and
  // `extended/<track>/$eventId`, so extract every nested `$id` token here too.
  for (const change of changes) {
    let tokens;
    try {
      tokens = parsePath(change.path);
    } catch {
      touchesChart = true;
      continue;
    }
    if (tokens[0]?.kind !== "key" || tokens[0].key !== "judgeLineList") {
      touchesChart = true;
      continue;
    }
    const lineToken = tokens[1];
    if (lineToken?.kind === "id") {
      touchedLines.add(`line:${lineToken.id}`);
    }
    for (let index = 2; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (token.kind === "id") {
        touchedObjects.add(`obj:${token.id}`);
      }
    }
  }

  for (const rawId of affectedObjectIds) {
    const id = String(rawId);
    if (!id) {
      continue;
    }
    if (id === "chart") {
      touchesChart = true;
      continue;
    }
    if (id.startsWith("line:")) {
      touchedLines.add(id);
      continue;
    }
    if (id.startsWith("obj:")) {
      touchedObjects.add(id);
      continue;
    }
    touchedObjects.add(`obj:${id}`);
    touchedLines.add(`line:${id}`);
  }

  const conflicts: CollaborationLockConflict[] = [];
  for (const lock of activePeerLocks) {
    const isChartLock = lock.scope === "chart" || lock.id === "chart";
    if (isChartLock || touchesChart) {
      conflicts.push({ id: lock.id, ownerId: lock.ownerId, scope: lock.scope });
      continue;
    }
    if (lock.scope === "line" || lock.id.startsWith("line:")) {
      if (touchedLines.has(lock.id)) {
        conflicts.push({ id: lock.id, ownerId: lock.ownerId, scope: lock.scope });
      }
      continue;
    }
    if (touchedObjects.has(lock.id) || touchedObjects.has(`obj:${lock.id}`)) {
      conflicts.push({ id: lock.id, ownerId: lock.ownerId, scope: lock.scope });
    }
  }
  return Object.freeze(conflicts);
}

/**
 * Bind a live collaboration room state reader to `session`'s pre-commit lock
 * checker seam; returns a disposer that removes this binding.
 */
export function bindCollaborationLockChecker(
  session: EditorSession,
  getState: () => Pick<CollaborationState, "roomId" | "memberId" | "locks">,
  now: () => number = Date.now,
): () => void {
  return registerSessionLockChecker(session, (before, after, affectedObjectIds) =>
    findCollaborationLockConflicts(getState(), before, after, affectedObjectIds, now()),
  );
}
