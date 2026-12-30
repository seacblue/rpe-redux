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
const FLOW_GROUP_OFFSETS_STORAGE_PREFIX = "rpe-redux:script-flow-group-offsets:v1:";
const SHORTCUT_MODIFIERS = new Set(["CTRL", "ALT", "SHIFT", "META", "MOD"]);
const SHORTCUT_SCOPES = new Set<ShortcutScope>([
  "app",
  "instrument",
  "workspace",
  "editor",
  "surface",
  "modal",
]);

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
  return Array.isArray(value) &&
    value.every((entry) => isRecord(entry) && typeof entry.op === "string")
    ? Object.freeze(value.map(migrateStoredStep) as ExtensionScriptStep[])
    : undefined;
}

/** Accept persisted shortcut defaults only when they have a string key. */
function normalizeStoredShortcuts(value: unknown): readonly Shortcut[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const shortcuts: Shortcut[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.key !== "string" || !entry.key) {
      continue;
    }
    const modifiers = Array.isArray(entry.modifiers)
      ? entry.modifiers.filter(
          (item): item is NonNullable<Shortcut["modifiers"]>[number] =>
            typeof item === "string" && SHORTCUT_MODIFIERS.has(item),
        )
      : [];
    const keys = Array.isArray(entry.keys)
      ? entry.keys.filter((item): item is string => typeof item === "string")
      : [];
    shortcuts.push(
      Object.freeze({
        key: entry.key,
        ...(modifiers.length
          ? { modifiers: Object.freeze(modifiers) as Shortcut["modifiers"] }
          : {}),
        ...(keys.length ? { keys: Object.freeze(keys) } : {}),
      }),
    );
  }
  return shortcuts.length ? Object.freeze(shortcuts) : undefined;
}

/** Whether raw steps still contain a literal notice needing i18n migration. */
function hasLiteralNotice(steps: readonly ExtensionScriptStep[]): boolean {
  return steps.some(
    (step) =>
      (step.op === "notice" && typeof step.message === "string") ||
      (step.op === "if" &&
        (hasLiteralNotice(step.then) || (step.else ? hasLiteralNotice(step.else) : false))) ||
      ((step.op === "repeat" || step.op === "forEach" || step.op === "procedure") &&
        hasLiteralNotice(step.steps)),
  );
}

/** Build one frozen `ScriptLibraryScript` snapshot omitting undefined optional fields. */
function freezeScriptRecord(fields: ScriptLibraryScript): ScriptLibraryScript {
  return Object.freeze(
    Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
  ) as ScriptLibraryScript;
}

/** Accept one persisted script record, migrating legacy plain strings and literal notices. */
function normalizeStoredScript(
  entry: unknown,
  translationsOverride?: unknown,
  fallbackLanguage?: Language,
): ScriptLibraryScript | undefined {
  if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id.trim()) {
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
  const normalized = normalizeLocalScriptTranslations(
    rawTranslations,
    entry.name !== undefined ? entry.name : entry.label,
    entry.description,
    entry.id,
    sourceLanguage,
  );
  if (!normalized) {
    return undefined;
  }
  const noticeCatalog = ensureNoticeCatalog(
    stepData ?? [],
    normalized.translations,
    normalized.sourceLanguage,
    {
      scriptId: entry.id,
      deterministic: true,
    },
  );
  const translations = normalizeScriptTranslations(noticeCatalog.translations) ?? {};
  const shortcutScope =
    typeof entry.shortcutScope === "string" &&
    SHORTCUT_SCOPES.has(entry.shortcutScope as ShortcutScope)
      ? (entry.shortcutScope as ShortcutScope)
      : undefined;
  const descriptionKey = normalized.descriptionKey;
  return freezeScriptRecord({
    id: entry.id,
    name:
      resolvedScriptText(translations, normalized.sourceLanguage, normalized.nameKey) ??
      normalized.name,
    description: descriptionKey
      ? resolvedScriptText(translations, normalized.sourceLanguage, descriptionKey)
      : undefined,
    nameKey: normalized.nameKey,
    descriptionKey,
    sourceLanguage: normalized.sourceLanguage,
    translations,
    folderId: typeof entry.folderId === "string" ? entry.folderId : "",
    steps: stepData === undefined ? undefined : noticeCatalog.steps,
    source: typeof entry.source === "string" ? entry.source : undefined,
    parameters: normalizeScriptParameterSchema(entry.parameters),
    defaultShortcuts: normalizeStoredShortcuts(entry.defaultShortcuts),
    shortcutScope,
  });
}

