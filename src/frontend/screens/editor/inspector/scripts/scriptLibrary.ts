/**
 * Stores workbench-owned scripts, folders, and editable copies of registered
 * scripts, keeping them synchronized with durable persistence (Go SQLite
 * backend or IndexedDB fallback) and the live `scriptRegistry`.
 */
import { redux } from "../../../../../core/api/index.ts";
import { editorProjectId } from "../../../../../core/edit/state/publishedValues.ts";
import { registerMacroToWorkbenchHandler } from "../../../../../core/edit/session/macroWorkbenchBridge.ts";
import {
  subscribeWorkbenchScriptsChanged,
  type WorkbenchScriptsChangedEvent,
} from "../../../../../core/edit/codecell/workbenchScriptInterop.ts";
import {
  compileProgram,
  requiredProgramCapabilities,
} from "../../../../../core/extensions/compiler/index.ts";
import type { TrustedExtensionManifest } from "../../../../../core/extensions/extensionContract.ts";
import type { ExtensionDisposer } from "../../../../../core/extensions/registry.ts";
import type { ScriptProgram } from "../../../../../core/extensions/scriptProgram.ts";
import {
  scriptRegistry,
  type ExtensionScriptResult,
  type ExtensionScriptSnapshot,
} from "../../../../../core/extensions/scripts.ts";
import { scriptSelectionKey } from "../../../../../core/extensions/scriptProjection.ts";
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
  libraryScriptFromRecord,
  localRegistrationFingerprint,
  readLocalStorageShell,
  scriptPersistedFingerprint,
  WORKBENCH_LOCAL_MANIFEST,
  WORKBENCH_LOCAL_OWNER,
  workbenchLocalScriptKey,
  writeLocalStorageShell,
  type LibraryScript,
  type ScriptLibraryMetadata,
  type ScriptLibraryState,
} from "./scriptLibraryStorage.ts";

export {
  compileWorkbenchDraftProgram,
  libraryScriptFromRecord,
  WORKBENCH_LOCAL_OWNER,
  workbenchLocalScriptKey,
  type LibraryScript,
  type ScriptLibraryMetadata,
  type ScriptLibraryState,
};

interface RegisteredWorkbenchEntry {
  readonly fingerprint: string;
  readonly dispose: ExtensionDisposer;
  readonly controller: AbortController;
}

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
const openScriptListeners = new Set<(scriptId: string) => void>();
let pendingOpenScriptId: string | null = null;
const registeredLocalScripts = new Map<string, RegisteredWorkbenchEntry>();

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

/** Build the capability-scoped manifest for one workbench local script. */
function manifestForWorkbenchScript(
  script: LibraryScript,
  program: ScriptProgram,
): TrustedExtensionManifest {
  if (script.origin !== "ai") {
    return WORKBENCH_LOCAL_MANIFEST;
  }
  const compiled = compileProgram(
    { name: script.id, source: program.source, statements: program.statements },
    { declarations: { properties: [], methods: [] }, parameters: new Map() },
  );
  const allowedSet = new Set(WORKBENCH_LOCAL_MANIFEST.capabilities);
  const required = compiled.typedProgram
    ? requiredProgramCapabilities(compiled.typedProgram)
        .map((entry) => entry.capability)
        .filter((cap) => allowedSet.has(cap))
    : [];
  const capabilities = Object.freeze([...new Set(required)]);
  return Object.freeze({
    ...WORKBENCH_LOCAL_MANIFEST,
    capabilities,
  });
}

/**
 * Synchronize workbench-owned local scripts into `scriptRegistry` under the
 * `workbench-local` owner namespace so they can be executed from both the
 * workbench and the runnable Scripts panel.
 */
