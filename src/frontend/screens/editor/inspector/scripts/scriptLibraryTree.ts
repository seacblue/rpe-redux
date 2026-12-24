/**
 * Persistent local script folders and script entries for the Scripts inspector.
 *
 * Every user script is one standalone script folder. On desktop the native host
 * stores `user-data/scripts/<id>/{script.json,i18n.json,index.js}`; the shared
 * values preference section mirrors the tree and remains the browser fallback.
 * Local scripts are projected into the standalone script registry so shortcut
 * commands and whole-script execution stay live while the app runs.
 */
import { getLanguage, type Language } from "../../../../../i18n/index.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../../../../core/state/preferences.ts";
import type { Shortcut, ShortcutScope } from "../../../../../core/shortcuts/types.ts";
import type { ExtensionParameterSchema } from "../../../../../core/scripts/parameters.ts";
import { scriptRegistry, type ScriptDisposer } from "../../../../../core/scripts/scriptRegistry.ts";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import {
  normalizeScriptTranslations,
  type ExtensionTranslations,
} from "../../../../../core/scripts/i18n.ts";
import { isRecord } from "../../../../../core/utils/guards.ts";
import {
  hasScriptFolderHost,
  listScriptFolders,
  removeScriptFolder,
  saveScriptFolder,
} from "../../../../platform/scriptFolderStore.ts";
import { normalizeScriptParameterSchema } from "./scriptParameterModel.ts";
import {
  countNoticeReferences,
  ensureNoticeCatalog,
  hasScriptCatalogText,
  normalizeLocalScriptTranslations,
  pruneUnusedGeneratedNotices,
  rawScriptText,
  resolvedScriptText,
  SCRIPT_DESCRIPTION_KEY,
  SCRIPT_NAME_KEY,
  setScriptCatalogText,
} from "./scriptI18nModel.ts";

const LIBRARY_TREE_KEY = "scripts.libraryTree";

/** One user-created folder in the local Scripts tree. */
export interface ScriptLibraryFolder {
  readonly id: string;
  readonly name: string;
}

/** One user-created standalone script; an empty folder id belongs to "My scripts". */
export interface ScriptLibraryScript {
  readonly id: string;
  /** Source-language display name derived from `translations[nameKey]`. */
  readonly name: string;
  readonly description?: string;
  /** Fixed/hidden catalog id holding the display name. */
  readonly nameKey: string;
  /** Hidden catalog id holding the optional description. */
  readonly descriptionKey?: string;
  readonly sourceLanguage: Language;
  /** Raw author-provided translation catalogs; fallback is computed on read. */
  readonly translations: ExtensionTranslations;
  readonly folderId: string;
  readonly steps?: readonly ExtensionScriptStep[];
  /** Whole-script source kept beside the declarative steps in the script folder. */
  readonly source?: string;
  readonly parameters?: ExtensionParameterSchema;
  readonly defaultShortcuts?: readonly Shortcut[];
  readonly shortcutScope?: ShortcutScope;
}

/** The persisted local Scripts tree. */
export interface ScriptLibraryTree {
  readonly folders: readonly ScriptLibraryFolder[];
  readonly scripts: readonly ScriptLibraryScript[];
}

/** Kind of user-created entry accepted by the local Scripts tree. */
export type ScriptLibraryEntryKind = "folder" | "script";

/** First reason a proposed local folder or script name cannot be created. */
export type ScriptLibraryNameIssue = "empty" | "duplicate";

const EMPTY_TREE: ScriptLibraryTree = Object.freeze({
  folders: Object.freeze([]),
  scripts: Object.freeze([]),
});

const listeners = new Set<() => void>();
let preferenceUnsubscribe: (() => void) | null = null;
let cachedSignature: string | undefined;
let cachedTree: ScriptLibraryTree = EMPTY_TREE;
let desktopHydrated = false;
let desktopHydration: Promise<void> | null = null;

