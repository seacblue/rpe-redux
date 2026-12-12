/**
 * Stores workbench-owned scripts, folders, triggers, and editable copies of
 * registered scripts, keeping them synchronized with durable persistence (Go
 * SQLite backend or IndexedDB fallback) and cross-window refresh events.
 *
 * Shortcut and gesture-trigger registration is owned exclusively by
 * `workbenchLocalBindings.ts`; local scripts are never mirrored into
 * `scriptRegistry`.
 */
import { editorProjectId } from "../../../../../core/edit/state/publishedValues.ts";
import { registerMacroToWorkbenchHandler } from "../../../../../core/edit/session/macroWorkbenchBridge.ts";
import {
  subscribeWorkbenchScriptsChanged,
  type WorkbenchScriptsChangedEvent,
} from "../../../../../core/edit/codecell/workbenchScriptInterop.ts";
import type { ExtensionParameterSchema } from "../../../../../core/extensions/parameters.ts";
import {
  normalizeScriptTriggers,
  type ScriptTriggerDefinition,
} from "../../../../../core/extensions/scriptTriggers.ts";
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";
import {
  createWorkbenchScriptStorage,
  migrateLegacyLocalStorageScripts,
  type KeyValueStorageLike,
  type WorkbenchMigrationResult,
  type WorkbenchScriptOrigin,
  type WorkbenchScriptRecord,
  type WorkbenchScriptScope,
  type WorkbenchScriptStorage,
  type WorkbenchStorageStatus,
} from "../../../../../core/global/library/workbenchScripts.ts";
import { isRecord } from "../../../../../core/utils/guards.ts";
import {
  compileWorkbenchDraftProgram,
  effectiveLocalScriptTriggers,
  libraryScriptFromRecord,
  mergeTriggersMapWithScripts,
  normalizeStoredParameterSchema,
  normalizeStoredTriggers,
  readLocalStorageShell,
  scriptPersistedFingerprint,
  WORKBENCH_LOCAL_OWNER,
  workbenchLocalSelectionKey,
  writeLocalStorageShell,
  type LibraryScript,
  type ScriptLibraryMetadata,
  type ScriptLibraryState,
} from "./scriptLibraryStorage.ts";
import { openScriptInWorkbench } from "./scriptWorkbenchNavigation.ts";

export {
  compileWorkbenchDraftProgram,
  libraryScriptFromRecord,
  WORKBENCH_LOCAL_OWNER,
  workbenchLocalSelectionKey,
  type LibraryScript,
  type ScriptLibraryMetadata,
  type ScriptLibraryState,
};

/** Current live snapshot shared across workbench and runnable-script surfaces. */
let currentState: ScriptLibraryState | null = null;
let activeStorage: WorkbenchScriptStorage | null = null;
let storageStatus: WorkbenchStorageStatus = Object.freeze({
  mode: "memory",
  durable: true,
});
let bridgeChangeDispose: (() => void) | null = null;
let activeProjectId: string | undefined;
let refreshEpoch = 0;
let writeQueue: Promise<void> = Promise.resolve();
const persistedVersions = new Map<string, number>();
const scriptEditGenerations = new Map<string, number>();
const pendingScriptIds = new Set<string>();
const stateListeners = new Set<() => void>();

/** Resolve the currently scoped project ID used for storage filtering. */
function resolvedProjectId(explicit?: string): string | undefined {
  if (explicit !== undefined) {
    return explicit.trim() || undefined;
  }
  if (activeProjectId !== undefined) {
    return activeProjectId || undefined;
  }
  const live = editorProjectId.get().trim();
  return live || undefined;
}

/** Update the active project filter used by cross-window refresh broadcasts. */
export function setActiveWorkbenchProjectId(projectId: string | undefined): void {
  activeProjectId = projectId?.trim() || undefined;
}

/** Notify every subscriber observing the workbench library snapshot or storage status. */
function notifyState(): void {
  for (const listener of [...stateListeners]) {
    listener();
  }
}

/** Resolve or lazily initialize the active durable storage engine. */
function ensureStorage(): WorkbenchScriptStorage {
  if (!activeStorage) {
    activeStorage = createWorkbenchScriptStorage();
    storageStatus = activeStorage.status();
  }
  return activeStorage;
}