/** Validate stored preference data and discard entries that cannot be displayed. */
function normalizeTree(value: unknown): ScriptLibraryTree {
  if (!isRecord(value)) {
    return EMPTY_TREE;
  }
  const folders: ScriptLibraryFolder[] = [];
  const folderIds = new Set<string>();
  for (const entry of Array.isArray(value.folders) ? value.folders : []) {
    if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") {
      continue;
    }
    if (!entry.id.trim() || !entry.name.trim() || folderIds.has(entry.id)) {
      continue;
    }
    folderIds.add(entry.id);
    folders.push(Object.freeze({ id: entry.id, name: entry.name.trim() }));
  }
  const scripts: ScriptLibraryScript[] = [];
  const scriptIds = new Set<string>();
  for (const entry of Array.isArray(value.scripts) ? value.scripts : []) {
    const script = normalizeStoredScript(entry);
    if (!script || scriptIds.has(script.id)) {
      continue;
    }
    scriptIds.add(script.id);
    scripts.push(
      Object.freeze({ ...script, folderId: folderIds.has(script.folderId) ? script.folderId : "" }),
    );
  }
  return !folders.length && !scripts.length
    ? EMPTY_TREE
    : Object.freeze({ folders: Object.freeze(folders), scripts: Object.freeze(scripts) });
}

/** Read the current values-section object without replacing sibling keys. */
function readValuesSection(): Record<string, unknown> {
  const stored = preferences.read<unknown>(PREFERENCE_SECTIONS.values, null);
  return isRecord(stored) ? stored : {};
}

/** Return the script's description key only while at least one catalog carries text for it. */
function activeDescriptionKey(script: ScriptLibraryScript): string | undefined {
  return script.descriptionKey && hasScriptCatalogText(script.translations, script.descriptionKey)
    ? script.descriptionKey
    : undefined;
}

/** Return optional script payload fields shared by preference mirror, folder manifest, and registry. */
function optionalManifestFields(script: ScriptLibraryScript): Partial<ScriptLibraryScript> {
  return {
    ...(script.parameters === undefined ? {} : { parameters: script.parameters }),
    ...(script.steps === undefined ? {} : { steps: script.steps }),
    ...(script.defaultShortcuts === undefined ? {} : { defaultShortcuts: script.defaultShortcuts }),
    ...(script.shortcutScope === undefined ? {} : { shortcutScope: script.shortcutScope }),
  };
}