/** Registered projection of every local script into the standalone registry. */
const registeredScripts = new Map<
  string,
  { readonly dispose: ScriptDisposer; readonly signature: string }
>();

/** Migrate batch steps written before their target became an expression. */
function migrateStoredStep(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  const next: Record<string, unknown> = { ...value };
  if (
    value.op === "batchEdit" &&
    value.target === undefined &&
    (value.object === "notes" || value.object === "events")
  ) {
    next.target = { kind: "member", receiver: { kind: "selection" }, name: value.object };
    delete next.object;
  } else if (value.op === "cloneEvents" && value.target === undefined) {
    next.target = { kind: "member", receiver: { kind: "selection" }, name: "events" };
  }
  for (const key of ["steps", "then", "else", "otherwise"]) {
    if (Array.isArray(next[key])) {
      next[key] = next[key].map(migrateStoredStep);
    }
  }
  return next;
}

/** Accept persisted step JSON only when every entry has a step operation tag. */
function normalizeStoredSteps(value: unknown): readonly ExtensionScriptStep[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  if (!value.every((entry) => isRecord(entry) && typeof entry.op === "string")) {
    return undefined;
  }
  return Object.freeze(value.map(migrateStoredStep) as ExtensionScriptStep[]);
}

/** Accept persisted shortcut defaults only when they have a string key. */
function normalizeStoredShortcuts(value: unknown): readonly Shortcut[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const shortcuts: Shortcut[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.key !== "string" || entry.key.length === 0) {
      continue;
    }
    const modifiers = Array.isArray(entry.modifiers)
      ? entry.modifiers.filter(
          (item): item is NonNullable<Shortcut["modifiers"]>[number] =>
            item === "CTRL" ||
            item === "ALT" ||
            item === "SHIFT" ||
            item === "META" ||
            item === "MOD",
        )
      : [];
    const keys = Array.isArray(entry.keys)
      ? entry.keys.filter((item): item is string => typeof item === "string")
      : [];
    shortcuts.push(
      Object.freeze({
        key: entry.key,
        ...(modifiers.length > 0
          ? { modifiers: Object.freeze(modifiers) as Shortcut["modifiers"] }
          : {}),
        ...(keys.length > 0 ? { keys: Object.freeze(keys) } : {}),
      }),
    );
  }
  return shortcuts.length > 0 ? Object.freeze(shortcuts) : undefined;
}

/** Whether raw steps still contain a literal notice needing i18n migration. */
function hasLiteralNotice(steps: readonly ExtensionScriptStep[]): boolean {
  return steps.some((step) => {
    if (step.op === "notice" && typeof step.message === "string") {
      return true;
    }
    if (step.op === "if") {
      return hasLiteralNotice(step.then) || (step.else ? hasLiteralNotice(step.else) : false);
    }
    if (step.op === "repeat" || step.op === "forEach" || step.op === "procedure") {
      return hasLiteralNotice(step.steps);
    }
    return false;
  });
}

