/**
 * Shared selection and navigation for the single Extension Scripts page.
 *
 * Its compact list, expanded browser list, and detail header all write here so
 * the same list selects the workbench detail shown inside the Scripts page.
 * Registration changes remain owned by the script registry.
 */
import type { EditorRuntime } from "../../workspace/runtime/composition/EditorRuntime.tsx";
import {
  collapseWorkspaceMode,
  expandWorkspaceMode,
} from "../../workspace/container/workspaceModeActions.ts";
import { openInspector } from "../controller.ts";
const listeners = new Set<() => void>();
let selectedId: string | null = null;

/** Stable workbench id for the restored macro recorder entry. */
export const MACRO_RECORDER_WORKBENCH_ID = "__macro-recorder__";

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
  script: { readonly id: string },
  runtime: EditorRuntime | null,
): void {
  selectWorkbenchScript(script.id);
  if (!runtime) {
    openInspector("scripts");
    return;
  }
  if (runtime.ui.activeInspector.get() !== "scripts") {
    openInspector("scripts", runtime.ui.activeInspector);
  }
  expandWorkspaceMode("scripts", runtime);
}

/** Open the restored macro recorder inside the Scripts workbench. */
export function openMacroRecorderWorkbench(runtime: EditorRuntime | null): void {
  selectWorkbenchScript(MACRO_RECORDER_WORKBENCH_ID);
  if (!runtime) {
    openInspector("scripts");
    return;
  }
  if (runtime.ui.activeInspector.get() !== "scripts") {
    openInspector("scripts", runtime.ui.activeInspector);
  }
  expandWorkspaceMode("scripts", runtime);
}

/** Clear the inspected script and return the Scripts page to its compact list. */
export function closeScriptWorkbench(runtime: EditorRuntime | null): void {
  selectWorkbenchScript(null);
  if (runtime) {
    collapseWorkspaceMode(runtime);
  }
}