/** Read the current workbench library snapshot (stable reference for `useSyncExternalStore`). */
export function readScriptLibrary(): ScriptLibraryState {
  if (!currentState) {
    currentState = readLocalStorageShell();
  }
  return currentState;
}

/** Subscribe to updates to the workbench library snapshot or storage status. */
export function subscribeScriptLibrary(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => stateListeners.delete(listener);
}

/** Return the current durability/fallback status of the workbench script store. */
export function getScriptLibraryStorageStatus(): WorkbenchStorageStatus {
  return storageStatus;
}

/**
 * Persist the library snapshot locally and enqueue updated or deleted local
 * scripts onto the serialized persistence queue so concurrent edits never race,
 * optimistic locking stays intact, and stale responses are discarded.
 */
export function writeScriptLibrary(library: ScriptLibraryState): boolean {
  const previous = currentState ?? readLocalStorageShell();
  const normalizedTriggers = normalizeStoredTriggers(library.triggers);
  const normalizedScripts = library.scripts.map((script) => {
    const effectiveTriggers = effectiveLocalScriptTriggers(script, normalizedTriggers);
    const parameters = normalizeStoredParameterSchema(script.parameters);
    const { parameters: _oldParams, triggers: _oldTriggers, ...rest } = script;
    return {
      ...rest,
      ...(parameters ? { parameters } : {}),
      ...(effectiveTriggers.length > 0 ? { triggers: effectiveTriggers } : {}),
    };
  });
  const normalizedLibrary: ScriptLibraryState = {
    folders: library.folders ?? [],
    scripts: normalizedScripts,
    drafts: library.drafts ?? {},
    metadata: library.metadata ?? {},
    shortcuts: library.shortcuts ?? {},
    triggers: normalizedTriggers,
  };

  const previousById = new Map(previous.scripts.map((item) => [item.id, item] as const));
  const nextById = new Map(normalizedLibrary.scripts.map((item) => [item.id, item] as const));
  const mutatedIds: string[] = [];

  for (const script of normalizedLibrary.scripts) {
    const prior = previousById.get(script.id);
    if (
      !prior ||
      scriptPersistedFingerprint(prior, previous.triggers) !==
        scriptPersistedFingerprint(script, normalizedLibrary.triggers)
    ) {
      scriptEditGenerations.set(script.id, (scriptEditGenerations.get(script.id) ?? 0) + 1);
      pendingScriptIds.add(script.id);
      mutatedIds.push(script.id);
    }
  }
  for (const prior of previous.scripts) {
    if (!nextById.has(prior.id)) {
      scriptEditGenerations.set(prior.id, (scriptEditGenerations.get(prior.id) ?? 0) + 1);
      pendingScriptIds.add(prior.id);
      mutatedIds.push(prior.id);
    }
  }

  currentState = normalizedLibrary;
  const mirrorOk = writeLocalStorageShell(normalizedLibrary);
  notifyState();

  if (mutatedIds.length > 0) {
    const capturedGenerations = new Map(scriptEditGenerations);
    const previousScripts = previous.scripts;
    const previousTriggers = previous.triggers;
    const nextScripts = normalizedLibrary.scripts;
    const nextTriggers = normalizedLibrary.triggers;
    writeQueue = writeQueue
      .catch(() => undefined)
      .then(() =>
        syncScriptMutationsToStorage(
          previousScripts,
          previousTriggers,
          nextScripts,
          nextTriggers,
          capturedGenerations,
        ),
      );
  }
  return mirrorOk || storageStatus.durable;
}

/** Wait for all queued workbench script storage writes to settle (used by tests). */
export async function flushWorkbenchScriptWritesForTests(): Promise<void> {
  await writeQueue;
}

