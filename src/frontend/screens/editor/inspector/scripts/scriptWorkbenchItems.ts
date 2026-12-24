/**
 * Projection of registered standalone script snapshots into one workbench item
 * shape shared by the tree, compact selection, and detail page.
 */
import type { ScriptSnapshot } from "../../../../../core/scripts/scriptRegistry.ts";
import type { ExtensionTranslations } from "../../../../../core/scripts/i18n.ts";
import type { Language } from "../../../../../i18n/index.ts";
import type { ScriptLibraryScript, ScriptLibraryTree } from "./scriptLibraryTree.ts";

/** One script visible in the Scripts tree and workbench. */
export interface ScriptWorkbenchItem {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly ownerLabel: string;
  readonly local: boolean;
  readonly builtin: boolean;
  readonly folderId?: string;
  readonly steps: NonNullable<ScriptSnapshot["steps"]>;
  readonly parameters?: NonNullable<ScriptSnapshot["parameters"]>;
  readonly source?: string;
  readonly translations?: ExtensionTranslations;
  readonly sourceLanguage: Language;
  readonly nameKey?: string;
  readonly descriptionKey?: string;
  /** Stable command id in the shared shortcut editor. */
  readonly shortcutId: string;
}

/** Convert one registered standalone script into the shared display item. */
export function scriptWorkbenchItem(
  script: ScriptSnapshot,
  translateRaw: (key: string) => string,
  localLabel: string,
  builtinLabel: string,
): ScriptWorkbenchItem {
  const label = translateRaw(script.label);
  return {
    id: script.id,
    label,
    ...(script.description ? { description: translateRaw(script.description) } : {}),
    ownerLabel: script.builtin ? builtinLabel : localLabel,
    local: script.builtin !== true,
    builtin: script.builtin === true,
    ...(script.folderId === undefined ? {} : { folderId: script.folderId }),
    steps: script.steps,
    ...(script.parameters ? { parameters: script.parameters } : {}),
    ...(script.source ? { source: script.source } : {}),
    ...(script.translations ? { translations: script.translations } : {}),
    sourceLanguage: script.sourceLanguage,
    ...(script.nameKey === undefined ? {} : { nameKey: script.nameKey }),
    ...(script.descriptionKey === undefined ? {} : { descriptionKey: script.descriptionKey }),
    shortcutId: script.shortcutId,
  };
}

/** Return whether a workbench id names one user-created local script. */
export function localScriptRecordId(workbenchId: string, tree?: ScriptLibraryTree): string | null {
  if (!tree) {
    return null;
  }
  return tree.scripts.some((script) => script.id === workbenchId) ? workbenchId : null;
}

/** Find the persisted local script behind one workbench item. */
export function localLibraryScript(
  workbenchId: string,
  tree: ScriptLibraryTree,
): ScriptLibraryScript | undefined {
  return tree.scripts.find((script) => script.id === workbenchId);
}

/** Project every registered standalone script for list and detail lookup. */
export function listScriptWorkbenchItems(
  scripts: readonly ScriptSnapshot[],
  translateRaw: (key: string) => string,
  localLabel: string,
  builtinLabel: string,
): readonly ScriptWorkbenchItem[] {
  return scripts.map((script) =>
    scriptWorkbenchItem(script, translateRaw, localLabel, builtinLabel),
  );
}