/** Accept one persisted script record, migrating legacy plain strings and literal notices. */
function normalizeStoredScript(
  entry: unknown,
  translationsOverride?: unknown,
  fallbackLanguage?: Language,
): ScriptLibraryScript | undefined {
  if (!isRecord(entry)) {
    return undefined;
  }
  if (typeof entry.id !== "string" || !entry.id.trim()) {
    return undefined;
  }
  const sourceLanguage =
    entry.sourceLanguage === "en" || entry.sourceLanguage === "zh"
      ? entry.sourceLanguage
      : (fallbackLanguage ?? getLanguage());
  const rawTranslations =
    translationsOverride !== undefined
      ? translationsOverride
      : entry.translations !== undefined
        ? entry.translations
        : entry.i18n;
  const stepData = normalizeStoredSteps(entry.steps);
  const rawSteps = stepData ?? [];
  const rawName = entry.name !== undefined ? entry.name : entry.label;
  const normalized = normalizeLocalScriptTranslations(
    rawTranslations,
    rawName,
    entry.description,
    entry.id,
    sourceLanguage,
  );
  if (!normalized) {
    return undefined;
  }
  const noticeCatalog = ensureNoticeCatalog(
    rawSteps,
    normalized.translations,
    normalized.sourceLanguage,
    { scriptId: entry.id, deterministic: true },
  );
  const steps = noticeCatalog.steps;
  const translations = normalizeScriptTranslations(noticeCatalog.translations) ?? {};
  const source = typeof entry.source === "string" ? entry.source : undefined;
  const parameters = normalizeScriptParameterSchema(entry.parameters);
  const defaultShortcuts = normalizeStoredShortcuts(entry.defaultShortcuts);
  const shortcutScope =
    entry.shortcutScope === "app" ||
    entry.shortcutScope === "instrument" ||
    entry.shortcutScope === "workspace" ||
    entry.shortcutScope === "editor" ||
    entry.shortcutScope === "surface" ||
    entry.shortcutScope === "modal"
      ? entry.shortcutScope
      : undefined;
  const descriptionKey = normalized.descriptionKey;
  const description = descriptionKey
    ? resolvedScriptText(
        translations,
        normalized.sourceLanguage,
        descriptionKey,
        normalized.sourceLanguage,
      )
    : undefined;
  return Object.freeze({
    id: entry.id,
    name:
      resolvedScriptText(
        translations,
        normalized.sourceLanguage,
        normalized.nameKey,
        normalized.sourceLanguage,
      ) ?? normalized.name,
    ...(description === undefined ? {} : { description }),
    nameKey: normalized.nameKey,
    ...(descriptionKey === undefined ? {} : { descriptionKey }),
    sourceLanguage: normalized.sourceLanguage,
    translations,
    folderId: typeof entry.folderId === "string" ? entry.folderId : "",
    ...(stepData === undefined ? {} : { steps }),
    ...(source === undefined ? {} : { source }),
    ...(parameters === undefined ? {} : { parameters }),
    ...(defaultShortcuts === undefined ? {} : { defaultShortcuts }),
    ...(shortcutScope === undefined ? {} : { shortcutScope }),
  });
}

/** Validate stored preference data and discard entries that cannot be displayed. */
function normalizeTree(value: unknown): ScriptLibraryTree {
  if (!isRecord(value)) {
    return EMPTY_TREE;
  }
  const folders: ScriptLibraryFolder[] = [];
  const folderIds = new Set<string>();
  if (Array.isArray(value.folders)) {
    for (const entry of value.folders) {
      if (
        !isRecord(entry) ||
        typeof entry.id !== "string" ||
        !entry.id.trim() ||
        typeof entry.name !== "string" ||
        !entry.name.trim() ||
        folderIds.has(entry.id)
      ) {
        continue;
      }
      folderIds.add(entry.id);
      folders.push(Object.freeze({ id: entry.id, name: entry.name.trim() }));
    }
  }
  const scripts: ScriptLibraryScript[] = [];
  const scriptIds = new Set<string>();
  if (Array.isArray(value.scripts)) {
    for (const entry of value.scripts) {
      const script = normalizeStoredScript(entry);
      if (!script || scriptIds.has(script.id)) {
        continue;
      }
      scriptIds.add(script.id);
      scripts.push(
        Object.freeze({
          ...script,
          folderId: folderIds.has(script.folderId) ? script.folderId : "",
        }),
      );
    }
  }
  if (!folders.length && !scripts.length) {
    return EMPTY_TREE;
  }
  return Object.freeze({
    folders: Object.freeze(folders),
    scripts: Object.freeze(scripts),
  });
}

/** Read the current values-section object without replacing sibling keys. */
function readValuesSection(): Record<string, unknown> {
  const stored = preferences.read<unknown>(PREFERENCE_SECTIONS.values, null);
  return isRecord(stored) ? stored : {};
}

