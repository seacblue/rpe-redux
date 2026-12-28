/**
 * Owns the mounted selection session binding and document-switch subscription.
 *
 * Kept separate from `api.ts` so UI surfaces such as the AI activity panel can
 * rebind their history subscriptions whenever the active `EditorSession`
 * connects, disconnects, or swaps documents.
 */
import { createLateBound } from "../../utils/lateBound.ts";
import type { EditorSession } from "../session/session.ts";

const selectionSessionBinding = createLateBound<() => EditorSession>();
const selectionSessionListeners = new Set<() => void>();

/** Notify mounted observers whenever the bound `EditorSession` connects, disconnects, or swaps. */
export function notifySelectionSessionChange(): void {
  for (const listener of [...selectionSessionListeners]) {
    try {
      listener();
    } catch (error) {
      console.error("Selection session listener failed", error);
    }
  }
}

/** Bind the active session getter and optional session-replacement subscription. */
export function bindSelectionSession(
  getSession: () => EditorSession,
  subscribeSession?: (listener: () => void) => () => void,
): () => void {
  const disconnectSession = selectionSessionBinding.bind(getSession);
  const stopHostSession = subscribeSession?.(() => notifySelectionSessionChange());
  notifySelectionSessionChange();
  return () => {
    stopHostSession?.();
    disconnectSession();
    notifySelectionSessionChange();
  };
}

/** Subscribe to active `EditorSession` attachment, detachment, and document-switch replacements. */
export function subscribeSelectionSession(listener: () => void): () => void {
  selectionSessionListeners.add(listener);
  return () => {
    selectionSessionListeners.delete(listener);
  };
}

/** Internal editor seam for host-owned declarative steps; not part of the plugin facade. */
export function getSelectionSession(): EditorSession | null {
  return selectionSessionBinding.value()?.() ?? null;
}
