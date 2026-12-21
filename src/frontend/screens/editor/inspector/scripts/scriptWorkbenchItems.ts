/**
 * Projection of Extension and local script records into one workbench item
 * shape shared by the tree, compact selection, and detail page.
 */
import type { ExtensionScriptSnapshot } from "../../../../../core/extensions/scripts.ts";
import type { ExtensionText } from "../../../../../core/scripts/i18n.ts";
import { resolveExtensionText } from "../../../../../core/scripts/i18n.ts";
import type { ScriptLibraryScript, ScriptLibraryTree } from "./scriptLibraryTree.ts";

const LOCAL_SCRIPT_ID_PREFIX = "local:";

/** Return the stored library id for a workbench item, or null for an Extension script. */
export function localScriptRecordId(workbenchId: string): string | null {
  return workbenchId.startsWith(LOCAL_SCRIPT_ID_PREFIX)
    ? workbenchId.slice(LOCAL_SCRIPT_ID_PREFIX.length)
    : null;
}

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
  /** Localized package text resolver for read-only Extension parameter summaries. */
  readonly resolveParameterText?: (text: ExtensionText) => string;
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
    resolveParameterText: (text) =>
      resolveExtensionText(script.owner, script.manifest.translations, text),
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
    steps: script.steps ?? [],
    ...(script.parameters === undefined ? {} : { parameters: script.parameters }),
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