/** Serialize one runtime script into the persisted tree record. */
function storedScriptRecord(script: ScriptLibraryScript): Record<string, unknown> {
  const descriptionKey =
    script.descriptionKey && hasScriptCatalogText(script.translations, script.descriptionKey)
      ? script.descriptionKey
      : undefined;
  return {
    id: script.id,
    folderId: script.folderId,
    name: { key: script.nameKey },
    ...(descriptionKey === undefined ? {} : { description: { key: descriptionKey } }),
    sourceLanguage: script.sourceLanguage,
    translations: script.translations,
    ...(script.parameters === undefined ? {} : { parameters: script.parameters }),
    ...(script.steps === undefined ? {} : { steps: script.steps }),
    ...(script.source === undefined ? {} : { source: script.source }),
    ...(script.defaultShortcuts === undefined ? {} : { defaultShortcuts: script.defaultShortcuts }),
    ...(script.shortcutScope === undefined ? {} : { shortcutScope: script.shortcutScope }),
  };
}

/** Serialize one runtime tree for the preference mirror. */
function storedTree(tree: ScriptLibraryTree): Record<string, unknown> {
  return {
    folders: tree.folders,
    scripts: tree.scripts.map(storedScriptRecord),
  };
}

/** Rebuild the cached immutable snapshot when this one preference key changes. */
function refreshTree(): boolean {
  const raw = readValuesSection()[LIBRARY_TREE_KEY];
  const signature = JSON.stringify(raw ?? null);
  if (cachedSignature === signature) {
    return false;
  }
  cachedSignature = signature;
  cachedTree = normalizeTree(raw);
  syncRegisteredScripts(cachedTree);
  return true;
}

/** Project local scripts into the standalone registry so shortcuts and runs stay live. */
function syncRegisteredScripts(tree: ScriptLibraryTree): void {
  const seen = new Set<string>();
  for (const script of tree.scripts) {
    seen.add(script.id);
    const signature = JSON.stringify(script);
    if (registeredScripts.get(script.id)?.signature === signature) {
      continue;
    }
    registeredScripts.get(script.id)?.dispose();
    try {
      const descriptionKey =
        script.descriptionKey && hasScriptCatalogText(script.translations, script.descriptionKey)
          ? script.descriptionKey
          : undefined;
      const dispose = scriptRegistry.register({
        id: script.id,
        label: { key: script.nameKey },
        ...(descriptionKey === undefined ? {} : { description: { key: descriptionKey } }),
        nameKey: script.nameKey,
        ...(descriptionKey === undefined ? {} : { descriptionKey }),
        translations: script.translations,
        sourceLanguage: script.sourceLanguage,
        ...(script.parameters === undefined ? {} : { parameters: script.parameters }),
        ...(script.source === undefined ? {} : { source: script.source }),
        ...(script.defaultShortcuts === undefined
          ? {}
          : { defaultShortcuts: script.defaultShortcuts }),
        ...(script.shortcutScope === undefined ? {} : { shortcutScope: script.shortcutScope }),
        steps: script.steps ?? [],
        folderId: script.folderId,
        builtin: false,
      });
      registeredScripts.set(script.id, { dispose, signature });
    } catch (error) {
      console.warn("[redux.scripts] local script could not be registered", {
        id: script.id,
        error,
      });
    }
  }
  for (const [id, registration] of [...registeredScripts]) {
    if (!seen.has(id)) {
      registration.dispose();
      registeredScripts.delete(id);
    }
  }
}

/** The folder manifest persisted beside `i18n.json` and the optional source file. */
function manifestOf(script: ScriptLibraryScript): Record<string, unknown> {
  const descriptionKey =
    script.descriptionKey && hasScriptCatalogText(script.translations, script.descriptionKey)
      ? script.descriptionKey
      : undefined;
  return {
    id: script.id,
    name: { key: script.nameKey },
    ...(descriptionKey === undefined ? {} : { description: { key: descriptionKey } }),
    sourceLanguage: script.sourceLanguage,
    folderId: script.folderId,
    ...(script.parameters === undefined ? {} : { parameters: script.parameters }),
    ...(script.steps === undefined ? {} : { steps: script.steps }),
    ...(script.defaultShortcuts === undefined ? {} : { defaultShortcuts: script.defaultShortcuts }),
    ...(script.shortcutScope === undefined ? {} : { shortcutScope: script.shortcutScope }),
  };
}