/** Diff local script changes and persist creations, updates, and deletions serially. */
async function syncScriptMutationsToStorage(
  previous: readonly LibraryScript[],
  previousTriggers: ScriptLibraryState["triggers"],
  next: readonly LibraryScript[],
  nextTriggers: ScriptLibraryState["triggers"],
  capturedGenerations: ReadonlyMap<string, number>,
): Promise<void> {
  const storage = ensureStorage();
  const previousById = new Map(previous.map((item) => [item.id, item] as const));
  const nextById = new Map(next.map((item) => [item.id, item] as const));
  let changedVersions = false;
  const updatedRecords = new Map<string, LibraryScript>();

  try {
    for (const script of next) {
      const prior = previousById.get(script.id);
      if (
        prior &&
        scriptPersistedFingerprint(prior, previousTriggers) ===
          scriptPersistedFingerprint(script, nextTriggers)
      ) {
        continue;
      }
      const expectedGen = capturedGenerations.get(script.id);
      // Skip obsolete intermediate saves when a newer local edit is already queued behind us.
      if (scriptEditGenerations.get(script.id) !== expectedGen) {
        continue;
      }
      const knownVersion = persistedVersions.get(script.id) ?? prior?.version ?? script.version;
      const scope = script.scope ?? "global";
      const triggers = effectiveLocalScriptTriggers(script, nextTriggers);
      const saved = await storage.save({
        id: script.id,
        name: script.name,
        description: script.description ?? "",
        scope,
        projectId: scope === "project" ? (script.projectId ?? "") : "",
        folder: script.folder,
        steps: script.steps,
        parameters: script.parameters ?? [],
        triggers,
        origin: script.origin ?? "user",
        ...(knownVersion !== undefined ? { expectedVersion: knownVersion } : {}),
      });
      persistedVersions.set(saved.script.id, saved.script.version);
      // Discard late response merging if the user edited this script again while saving.
      if (scriptEditGenerations.get(script.id) === expectedGen) {
        pendingScriptIds.delete(script.id);
        updatedRecords.set(saved.script.id, libraryScriptFromRecord(saved.script));
        changedVersions = true;
      }
    }

    for (const prior of previous) {
      if (nextById.has(prior.id)) {
        continue;
      }
      const expectedGen = capturedGenerations.get(prior.id);
      if (scriptEditGenerations.get(prior.id) !== expectedGen) {
        continue;
      }
      await storage.delete(prior.id);
      persistedVersions.delete(prior.id);
      if (scriptEditGenerations.get(prior.id) === expectedGen) {
        pendingScriptIds.delete(prior.id);
      }
    }

    storageStatus = storage.status();
    if (changedVersions && currentState) {
      const scripts = currentState.scripts.map((item) => updatedRecords.get(item.id) ?? item);
      const triggers = mergeTriggersMapWithScripts(
        currentState.triggers,
        scripts,
        pendingScriptIds,
      );
      const merged: ScriptLibraryState = {
        ...currentState,
        scripts,
        triggers,
      };
      currentState = merged;
      writeLocalStorageShell(merged);
    }
    notifyState();
  } catch (error) {
    storageStatus = Object.freeze({
      ...storage.status(),
      lastError: error instanceof Error ? error.message : String(error),
    });
    notifyState();
  }
}

/** Merge freshly loaded storage scripts without clobbering locally pending unsaved edits. */
function mergeStorageScriptsWithLocal(
  baseScripts: readonly LibraryScript[],
  fetchedRecords: readonly WorkbenchScriptRecord[],
): readonly LibraryScript[] {
  const localById = new Map(baseScripts.map((item) => [item.id, item] as const));
  const fetchedIds = new Set<string>();
  const merged: LibraryScript[] = [];

  for (const record of fetchedRecords) {
    fetchedIds.add(record.id);
    if (pendingScriptIds.has(record.id)) {
      const local = localById.get(record.id);
      if (local) {
        merged.push(local);
      }
      continue;
    }
    persistedVersions.set(record.id, record.version);
    merged.push(libraryScriptFromRecord(record));
  }

  for (const id of [...persistedVersions.keys()]) {
    if (!fetchedIds.has(id) && !pendingScriptIds.has(id)) {
      persistedVersions.delete(id);
    }
  }

  for (const local of baseScripts) {
    if (!fetchedIds.has(local.id) && pendingScriptIds.has(local.id)) {
      merged.unshift(local);
    }
  }
  return merged;
}