/** Serialize one runtime tree for the preference mirror. */
function storedTree(tree: ScriptLibraryTree): Record<string, unknown> {
  return {
    folders: tree.folders,
    scripts: tree.scripts.map((script) => ({
      ...manifestOf(script),
      translations: script.translations,
      ...(script.source === undefined ? {} : { source: script.source }),
    })),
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
    registeredScripts.delete(script.id);
    try {
      const descriptionKey = activeDescriptionKey(script);
      const dispose = scriptRegistry.register({
        id: script.id,
        label: { key: script.nameKey },
        ...(descriptionKey === undefined
          ? {}
          : { description: { key: descriptionKey }, descriptionKey }),
        nameKey: script.nameKey,
        translations: script.translations,
        sourceLanguage: script.sourceLanguage,
        ...(script.source === undefined ? {} : { source: script.source }),
        ...optionalManifestFields(script),
        steps: script.steps ?? [],
        folderId: script.folderId,
        builtin: false,
      });
      registeredScripts.set(script.id, { dispose, signature });
    } catch (error) {
      registeredScripts.delete(script.id);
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
  const descriptionKey = activeDescriptionKey(script);
  return {
    id: script.id,
    name: { key: script.nameKey },
    ...(descriptionKey === undefined ? {} : { description: { key: descriptionKey } }),
    sourceLanguage: script.sourceLanguage,
    folderId: script.folderId,
    ...optionalManifestFields(script),
  };
}

/** Save one local script folder through the desktop store adapter. */
function persistOneScriptFolder(script: ScriptLibraryScript): Promise<void> {
  return saveScriptFolder(
    script.id,
    manifestOf(script),
    script.translations,
    script.source ?? null,
  );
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
    void persistOneScriptFolder(script).catch((error) => {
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
        for (const script of cachedTree.scripts) {
          await persistOneScriptFolder(script);
        }
        return;
      }
      const migrated: ScriptLibraryScript[] = [];
      const scripts: ScriptLibraryScript[] = [];
      for (const record of records) {
        const manifest = isRecord(record.manifest) ? record.manifest : {};
        if (manifest.id !== record.id) {
          continue;
        }
        const script = normalizeStoredScript(
          { ...manifest, id: record.id, source: record.source },
          record.translations,
        );
        if (!script) {
          continue;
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
        scripts.push(script);
      }
      const next = normalizeTree({ folders: cachedTree.folders, scripts });
      preferences.write(PREFERENCE_SECTIONS.values, {
        ...readValuesSection(),
        [LIBRARY_TREE_KEY]: storedTree(next),
      });
      refreshTree();
      for (const script of migrated) {
        await persistOneScriptFolder(script);
      }
      for (const listener of [...listeners]) {
        listener();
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

/** Remove saved flow canvas group offsets for one deleted script without failing when storage is unavailable. */
function clearFlowGroupOffsets(id: string): void {
  try {
    globalThis.localStorage?.removeItem(`${FLOW_GROUP_OFFSETS_STORAGE_PREFIX}${id}`);
  } catch {
    // Embedded or test environments may omit or restrict localStorage.
  }
}

/** Return the first rule a folder or script name violates. */
export function scriptLibraryNameIssue(
  kind: ScriptLibraryEntryKind,
  name: string,
  folderId = "",
  tree = getScriptLibraryTree(),
  excludeId?: string,
): ScriptLibraryNameIssue | null {
  const trimmed = name.trim();
  if (!trimmed) {
    return "empty";
  }
  if (kind === "folder") {
    return tree.folders.some((folder) => folder.id !== excludeId && sameName(folder.name, trimmed))
      ? "duplicate"
      : null;
  }
  const targetFolderId = tree.folders.some((folder) => folder.id === folderId) ? folderId : "";
  return tree.scripts.some(
    (script) =>
      script.id !== excludeId &&
      script.folderId === targetFolderId &&
      sameName(script.name, trimmed),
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

/** Validate a proposed local folder or script name and throw the owning English error. */
function assertLibraryName(
  kind: ScriptLibraryEntryKind,
  trimmed: string,
  folderId: string,
  tree: ScriptLibraryTree,
  excludeId?: string,
): void {
  const issue = scriptLibraryNameIssue(kind, trimmed, folderId, tree, excludeId);
  if (!issue) {
    return;
  }
  const folder = kind === "folder";
  throw new Error(
    issue === "empty"
      ? folder
        ? "Script folder name is required"
        : "Script name is required"
      : folder
        ? "A script folder with this name already exists"
        : "A script with this name already exists in the folder",
  );
}

/** Resolve a tri-state patch field (`undefined` keeps current, `null` clears, value normalizes). */
function patchOptional<T>(
  current: T | undefined,
  incoming: T | null | undefined,
  normalize?: (value: T) => T | undefined,
): T | undefined {
  if (incoming === undefined) {
    return current;
  }
  return incoming === null ? undefined : normalize ? normalize(incoming) : incoming;
}

/** Update one existing script in the persisted tree and return its next snapshot. */
function replaceScriptInTree(
  id: string,
  transform: (current: ScriptLibraryScript, tree: ScriptLibraryTree) => ScriptLibraryScript,
): ScriptLibraryScript {
  const tree = getScriptLibraryTree();
  const index = tree.scripts.findIndex((script) => script.id === id);
  if (index < 0) {
    throw new Error("Script library entry was not found");
  }
  const current = tree.scripts[index];
  const next = transform(current, tree);
  if (next === current) {
    return current;
  }
  const scripts = [...tree.scripts];
  scripts[index] = next;
  writeTree({ ...tree, scripts });
  return cachedTree.scripts.find((script) => script.id === id) ?? next;
}

/** Add a local folder and return the immutable entry written to storage. */
export function createScriptLibraryFolder(name: string): ScriptLibraryFolder {
  const trimmed = name.trim();
  const tree = getScriptLibraryTree();
  assertLibraryName("folder", trimmed, "", tree);
  const folder: ScriptLibraryFolder = Object.freeze({ id: createId("folder"), name: trimmed });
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
  assertLibraryName("script", trimmed, folderId, tree);
  const translations = setScriptCatalogText({}, sourceLanguage, SCRIPT_NAME_KEY, trimmed);
  const script = freezeScriptRecord({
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

/** Rename one local script in its source-language catalog while keeping folder siblings distinct. */
export function renameScriptLibraryScript(id: string, name: string): ScriptLibraryScript {
  return replaceScriptInTree(id, (current, tree) => {
    const trimmed = name.trim();
    assertLibraryName("script", trimmed, current.folderId, tree, id);
    if (
      trimmed === current.name &&
      rawScriptText(current.translations, current.sourceLanguage, current.nameKey) === trimmed
    ) {
      return current;
    }
    const translations = setScriptCatalogText(
      current.translations,
      current.sourceLanguage,
      current.nameKey,
      trimmed,
    );
    return Object.freeze({ ...current, name: trimmed, translations });
  });
}

/** Delete one local script, unregister its runtime projection and folder, and clear saved canvas offsets. */
export function deleteScriptLibraryScript(id: string): boolean {
  const tree = getScriptLibraryTree();
  const nextScripts = tree.scripts.filter((script) => script.id !== id);
  if (nextScripts.length === tree.scripts.length) {
    return false;
  }
  writeTree({ ...tree, scripts: nextScripts });
  clearFlowGroupOffsets(id);
  return true;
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
  return replaceScriptInTree(id, (current) => {
    let steps = patch.steps === undefined ? current.steps : normalizeStoredSteps(patch.steps);
    if (patch.steps !== undefined && steps === undefined) {
      throw new Error("Script steps must contain only step records");
    }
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
    const name = resolvedScriptText(translations, sourceLanguage, nameKey);
    if (!name) {
      throw new Error("Script name is required");
    }
    const descriptionKey =
      current.descriptionKey ??
      (hasScriptCatalogText(translations, SCRIPT_DESCRIPTION_KEY)
        ? SCRIPT_DESCRIPTION_KEY
        : undefined);
    return freezeScriptRecord({
      id: current.id,
      name,
      description: descriptionKey
        ? resolvedScriptText(translations, sourceLanguage, descriptionKey)
        : undefined,
      nameKey,
      descriptionKey,
      sourceLanguage,
      translations,
      folderId: current.folderId,
      steps,
      source: patchOptional(current.source, patch.source),
      parameters: patchOptional(
        current.parameters,
        patch.parameters,
        normalizeScriptParameterSchema,
      ),
      defaultShortcuts: patchOptional(
        current.defaultShortcuts,
        patch.defaultShortcuts,
        normalizeStoredShortcuts,
      ),
      shortcutScope: patchOptional(current.shortcutScope, patch.shortcutScope),
    });
  });
}

/** Count authored notices referencing one hidden catalog key (for future management UI). */
export function scriptNoticeReferenceCount(script: ScriptLibraryScript, key: string): number {
  return countNoticeReferences(script.steps ?? [], key);
}