export function syncWorkbenchScriptsToRegistry(scripts: readonly LibraryScript[]): void {
  const nextIds = new Set<string>();
  for (const script of scripts) {
    if (!script.id.trim()) {
      continue;
    }
    nextIds.add(script.id);
    const fingerprint = localRegistrationFingerprint(script);
    const existing = registeredLocalScripts.get(script.id);
    if (existing && existing.fingerprint === fingerprint) {
      continue;
    }

    const compiled = compileWorkbenchDraftProgram(script.steps);
    if (!compiled.ok) {
      // Keep any previous valid registration alive while a draft is mid-edit;
      // clicking Run will still surface the compile refusal explicitly.
      continue;
    }

    if (existing) {
      existing.controller.abort();
      existing.dispose();
      registeredLocalScripts.delete(script.id);
    }

    const controller = new AbortController();
    const manifest = manifestForWorkbenchScript(script, compiled.program);
    try {
      const dispose = scriptRegistry.register(
        WORKBENCH_LOCAL_OWNER,
        manifest,
        {
          id: script.id,
          label: script.name,
          ...(script.description ? { description: script.description } : {}),
          ...(script.origin ? { origin: script.origin } : {}),
          program: compiled.program,
        },
        controller.signal,
        WORKBENCH_LOCAL_MANIFEST.translations,
        () => redux,
      );
      registeredLocalScripts.set(script.id, { fingerprint, dispose, controller });
    } catch {
      controller.abort();
    }
  }

  for (const [id, entry] of [...registeredLocalScripts.entries()]) {
    if (nextIds.has(id)) {
      continue;
    }
    entry.controller.abort();
    entry.dispose();
    registeredLocalScripts.delete(id);
  }
}

/**
 * Look up any unsaved/edited workbench draft `ScriptProgram` for a registered
 * script so running it executes the current draft via `programOverride`.
 */
export function resolveDraftProgramOverride(
  script: Pick<ExtensionScriptSnapshot, "id" | "owner" | "scriptId">,
  library: ScriptLibraryState = readScriptLibrary(),
): { readonly hasDraft: boolean; readonly program?: ScriptProgram; readonly error?: string } {
  const prefix = `${script.owner}:`;
  const shortId = script.id.startsWith(prefix) ? script.id.slice(prefix.length) : script.scriptId;
  if (script.owner === WORKBENCH_LOCAL_OWNER) {
    const local = library.scripts.find(
      (entry) => entry.id === shortId || entry.id === script.scriptId,
    );
    if (!local) {
      return { hasDraft: false };
    }
    const compiled = compileWorkbenchDraftProgram(local.steps);
    return compiled.ok
      ? { hasDraft: true, program: compiled.program }
      : { hasDraft: true, error: compiled.reason };
  }
  const key = scriptSelectionKey({ owner: script.owner, scriptId: script.scriptId });
  const shortKey = scriptSelectionKey({ owner: script.owner, scriptId: shortId });
  const draftSteps = library.drafts[key] ?? library.drafts[shortKey];
  if (!draftSteps) {
    return { hasDraft: false };
  }
  const compiled = compileWorkbenchDraftProgram(draftSteps);
  return compiled.ok
    ? { hasDraft: true, program: compiled.program }
    : { hasDraft: true, error: compiled.reason };
}

/**
 * Run a registered script (extension or `workbench-local`), passing any active
 * workbench draft steps via `scriptRegistry.run(..., { programOverride })`.
 */
export async function runRegisteredScriptWithWorkbenchDraft(
  script: Pick<ExtensionScriptSnapshot, "id" | "owner" | "scriptId">,
  values?: Readonly<Record<string, unknown>>,
  options: {
    readonly draftSteps?: readonly ExtensionScriptStep[];
    readonly interactive?: boolean;
    readonly library?: ScriptLibraryState;
  } = {},
): Promise<ExtensionScriptResult> {
  if (options.draftSteps !== undefined) {
    const compiled = compileWorkbenchDraftProgram(options.draftSteps);
    if (!compiled.ok) {
      return { ok: false, reason: compiled.reason };
    }
    return scriptRegistry.run(script.id, values, {
      interactive: options.interactive,
      programOverride: compiled.program,
    });
  }
  const resolved = resolveDraftProgramOverride(script, options.library);
  if (resolved.hasDraft) {
    if (resolved.error || !resolved.program) {
      return { ok: false, reason: resolved.error ?? "Draft script could not be compiled" };
    }
    return scriptRegistry.run(script.id, values, {
      interactive: options.interactive,
      programOverride: resolved.program,
    });
  }
  return scriptRegistry.run(script.id, values, { interactive: options.interactive });
}

