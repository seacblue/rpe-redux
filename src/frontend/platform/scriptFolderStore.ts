/**
 * Desktop bridge for user-created script folders.
 *
 * Each script is stored under `user-data/scripts/<id>/` as `script.json` plus
 * an optional whole-script `index.js`. The browser preview keeps its preference
 * fallback in `scriptLibraryTree`; these calls are no-ops outside desktop.
 */
import { invoke } from "@tauri-apps/api/core";

/** One script folder returned by the native sidecar. */
export interface ScriptFolderRecord {
  readonly id: string;
  readonly manifest: unknown;
  readonly translations?: unknown;
  readonly source?: string;
}

/** Whether the current host owns a Tauri native bridge. */
export function hasScriptFolderHost(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** List persisted script folders when the desktop host is active. */
export async function listScriptFolders(): Promise<readonly ScriptFolderRecord[]> {
  if (!hasScriptFolderHost()) {
    return [];
  }
  return invoke<readonly ScriptFolderRecord[]>("list_scripts");
}

/** Write one whole script folder atomically. */
export async function saveScriptFolder(
  id: string,
  manifest: unknown,
  translations: unknown,
  source: string | null,
): Promise<void> {
  if (!hasScriptFolderHost()) {
    return;
  }
  await invoke("save_script", {
    id,
    manifest: JSON.stringify(manifest),
    translations: translations === undefined ? null : JSON.stringify(translations),
    source,
  });
}

/** Delete one script folder when the desktop host is active. */
export async function removeScriptFolder(id: string): Promise<void> {
  if (!hasScriptFolderHost()) {
    return;
  }
  await invoke("remove_script", { id });
}
