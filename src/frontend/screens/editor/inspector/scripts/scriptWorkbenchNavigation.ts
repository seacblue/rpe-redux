/**
 * Lightweight navigation seam for opening a specific script directly inside the
 * script workbench's full-workspace secondary page.
 *
 * External features (such as Macro Recorder or command actions) publish a
 * selection key here without coupling to `ScriptsPanel`'s internal React state.
 */
import {
  scriptSelectionKey,
  type ScriptSelection,
} from "../../../../../core/extensions/scriptProjection.ts";

type ScriptNavigationListener = (selectionKey: string) => void;

const listeners = new Set<ScriptNavigationListener>();
let pendingSelectionKey: string | null = null;

/** Request the script workbench to open and auto-expand the target script for editing. */
export function openScriptInWorkbench(selection: ScriptSelection | string): void {
  const key = typeof selection === "string" ? selection : scriptSelectionKey(selection);
  if (!key.trim()) {
    return;
  }
  if (listeners.size === 0) {
    pendingSelectionKey = key;
    return;
  }
  pendingSelectionKey = null;
  for (const listener of [...listeners]) {
    listener(key);
  }
}

/** Take and clear any selection queued before the workbench mounted. */
export function consumePendingScriptWorkbenchNavigation(): string | null {
  const key = pendingSelectionKey;
  pendingSelectionKey = null;
  return key;
}

/** Subscribe to incoming requests to open a script inside the secondary edit page. */
export function subscribeScriptWorkbenchNavigation(listener: ScriptNavigationListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