/** Refresh local scripts from the active durable storage (used on startup and MCP save events). */
export async function refreshWorkbenchScriptsFromStorage(filter?: {
  readonly projectId?: string;
}): Promise<ScriptLibraryState> {
  if (filter && "projectId" in filter) {
    activeProjectId = filter.projectId?.trim() || undefined;
  }
  const storage = ensureStorage();
  const effectiveProjectId = resolvedProjectId(filter?.projectId);
  const myEpoch = ++refreshEpoch;
  try {
    const records = await storage.list(
      effectiveProjectId ? { projectId: effectiveProjectId } : { scope: "global" },
    );
    if (myEpoch !== refreshEpoch) {
      return readScriptLibrary();
    }
    const base = currentState ?? readLocalStorageShell();
    const scripts = mergeStorageScriptsWithLocal(base.scripts, records);
    const triggers = mergeTriggersMapWithScripts(base.triggers, scripts, pendingScriptIds);
    const next: ScriptLibraryState = {
      ...base,
      scripts,
      triggers,
    };
    currentState = next;
    storageStatus = storage.status();
    writeLocalStorageShell(next);
    notifyState();
    return next;
  } catch (error) {
    if (myEpoch !== refreshEpoch) {
      return readScriptLibrary();
    }
    storageStatus = Object.freeze({
      ...storage.status(),
      lastError: error instanceof Error ? error.message : String(error),
    });
    notifyState();
    return readScriptLibrary();
  }
}

/** Ensure external MCP change notifications trigger a project-scoped workbench refresh. */
function ensureExternalChangeSubscription(): void {
  if (bridgeChangeDispose) {
    return;
  }
  bridgeChangeDispose = subscribeWorkbenchScriptsChanged((event: WorkbenchScriptsChangedEvent) => {
    if (isRecord(event.script) && event.script.scope === "project") {
      const eventProjectId =
        typeof event.script.projectId === "string" ? event.script.projectId.trim() : "";
      const currentProject = resolvedProjectId();
      if (!currentProject || eventProjectId !== currentProject) {
        return;
      }
    }
    void refreshWorkbenchScriptsFromStorage();
  });
}

/**
 * Hydrate the workbench script library from durable storage, running the
 * one-time lossless migration from `localStorage` if legacy scripts exist.
 */
export async function hydrateWorkbenchScriptLibrary(
  options: {
    readonly storage?: WorkbenchScriptStorage;
    readonly localStorage?: KeyValueStorageLike | null;
    readonly projectId?: string;
  } = {},
): Promise<{
  readonly state: ScriptLibraryState;
  readonly migration: WorkbenchMigrationResult;
  readonly status: WorkbenchStorageStatus;
}> {
  if (options.storage) {
    activeStorage = options.storage;
  }
  if ("projectId" in options) {
    activeProjectId = options.projectId?.trim() || undefined;
  }
  const storage = ensureStorage();
  ensureExternalChangeSubscription();

  const shell = readLocalStorageShell(options.localStorage);
  if (!currentState) {
    currentState = shell;
  }

  const migration = await migrateLegacyLocalStorageScripts(storage, {
    localStorage: options.localStorage,
  });
  await writeQueue.catch(() => undefined);

  const effectiveProjectId = resolvedProjectId(options.projectId);
  const myEpoch = ++refreshEpoch;
  try {
    const records = await storage.list(
      effectiveProjectId ? { projectId: effectiveProjectId } : { scope: "global" },
    );
    if (myEpoch !== refreshEpoch) {
      return { state: readScriptLibrary(), migration, status: storageStatus };
    }
    const scripts = mergeStorageScriptsWithLocal(currentState.scripts, records);
    const baseTriggers =
      currentState.triggers && Object.keys(currentState.triggers).length > 0
        ? currentState.triggers
        : shell.triggers;
    const triggers = mergeTriggersMapWithScripts(baseTriggers, scripts, pendingScriptIds);
    const next: ScriptLibraryState = {
      ...currentState,
      folders: currentState.folders.length > 0 ? currentState.folders : shell.folders,
      drafts: Object.keys(currentState.drafts).length > 0 ? currentState.drafts : shell.drafts,
      metadata:
        currentState.metadata && Object.keys(currentState.metadata).length > 0
          ? currentState.metadata
          : shell.metadata,
      shortcuts:
        currentState.shortcuts && Object.keys(currentState.shortcuts).length > 0
          ? currentState.shortcuts
          : shell.shortcuts,
      scripts,
      triggers,
    };
    currentState = next;
    storageStatus = storage.status();
    writeLocalStorageShell(next, options.localStorage);
    notifyState();
    return { state: next, migration, status: storageStatus };
  } catch (error) {
    storageStatus = Object.freeze({
      ...storage.status(),
      lastError: error instanceof Error ? error.message : String(error),
    });
    notifyState();
    return { state: currentState, migration, status: storageStatus };
  }
}