/** Run a workbench-owned local script by id, compiling its current steps as `programOverride`. */
export async function runWorkbenchLocalScript(
  script: LibraryScript,
  values?: Readonly<Record<string, unknown>>,
  options: { readonly interactive?: boolean } = {},
): Promise<ExtensionScriptResult> {
  const compiled = compileWorkbenchDraftProgram(script.steps);
  if (!compiled.ok) {
    return { ok: false, reason: compiled.reason };
  }
  const key = workbenchLocalScriptKey(script.id);
  if (!scriptRegistry.list().some((entry) => entry.id === key)) {
    syncWorkbenchScriptsToRegistry([
      script,
      ...(currentState?.scripts ?? []).filter((s) => s.id !== script.id),
    ]);
  }
  return scriptRegistry.run(key, values, {
    interactive: options.interactive,
    programOverride: compiled.program,
  });
}

/** Read the current workbench library snapshot, synchronizing local scripts into `scriptRegistry`. */
export function readScriptLibrary(): ScriptLibraryState {
  if (!currentState) {
    currentState = readLocalStorageShell();
    syncWorkbenchScriptsToRegistry(currentState.scripts);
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
  const previousById = new Map(previous.scripts.map((item) => [item.id, item] as const));
  const nextById = new Map(library.scripts.map((item) => [item.id, item] as const));
  const mutatedIds: string[] = [];

  for (const script of library.scripts) {
    const prior = previousById.get(script.id);
    if (!prior || scriptPersistedFingerprint(prior) !== scriptPersistedFingerprint(script)) {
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

  currentState = library;
  syncWorkbenchScriptsToRegistry(library.scripts);
  const mirrorOk = writeLocalStorageShell(library);
  notifyState();

  if (mutatedIds.length > 0) {
    const capturedGenerations = new Map(scriptEditGenerations);
    const previousScripts = previous.scripts;
    const nextScripts = library.scripts;
    writeQueue = writeQueue
      .catch(() => undefined)
      .then(() => syncScriptMutationsToStorage(previousScripts, nextScripts, capturedGenerations));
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
  next: readonly LibraryScript[],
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
      if (prior && scriptPersistedFingerprint(prior) === scriptPersistedFingerprint(script)) {
        continue;
      }
      const expectedGen = capturedGenerations.get(script.id);
      // Skip obsolete intermediate saves when a newer local edit is already queued behind us.
      if (scriptEditGenerations.get(script.id) !== expectedGen) {
        continue;
      }
      const knownVersion = persistedVersions.get(script.id) ?? prior?.version ?? script.version;
      const scope = script.scope ?? "global";
      const saved = await storage.save({
        id: script.id,
        name: script.name,
        description: script.description ?? "",
        scope,
        projectId: scope === "project" ? (script.projectId ?? "") : "",
        folder: script.folder,
        steps: script.steps,
        parameters: script.parameters ?? [],
        triggers: script.triggers ?? [],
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
      const merged: ScriptLibraryState = {
        ...currentState,
        scripts: currentState.scripts.map((item) => updatedRecords.get(item.id) ?? item),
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
    const next: ScriptLibraryState = {
      ...base,
      scripts,
    };
    currentState = next;
    storageStatus = storage.status();
    syncWorkbenchScriptsToRegistry(scripts);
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
    const next: ScriptLibraryState = {
      ...currentState,
      folders: currentState.folders.length > 0 ? currentState.folders : shell.folders,
      drafts: Object.keys(currentState.drafts).length > 0 ? currentState.drafts : shell.drafts,
      metadata:
        currentState.metadata && Object.keys(currentState.metadata).length > 0
          ? currentState.metadata
          : shell.metadata,
      scripts,
    };
    currentState = next;
    storageStatus = storage.status();
    syncWorkbenchScriptsToRegistry(scripts);
    writeLocalStorageShell(next, options.localStorage);
    notifyState();
    return { state: next, migration, status: storageStatus };
  } catch (error) {
    storageStatus = Object.freeze({
      ...storage.status(),
      lastError: error instanceof Error ? error.message : String(error),
    });
    syncWorkbenchScriptsToRegistry(currentState.scripts);
    notifyState();
    return { state: currentState, migration, status: storageStatus };
  }
}

/**
 * Persist one newly created workbench script directly (used by macro-to-script
 * conversion and programmatic callers), syncing it into `scriptRegistry`.
 */
export async function saveNewWorkbenchScript(input: {
  readonly id?: string;
  readonly name: string;
  readonly description?: string;
  readonly folder?: string;
  readonly scope?: WorkbenchScriptScope;
  readonly projectId?: string;
  readonly steps: readonly ExtensionScriptStep[];
  readonly parameters?: unknown;
  readonly triggers?: readonly unknown[];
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
    const saved = await storage.save({
      id,
      name: input.name.trim() || "Recorded Macro Script",
      description: input.description ?? "",
      scope: input.scope ?? "global",
      projectId: input.projectId ?? "",
      folder: input.folder ?? "",
      steps: input.steps,
      parameters: input.parameters ?? [],
      triggers: input.triggers ?? [],
      origin: input.origin ?? "user",
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
    });
    persistedVersions.set(saved.script.id, saved.script.version);
    pendingScriptIds.delete(saved.script.id);
    const script = libraryScriptFromRecord(saved.script);
    const base = readScriptLibrary();
    const exists = base.scripts.some((entry) => entry.id === script.id);
    const next: ScriptLibraryState = {
      ...base,
      scripts: exists
        ? base.scripts.map((entry) => (entry.id === script.id ? script : entry))
        : [script, ...base.scripts],
    };
    currentState = next;
    storageStatus = storage.status();
    syncWorkbenchScriptsToRegistry(next.scripts);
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

/** Request the mounted Script Studio panel to select and open a specific local script id. */
export function requestOpenWorkbenchScript(scriptId: string): void {
  pendingOpenScriptId = scriptId;
  for (const listener of [...openScriptListeners]) {
    listener(scriptId);
  }
}

/** Subscribe to external "open local script" navigation requests. */
export function subscribeOpenWorkbenchScript(listener: (scriptId: string) => void): () => void {
  openScriptListeners.add(listener);
  if (pendingOpenScriptId) {
    const id = pendingOpenScriptId;
    pendingOpenScriptId = null;
    listener(id);
  }
  return () => openScriptListeners.delete(listener);
}

/** Consume any pending script id queued before the workbench mounted. */
export function consumePendingOpenWorkbenchScript(): string | null {
  const id = pendingOpenScriptId;
  pendingOpenScriptId = null;
  return id;
}

/**
 * Install the bridge receiving converted declarative scripts from the Macro
 * Recorder, persisting them into the workbench library and optionally opening
 * the workbench pane on the newly created script.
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
        requestOpenWorkbenchScript(saved.id);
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

/** Reset module-level workbench library caches and registry bindings (used by tests). */
export function resetScriptLibraryForTests(): void {
  for (const entry of registeredLocalScripts.values()) {
    entry.controller.abort();
    entry.dispose();
  }
  registeredLocalScripts.clear();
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
  pendingOpenScriptId = null;
  storageStatus = Object.freeze({ mode: "memory", durable: true });
  stateListeners.clear();
  openScriptListeners.clear();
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
