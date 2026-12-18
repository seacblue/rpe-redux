/**
 * Projection of Extension and local script records into one workbench item
 * shape shared by the tree, compact selection, and detail page.
 */
import type { ExtensionScriptSnapshot } from "../../../../../core/extensions/scripts.ts";
import type { ScriptLibraryScript, ScriptLibraryTree } from "./scriptLibraryTree.ts";

const LOCAL_SCRIPT_ID_PREFIX = "local:";

/** One script visible in the Scripts tree and workbench. */
export interface ScriptWorkbenchItem {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly ownerLabel: string;
  readonly local: boolean;
  readonly folderId?: string;
  readonly steps: NonNullable<ExtensionScriptSnapshot["steps"]>;
  readonly parameters?: NonNullable<ExtensionScriptSnapshot["parameters"]>;
  readonly source?: string;
}

/** Build the stable workbench id for one user-created local script. */
export function localScriptWorkbenchId(scriptId: string): string {
  return `${LOCAL_SCRIPT_ID_PREFIX}${scriptId}`;
}

/** Convert one Extension snapshot into the shared display item. */
export function extensionScriptItem(
  script: ExtensionScriptSnapshot,
  translateRaw: (key: string) => string,
): ScriptWorkbenchItem {
  return {
    id: script.id,
    label: translateRaw(script.label),
    ...(script.description ? { description: translateRaw(script.description) } : {}),
    ownerLabel: script.owner,
    local: false,
    steps: script.steps ?? [],
    ...(script.parameters ? { parameters: script.parameters } : {}),
    ...(script.source ? { source: script.source } : {}),
  };
}

/** Convert one persisted local script into the shared display item. */
export function localScriptItem(
  script: ScriptLibraryScript,
  ownerLabel: string,
): ScriptWorkbenchItem {
  return {
    id: localScriptWorkbenchId(script.id),
    label: script.name,
    ownerLabel,
    local: true,
    folderId: script.folderId,
    steps: [],
  };
}

/** Project both script sources in stable order for list and detail lookup. */
export function listScriptWorkbenchItems(
  extensions: readonly ExtensionScriptSnapshot[],
  localTree: ScriptLibraryTree,
  translateRaw: (key: string) => string,
  myScriptsLabel: string,
): readonly ScriptWorkbenchItem[] {
  return [
    ...extensions.map((script) => extensionScriptItem(script, translateRaw)),
    ...localTree.scripts.map((script) => localScriptItem(script, myScriptsLabel)),
  ];
}