/** Mirror one tree to desktop script folders without blocking preference updates. */
function persistFolders(previous: ScriptLibraryTree, next: ScriptLibraryTree): void {
  if (!hasScriptFolderHost()) {
    return;
  }
  const before = new Map(previous.scripts.map((script) => [script.id, JSON.stringify(script)]));
  const after = new Map(next.scripts.map((script) => [script.id, JSON.stringify(script)]));
  for (const script of next.scripts) {
    if (before.get(script.id) === after.get(script.id)) {
      continue;
    }
    void saveScriptFolder(
      script.id,
      manifestOf(script),
      script.translations,
      script.source ?? null,
    ).catch((error) => {
      console.warn("[redux.scripts] could not save script folder", { id: script.id, error });
    });
  }
  for (const id of before.keys()) {
    if (!after.has(id)) {
      void removeScriptFolder(id).catch((error) => {
        console.warn("[redux.scripts] could not remove script folder", { id, error });
      });
    }
  }
}

/** Publish an explicit tree update without touching values-section siblings. */
function writeTree(tree: ScriptLibraryTree): void {
  const previous = cachedTree;
  preferences.write(PREFERENCE_SECTIONS.values, {
    ...readValuesSection(),
    [LIBRARY_TREE_KEY]: storedTree(tree),
  });
  refreshTree();
  persistFolders(previous, tree);
}

/** Hydrate desktop script folders once, migrating legacy preference entries on first use. */
function hydrateDesktopFolders(): void {
  if (!hasScriptFolderHost() || desktopHydrated || desktopHydration) {
    return;
  }
  desktopHydration = (async () => {
    try {
      const records = await listScriptFolders();
      if (records.length === 0) {
        if (cachedTree.scripts.length > 0) {
          for (const script of cachedTree.scripts) {
            await saveScriptFolder(
              script.id,
              manifestOf(script),
              script.translations,
              script.source ?? null,
            );
          }
        }
      } else {
        const migrated: ScriptLibraryScript[] = [];
        const scripts = records
          .map((record) => {
            const manifest = isRecord(record.manifest) ? record.manifest : {};
            if (manifest.id !== record.id) {
              return undefined;
            }
            const script = normalizeStoredScript(
              {
                ...manifest,
                id: record.id,
                source: record.source,
              },
              record.translations,
            );
            if (!script) {
              return undefined;
            }
            const rawSteps = normalizeStoredSteps(manifest.steps) ?? [];
            if (
              record.translations === undefined ||
              typeof manifest.name !== "object" ||
              (manifest.description !== undefined && typeof manifest.description !== "object") ||
              typeof manifest.sourceLanguage !== "string" ||
              hasLiteralNotice(rawSteps)
            ) {
              migrated.push(script);
            }
            return script;
          })
          .filter((script): script is ScriptLibraryScript => script !== undefined);
        const next = normalizeTree({ folders: cachedTree.folders, scripts });
        preferences.write(PREFERENCE_SECTIONS.values, {
          ...readValuesSection(),
          [LIBRARY_TREE_KEY]: storedTree(next),
        });
        refreshTree();
        for (const script of migrated) {
          await saveScriptFolder(
            script.id,
            manifestOf(script),
            script.translations,
            script.source ?? null,
          );
        }
        for (const listener of [...listeners]) {
          listener();
        }
      }
    } catch (error) {
      console.warn("[redux.scripts] could not load script folders", { error });
    } finally {
      desktopHydrated = true;
      desktopHydration = null;
    }
  })();
}

