/** Stores workbench-owned scripts, folders, and editable copies of registered scripts. */
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";

const storageKey = "rpe-redux.script-workbench.v1";

export interface LibraryScript {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly steps: readonly ExtensionScriptStep[];
}

/** Workbench-owned name and folder overrides for any registered script. */
export interface ScriptLibraryMetadata {
  readonly name: string;
  readonly folder: string;
}

export interface ScriptLibraryState {
  readonly folders: readonly { readonly id: string; readonly name: string }[];
  readonly scripts: readonly LibraryScript[];
  readonly drafts: Readonly<Record<string, readonly ExtensionScriptStep[]>>;
  readonly metadata?: Readonly<Record<string, ScriptLibraryMetadata>>;
}

/** Read the versioned local library, falling back to an empty library. */
export function readScriptLibrary(): ScriptLibraryState {
  try {
    const value = JSON.parse(
      localStorage.getItem(storageKey) ?? "null",
    ) as ScriptLibraryState | null;
    if (value && Array.isArray(value.folders) && Array.isArray(value.scripts) && value.drafts) {
      return value;
    }
  } catch {
    // A missing or unavailable mirror starts with an empty library.
  }
  return { folders: [], scripts: [], drafts: {}, metadata: {} };
}

/** Persist the library snapshot and report whether the browser accepted it. */
export function writeScriptLibrary(library: ScriptLibraryState): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify(library));
    return true;
  } catch {
    return false;
  }
}