/**
 * Persist one newly created workbench script directly (used by macro-to-script
 * conversion and programmatic callers), keeping durable storage and triggers aligned.
 */
export async function saveNewWorkbenchScript(input: {
  readonly id?: string;
  readonly name: string;
  readonly description?: string;
  readonly folder?: string;
  readonly scope?: WorkbenchScriptScope;
  readonly projectId?: string;
  readonly steps: readonly ExtensionScriptStep[];
  readonly parameters?: ExtensionParameterSchema | unknown;
  readonly triggers?: readonly ScriptTriggerDefinition[] | readonly unknown[];
  readonly origin?: WorkbenchScriptOrigin;
}): Promise<LibraryScript> {
  const runSave = async (): Promise<LibraryScript> => {
    const storage = ensureStorage();
    const id =
      input.id?.trim() ||
      (typeof globalThis.crypto?.randomUUID === "function"
        ? globalThis.crypto.randomUUID()
        : `script-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
    const expectedVersion = persistedVersions.get(id);
    const normalizedParams = normalizeStoredParameterSchema(input.parameters);
    const normalizedTriggers = normalizeScriptTriggers(input.triggers);
    const saved = await storage.save({
      id,
      name: input.name.trim() || "Recorded Macro Script",
      description: input.description ?? "",
      scope: input.scope ?? "global",
      projectId: input.projectId ?? "",
      folder: input.folder ?? "",
      steps: input.steps,
      parameters: normalizedParams ?? [],
      triggers: normalizedTriggers,
      origin: input.origin ?? "user",
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
    });
    persistedVersions.set(saved.script.id, saved.script.version);
    pendingScriptIds.delete(saved.script.id);
    const script = libraryScriptFromRecord(saved.script);
    const base = readScriptLibrary();
    const exists = base.scripts.some((entry) => entry.id === script.id);
    const scripts = exists
      ? base.scripts.map((entry) => (entry.id === script.id ? script : entry))
      : [script, ...base.scripts];
    const triggers = mergeTriggersMapWithScripts(base.triggers, scripts, pendingScriptIds);
    const next: ScriptLibraryState = {
      ...base,
      scripts,
      triggers,
    };
    currentState = next;
    storageStatus = storage.status();
    writeLocalStorageShell(next);
    notifyState();
    return script;
  };
  const task = writeQueue.catch(() => undefined).then(runSave);
  writeQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

/**
 * Install the bridge receiving converted declarative scripts from the Macro
 * Recorder, persisting them into durable storage and routing workbench opens
 * through the single `scriptWorkbenchNavigation` channel (preserving leave guards).
 */
export function installMacroWorkbenchBridge(
  onOpenWorkbench?: (scriptId: string) => void,
): () => void {
  return registerMacroToWorkbenchHandler(async (input) => {
    try {
      const saved = await saveNewWorkbenchScript({
        name: input.name,
        description: input.description,
        steps: input.steps,
      });
      if (input.openWorkbench !== false) {
        openScriptInWorkbench({ owner: WORKBENCH_LOCAL_OWNER, scriptId: saved.id });
        onOpenWorkbench?.(saved.id);
      }
      return { ok: true, scriptId: saved.id };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  });
}

/** Reset module-level workbench library caches (used by tests). */
export function resetScriptLibraryForTests(): void {
  bridgeChangeDispose?.();
  bridgeChangeDispose = null;
  currentState = null;
  activeStorage = null;
  activeProjectId = undefined;
  refreshEpoch = 0;
  writeQueue = Promise.resolve();
  persistedVersions.clear();
  scriptEditGenerations.clear();
  pendingScriptIds.clear();
  storageStatus = Object.freeze({ mode: "memory", durable: true });
  stateListeners.clear();
}

/** Type guard helper checking whether an unknown object looks like a `LibraryScript`. */
export function isLibraryScript(value: unknown): value is LibraryScript {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    Array.isArray(value.steps)
  );
}
