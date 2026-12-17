/**
 * Shared selection and navigation for the Extension scripts pane and workbench.
 *
 * The narrow Scripts inspector and the workbench list both write here so a
 * script opened from either surface becomes the workbench's current detail.
 * Registration changes remain owned by the script registry.
 */
import type { ExtensionScriptSnapshot } from "../../../../../core/extensions/scripts.ts";
import type { EditorRuntime } from "../../workspace/runtime/composition/EditorRuntime.tsx";
import { expandWorkspaceMode } from "../../workspace/container/workspaceModeActions.ts";
import { openInspector } from "../controller.ts";
const listeners = new Set<() => void>();
let selectedId: string | null = null;

/** Publish the script shown in the workbench, or clear the selection. */
export function selectWorkbenchScript(id: string | null): void {
  if (selectedId === id) {
    return;
  }
  selectedId = id;
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Read the currently selected workbench script id. */
export function workbenchScriptId(): string | null {
  return selectedId;
}

/** Subscribe to workbench selection changes. */
export function subscribeWorkbenchScript(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Select a script and show it in the expanded workbench. */
export function openScriptWorkbench(
  script: ExtensionScriptSnapshot,
  runtime: EditorRuntime | null,
): void {
  selectWorkbenchScript(script.id);
  if (!runtime) {
    openInspector("script-workbench");
    return;
  }
  if (runtime.ui.activeInspector.get() !== "script-workbench") {
    openInspector("script-workbench", runtime.ui.activeInspector);
  }
  expandWorkspaceMode("script-workbench", runtime);
}