/** Create a collision-resistant local id, with a fallback for older WebViews. */
function createId(prefix: string): string {
  const random =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

/** Compare names case-insensitively after trimming. */
function sameName(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase();
}

/** Return the first rule a folder or script name violates. */
export function scriptLibraryNameIssue(
  kind: ScriptLibraryEntryKind,
  name: string,
  folderId = "",
  tree = getScriptLibraryTree(),
): ScriptLibraryNameIssue | null {
  const trimmed = name.trim();
  if (!trimmed) {
    return "empty";
  }
  if (kind === "folder") {
    return tree.folders.some((folder) => sameName(folder.name, trimmed)) ? "duplicate" : null;
  }
  const targetFolderId = tree.folders.some((folder) => folder.id === folderId) ? folderId : "";
  return tree.scripts.some(
    (script) => script.folderId === targetFolderId && sameName(script.name, trimmed),
  )
    ? "duplicate"
    : null;
}

/** Return the latest immutable local Scripts tree snapshot. */
export function getScriptLibraryTree(): ScriptLibraryTree {
  refreshTree();
  hydrateDesktopFolders();
  return cachedTree;
}

/** Subscribe to additions, durable refreshes, and desktop hydration. */
export function subscribeScriptLibraryTree(listener: () => void): () => void {
  listeners.add(listener);
  if (!preferenceUnsubscribe) {
    preferenceUnsubscribe = preferences.subscribe(PREFERENCE_SECTIONS.values, () => {
      if (!refreshTree()) {
        return;
      }
      for (const current of [...listeners]) {
        current();
      }
    });
  }
  hydrateDesktopFolders();
  return () => {
    listeners.delete(listener);
    if (!listeners.size && preferenceUnsubscribe) {
      preferenceUnsubscribe();
      preferenceUnsubscribe = null;
    }
  };
}

/** Add a local folder and return the immutable entry written to storage. */
export function createScriptLibraryFolder(name: string): ScriptLibraryFolder {
  const trimmed = name.trim();
  const tree = getScriptLibraryTree();
  const issue = scriptLibraryNameIssue("folder", trimmed, "", tree);
  if (issue === "empty") {
    throw new Error("Script folder name is required");
  }
  if (issue === "duplicate") {
    throw new Error("A script folder with this name already exists");
  }
  const folder: ScriptLibraryFolder = Object.freeze({
    id: createId("folder"),
    name: trimmed,
  });
  writeTree({ ...tree, folders: [...tree.folders, folder] });
  return folder;
}

/** Add a local script to one folder, falling back to "My scripts". */
export function createScriptLibraryScript(
  name: string,
  folderId: string,
  sourceLanguage: Language = getLanguage(),
): ScriptLibraryScript {
  const trimmed = name.trim();
  const tree = getScriptLibraryTree();
  const targetFolderId = tree.folders.some((folder) => folder.id === folderId) ? folderId : "";
  const issue = scriptLibraryNameIssue("script", trimmed, folderId, tree);
  if (issue === "empty") {
    throw new Error("Script name is required");
  }
  if (issue === "duplicate") {
    throw new Error("A script with this name already exists in the folder");
  }
  const translations = setScriptCatalogText({}, sourceLanguage, SCRIPT_NAME_KEY, trimmed);
  const script: ScriptLibraryScript = Object.freeze({
    id: createId("script"),
    name: trimmed,
    nameKey: SCRIPT_NAME_KEY,
    sourceLanguage,
    translations,
    folderId: targetFolderId,
  });
  writeTree({ ...tree, scripts: [...tree.scripts, script] });
  return script;
}

/**
 * Persist a local script's steps, whole-script source, parameters, i18n
 * catalogs, or default shortcuts in one tree write. Omitted fields stay
 * unchanged; null clears optional fields.
 */
export function updateScriptLibraryScriptProgram(
  id: string,
  patch: {
    readonly steps?: readonly ExtensionScriptStep[];
    readonly source?: string | null;
    readonly parameters?: ExtensionParameterSchema | null;
    readonly defaultShortcuts?: readonly Shortcut[] | null;
    readonly shortcutScope?: ShortcutScope | null;
    readonly translations?: ExtensionTranslations;
    readonly sourceLanguage?: Language;
  },
): ScriptLibraryScript {
  const tree = getScriptLibraryTree();
  const index = tree.scripts.findIndex((script) => script.id === id);
  if (index < 0) {
    throw new Error("Script library entry was not found");
  }
  const current = tree.scripts[index];
  let steps = patch.steps === undefined ? current.steps : normalizeStoredSteps(patch.steps);
  if (patch.steps !== undefined && steps === undefined) {
    throw new Error("Script steps must contain only step records");
  }
  const source =
    patch.source === undefined ? current.source : patch.source === null ? undefined : patch.source;
  const parameters =
    patch.parameters === undefined
      ? current.parameters
      : patch.parameters === null
        ? undefined
        : normalizeScriptParameterSchema(patch.parameters);
  const defaultShortcuts =
    patch.defaultShortcuts === undefined
      ? current.defaultShortcuts
      : patch.defaultShortcuts === null
        ? undefined
        : normalizeStoredShortcuts(patch.defaultShortcuts);
  const shortcutScope =
    patch.shortcutScope === undefined
      ? current.shortcutScope
      : patch.shortcutScope === null
        ? undefined
        : patch.shortcutScope;
  const sourceLanguage = patch.sourceLanguage ?? current.sourceLanguage;
  let rawTranslations =
    patch.translations === undefined
      ? current.translations
      : (normalizeScriptTranslations(patch.translations) ?? {});
  if (sourceLanguage !== current.sourceLanguage) {
    const previousName = resolvedScriptText(
      current.translations,
      current.sourceLanguage,
      current.nameKey,
      current.sourceLanguage,
    );
    if (previousName && !rawScriptText(rawTranslations, sourceLanguage, current.nameKey)) {
      rawTranslations = setScriptCatalogText(
        rawTranslations,
        sourceLanguage,
        current.nameKey,
        previousName,
      );
    }
  }

  const ensuredSteps = ensureNoticeCatalog(steps ?? [], rawTranslations, sourceLanguage, {
    scriptId: id,
  });
  steps = ensuredSteps.steps;
  const translations = pruneUnusedGeneratedNotices(ensuredSteps.translations, steps ?? []);

  const nameKey = current.nameKey;
  if (!resolvedScriptText(translations, sourceLanguage, nameKey, sourceLanguage)) {
    throw new Error("Script name is required");
  }
  let descriptionKey = current.descriptionKey;
  if (descriptionKey === undefined && hasScriptCatalogText(translations, SCRIPT_DESCRIPTION_KEY)) {
    descriptionKey = SCRIPT_DESCRIPTION_KEY;
  }
  const name =
    resolvedScriptText(translations, sourceLanguage, nameKey, sourceLanguage) ?? current.name;
  const description =
    descriptionKey === undefined
      ? undefined
      : resolvedScriptText(translations, sourceLanguage, descriptionKey, sourceLanguage);
  const next: ScriptLibraryScript = Object.freeze({
    id: current.id,
    name,
    ...(description === undefined ? {} : { description }),
    nameKey,
    ...(descriptionKey === undefined ? {} : { descriptionKey }),
    sourceLanguage,
    translations,
    folderId: current.folderId,
    ...(steps === undefined ? {} : { steps }),
    ...(source === undefined ? {} : { source }),
    ...(parameters === undefined ? {} : { parameters }),
    ...(defaultShortcuts === undefined ? {} : { defaultShortcuts }),
    ...(shortcutScope === undefined ? {} : { shortcutScope }),
  });
  const scripts = [...tree.scripts];
  scripts[index] = next;
  writeTree({ ...tree, scripts });
  return next;
}

/** Count authored notices referencing one hidden catalog key (for future management UI). */
export function scriptNoticeReferenceCount(script: ScriptLibraryScript, key: string): number {
  return countNoticeReferences(script.steps ?? [], key);
}
