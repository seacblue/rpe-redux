/**
 * Persistent storage and migration client for workbench-authored scripts.
 *
 * Desktop and local-dev sessions persist scripts in the Go SQLite service
 * (`/api/workbench-scripts`) using the per-process internal write token header.
 * Pure web sessions without a local service fall back to IndexedDB, and when
 * IndexedDB is unavailable the store degrades explicitly to in-memory storage
 * while surfacing observable durability status instead of dropping data silently.
 */
import type { ExtensionScriptStep } from "../../extensions/steps.ts";
import { BROWSER_LIBRARY_ORIGIN, serverOrigin } from "./client.ts";
import {
  hasUpdatedLibraryWriteHeaders,
  libraryErrorFromResponse,
  LocalLibraryError,
  resolveLibraryWriteHeaders,
} from "./http.ts";
import {
  createIndexedDbWorkbenchScriptStorage,
  createMemoryWorkbenchScriptStorage,
  extractStepsFromProgram,
  normalizeProgramPayload,
  normalizeWorkbenchRecord,
  normalizeWorkbenchUpsert,
} from "./workbenchScriptsLocal.ts";

export {
  createIndexedDbWorkbenchScriptStorage,
  createMemoryWorkbenchScriptStorage,
  extractStepsFromProgram,
  normalizeProgramPayload,
};

/** Legacy localStorage key created by earlier workbench versions. */
export const LEGACY_WORKBENCH_STORAGE_KEY = "rpe-redux.script-workbench.v1";
/** Read-only backup key preserved alongside the first lossless migration. */
export const LEGACY_WORKBENCH_BACKUP_KEY = "rpe-redux.script-workbench.v1.backup";
/** Completion marker written once legacy scripts are durably imported. */
export const LEGACY_WORKBENCH_MIGRATED_KEY = "rpe-redux.script-workbench.v1.migrated";

/** Scope of a stored workbench script. */
export type WorkbenchScriptScope = "global" | "project";

/** Provenance distinguishing human-authored workbench scripts from AI-authored scripts. */
export type WorkbenchScriptOrigin = "user" | "ai";

/** Canonical JSON shape stored in `program_json`. */
export interface WorkbenchScriptProgramPayload {
  readonly steps: readonly ExtensionScriptStep[];
  readonly source?: string;
  readonly statements?: readonly unknown[];
}

/** One persisted workbench script returned by the backend or local fallback store. */
export interface WorkbenchScriptRecord {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly scope: WorkbenchScriptScope;
  readonly projectId: string;
  readonly folder: string;
  readonly program: WorkbenchScriptProgramPayload | Record<string, unknown>;
  readonly parameters: unknown;
  readonly triggers: readonly unknown[];
  readonly origin: WorkbenchScriptOrigin;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Filter parameters accepted by list queries. */
export interface WorkbenchScriptFilter {
  readonly scope?: WorkbenchScriptScope;
  readonly projectId?: string;
  readonly limit?: number;
  readonly offset?: number;
}

/** Input accepted when creating, updating, or importing a workbench script. */
export interface WorkbenchScriptUpsertInput {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly scope?: WorkbenchScriptScope;
  readonly projectId?: string;
  readonly folder?: string;
  readonly steps?: readonly ExtensionScriptStep[];
  readonly program?: unknown;
  readonly parameters?: unknown;
  readonly triggers?: readonly unknown[];
  readonly origin?: WorkbenchScriptOrigin;
  readonly expectedVersion?: number;
  readonly version?: number;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

/** Result returned by creating or updating one workbench script. */
export interface WorkbenchScriptSaveResult {
  readonly script: WorkbenchScriptRecord;
  readonly created: boolean;
}

/** Result returned by an idempotent batch import. */
export interface WorkbenchScriptImportResult {
  readonly imported: readonly WorkbenchScriptRecord[];
  readonly skipped: readonly string[];
  readonly total: number;
}

/** Active backing store mode reported to UI surfaces and diagnostics. */
export type WorkbenchStorageMode = "backend" | "indexeddb" | "memory";

/** Observable durability status for the workbench script store. */
export interface WorkbenchStorageStatus {
  readonly mode: WorkbenchStorageMode;
  readonly durable: boolean;
  readonly degradedReason?: string;
  readonly lastError?: string;
}

/** Outcome of migrating legacy `localStorage` workbench scripts. */
export interface WorkbenchMigrationResult {
  readonly migrated: boolean;
  readonly importedCount: number;
  readonly skippedCount: number;
  readonly backupWritten: boolean;
  readonly storageMode: WorkbenchStorageMode;
  readonly reason?: string;
}

/** Minimal key-value storage seam used by migration helpers and tests. */
export interface KeyValueStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

/** Injectable transport dependencies for backend HTTP calls. */
export interface WorkbenchHttpOptions {
  readonly origin?: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly headers?: Record<string, string>;
}

/** Unified async storage interface shared by backend, IndexedDB, and memory engines. */
export interface WorkbenchScriptStorage {
  readonly status: () => WorkbenchStorageStatus;
  list(filter?: WorkbenchScriptFilter): Promise<readonly WorkbenchScriptRecord[]>;
  get(id: string): Promise<WorkbenchScriptRecord | null>;
  save(input: WorkbenchScriptUpsertInput): Promise<WorkbenchScriptSaveResult>;
  delete(id: string): Promise<boolean>;
  importScripts(
    scripts: readonly WorkbenchScriptUpsertInput[],
  ): Promise<WorkbenchScriptImportResult>;
}

/** Return whether an origin points at an HTTP(S) Go sidecar rather than browser-only storage. */
export function isHttpBackendOrigin(origin: string): boolean {
  if (!origin || origin === BROWSER_LIBRARY_ORIGIN) {
    return false;
  }
  return origin.startsWith("http://") || origin.startsWith("https://");
}

/** Send one authenticated JSON request to the local Go workbench-scripts API. */
async function workbenchRequest<T>(
  origin: string,
  path: string,
  {
    method = "GET",
    body,
    timeoutMs = 5_000,
    headers = {},
    fetchImpl = fetch,
  }: {
    readonly method?: string;
    readonly body?: unknown;
    readonly timeoutMs?: number;
    readonly headers?: Record<string, string>;
    readonly fetchImpl?: typeof fetch;
  } = {},
): Promise<T> {
  const normalizedMethod = method.toUpperCase();
  const isMutating = normalizedMethod !== "GET" && normalizedMethod !== "HEAD";
  const bodyText = body === undefined ? undefined : JSON.stringify(body);
  const baseHeaders: Record<string, string> = {
    ...(isMutating ? { "x-redux-client": "1" } : {}),
    ...(bodyText === undefined ? {} : { "content-type": "application/json" }),
    ...headers,
  };
  let requestHeaders = isMutating
    ? await resolveLibraryWriteHeaders(origin, baseHeaders, false)
    : baseHeaders;

  const sendOnce = async (attemptHeaders: Record<string, string>): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(`${origin}${path}`, {
        method: normalizedMethod,
        headers: attemptHeaders,
        body: bodyText,
        cache: "no-store",
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new LocalLibraryError("Workbench script request timed out", {
          status: 0,
          code: "timeout",
          retryable: true,
        });
      }
      throw new LocalLibraryError(
        error instanceof Error ? error.message : "Workbench script service is unreachable",
        { status: 0, code: "transport", retryable: true },
      );
    } finally {
      clearTimeout(timer);
    }
  };

  let response = await sendOnce(requestHeaders);
  if (isMutating && response.status === 401) {
    const refreshed = await resolveLibraryWriteHeaders(origin, baseHeaders, true);
    if (hasUpdatedLibraryWriteHeaders(requestHeaders, refreshed, baseHeaders)) {
      requestHeaders = refreshed;
      response = await sendOnce(requestHeaders);
    }
  }
  if (!response.ok) {
    throw await libraryErrorFromResponse(response);
  }
  const text = await response.text();
  if (!text) {
    return {} as T;
  }
  return JSON.parse(text) as T;
}

/** Build the query string for `GET /api/workbench-scripts`. */
function filterQueryString(filter?: WorkbenchScriptFilter): string {
  if (!filter) {
    return "";
  }
  const params = new URLSearchParams();
  if (filter.scope) {
    params.set("scope", filter.scope);
  }
  if (filter.projectId?.trim()) {
    params.set("projectId", filter.projectId.trim());
  }
  if (filter.limit !== undefined) {
    params.set("limit", String(filter.limit));
  }
  if (filter.offset !== undefined) {
    params.set("offset", String(filter.offset));
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}

/** List persisted workbench scripts from the Go SQLite service. */
export async function listWorkbenchScripts(
  filter?: WorkbenchScriptFilter,
  options: WorkbenchHttpOptions = {},
): Promise<readonly WorkbenchScriptRecord[]> {
  const origin = options.origin ?? serverOrigin();
  const payload = await workbenchRequest<{ scripts?: unknown[] }>(
    origin,
    `/api/workbench-scripts${filterQueryString(filter)}`,
    {
      method: "GET",
      timeoutMs: options.timeoutMs,
      headers: options.headers,
      fetchImpl: options.fetchImpl,
    },
  );
  const raw = Array.isArray(payload.scripts) ? payload.scripts : [];
  return raw.map(normalizeWorkbenchRecord);
}

/** Fetch one persisted workbench script by id, returning null on 404. */
export async function getWorkbenchScript(
  id: string,
  options: WorkbenchHttpOptions = {},
): Promise<WorkbenchScriptRecord | null> {
  const origin = options.origin ?? serverOrigin();
  try {
    const payload = await workbenchRequest<{ script?: unknown }>(
      origin,
      `/api/workbench-scripts/${encodeURIComponent(id)}`,
      {
        method: "GET",
        timeoutMs: options.timeoutMs,
        headers: options.headers,
        fetchImpl: options.fetchImpl,
      },
    );
    return payload.script ? normalizeWorkbenchRecord(payload.script) : null;
  } catch (error) {
    if (error instanceof LocalLibraryError && error.status === 404) {
      return null;
    }
    throw error;
  }
}

/** Create or update one persisted workbench script in the Go SQLite service. */
export async function saveWorkbenchScript(
  input: WorkbenchScriptUpsertInput,
  options: WorkbenchHttpOptions = {},
): Promise<WorkbenchScriptSaveResult> {
  const origin = options.origin ?? serverOrigin();
  const normalized = normalizeWorkbenchUpsert(input);
  const payload = await workbenchRequest<{ script?: unknown; created?: unknown }>(
    origin,
    `/api/workbench-scripts/${encodeURIComponent(normalized.id)}`,
    {
      method: "PUT",
      body: {
        name: normalized.name,
        description: normalized.description,
        scope: normalized.scope,
        projectId: normalized.projectId,
        folder: normalized.folder,
        program: normalized.program,
        parameters: normalized.parameters,
        triggers: normalized.triggers,
        origin: normalized.origin,
        ...(normalized.expectedVersion !== undefined
          ? { expectedVersion: normalized.expectedVersion }
          : {}),
      },
      timeoutMs: options.timeoutMs,
      headers: options.headers,
      fetchImpl: options.fetchImpl,
    },
  );
  return {
    script: normalizeWorkbenchRecord(payload.script),
    created: payload.created === true,
  };
}

/** Delete one persisted workbench script from the Go SQLite service. */
export async function deleteWorkbenchScript(
  id: string,
  options: WorkbenchHttpOptions = {},
): Promise<boolean> {
  const origin = options.origin ?? serverOrigin();
  try {
    await workbenchRequest<{ deleted?: boolean }>(
      origin,
      `/api/workbench-scripts/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        timeoutMs: options.timeoutMs,
        headers: options.headers,
        fetchImpl: options.fetchImpl,
      },
    );
    return true;
  } catch (error) {
    if (error instanceof LocalLibraryError && error.status === 404) {
      return false;
    }
    throw error;
  }
}

/** Batch-import scripts idempotently into the Go SQLite service without clobbering newer rows. */
export async function importWorkbenchScripts(
  scripts: readonly WorkbenchScriptUpsertInput[],
  options: WorkbenchHttpOptions = {},
): Promise<WorkbenchScriptImportResult> {
  const origin = options.origin ?? serverOrigin();
  const normalized = scripts.map(normalizeWorkbenchUpsert);
  const payload = await workbenchRequest<{
    imported?: unknown[];
    skipped?: unknown[];
    total?: unknown;
  }>(origin, "/api/workbench-scripts/import", {
    method: "POST",
    body: { scripts: normalized },
    timeoutMs: options.timeoutMs,
    headers: options.headers,
    fetchImpl: options.fetchImpl,
  });
  const imported = Array.isArray(payload.imported)
    ? payload.imported.map(normalizeWorkbenchRecord)
    : [];
  const skipped = Array.isArray(payload.skipped)
    ? payload.skipped.filter((item): item is string => typeof item === "string")
    : [];
  return {
    imported,
    skipped,
    total: typeof payload.total === "number" ? payload.total : imported.length + skipped.length,
  };
}

/** Options controlling which backing storage engine is selected. */
export interface CreateWorkbenchScriptStorageOptions extends WorkbenchHttpOptions {
  readonly indexedDB?: IDBFactory;
  readonly preferBackend?: boolean;
}

/**
 * Create a unified workbench script store: Go SQLite HTTP backend when an
 * HTTP service origin is active, or IndexedDB -> explicit memory fallback in
 * pure web environments.
 */
export function createWorkbenchScriptStorage(
  options: CreateWorkbenchScriptStorageOptions = {},
): WorkbenchScriptStorage {
  const origin = options.origin ?? serverOrigin();
  const useBackend = options.preferBackend !== false && isHttpBackendOrigin(origin);
  if (!useBackend) {
    return createIndexedDbWorkbenchScriptStorage(options.indexedDB);
  }
  const httpOptions: WorkbenchHttpOptions = {
    origin,
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
    headers: options.headers,
  };
  const backendStatus: WorkbenchStorageStatus = Object.freeze({
    mode: "backend",
    durable: true,
  });
  return {
    status: () => backendStatus,
    list: (filter) => listWorkbenchScripts(filter, httpOptions),
    get: (id) => getWorkbenchScript(id, httpOptions),
    save: (input) => saveWorkbenchScript(input, httpOptions),
    delete: (id) => deleteWorkbenchScript(id, httpOptions),
    importScripts: (scripts) => importWorkbenchScripts(scripts, httpOptions),
  };
}

interface LegacyWorkbenchPayload {
  readonly scripts?: readonly {
    readonly id?: unknown;
    readonly name?: unknown;
    readonly folder?: unknown;
    readonly steps?: unknown;
  }[];
}

/**
 * Perform a one-time lossless migration from `localStorage["rpe-redux.script-workbench.v1"]`
 * into `storage`. Keeps a read-only backup copy under `LEGACY_WORKBENCH_BACKUP_KEY`
 * (written before parsing so even corrupt JSON is preserved) and writes
 * `LEGACY_WORKBENCH_MIGRATED_KEY` only after a durable storage import succeeds.
 */
export async function migrateLegacyLocalStorageScripts(
  storage: WorkbenchScriptStorage,
  options: {
    readonly localStorage?: KeyValueStorageLike | null;
    readonly storageKey?: string;
    readonly backupKey?: string;
    readonly migratedKey?: string;
  } = {},
): Promise<WorkbenchMigrationResult> {
  const kv: KeyValueStorageLike | null =
    options.localStorage !== undefined
      ? options.localStorage
      : typeof globalThis !== "undefined" && "localStorage" in globalThis
        ? globalThis.localStorage
        : null;
  const mode = storage.status().mode;
  if (!kv) {
    return {
      migrated: false,
      importedCount: 0,
      skippedCount: 0,
      backupWritten: false,
      storageMode: mode,
      reason: "storage_unavailable",
    };
  }
  const storageKey = options.storageKey ?? LEGACY_WORKBENCH_STORAGE_KEY;
  const backupKey = options.backupKey ?? LEGACY_WORKBENCH_BACKUP_KEY;
  const migratedKey = options.migratedKey ?? LEGACY_WORKBENCH_MIGRATED_KEY;

  let backupWritten = false;
  try {
    if (kv.getItem(migratedKey)) {
      return {
        migrated: false,
        importedCount: 0,
        skippedCount: 0,
        backupWritten: Boolean(kv.getItem(backupKey)),
        storageMode: mode,
        reason: "already_migrated",
      };
    }
    const raw = kv.getItem(storageKey);
    if (!raw) {
      return {
        migrated: false,
        importedCount: 0,
        skippedCount: 0,
        backupWritten: false,
        storageMode: mode,
        reason: "no_legacy_data",
      };
    }

    // Persist the verbatim backup before parsing so malformed legacy JSON is
    // never lost when subsequent shell writes touch the primary storage key.
    backupWritten = Boolean(kv.getItem(backupKey));
    if (!backupWritten) {
      try {
        kv.setItem(backupKey, raw);
        backupWritten = true;
      } catch {
        backupWritten = false;
      }
    }

    const parsed = JSON.parse(raw) as LegacyWorkbenchPayload | null;
    const legacyScripts = Array.isArray(parsed?.scripts) ? parsed.scripts : [];
    const inputs: WorkbenchScriptUpsertInput[] = [];
    for (const item of legacyScripts) {
      if (!item || typeof item.id !== "string" || !item.id.trim()) {
        continue;
      }
      const name =
        typeof item.name === "string" && item.name.trim() ? item.name.trim() : item.id.trim();
      const folder = typeof item.folder === "string" ? item.folder : "";
      const steps = Array.isArray(item.steps) ? (item.steps as readonly ExtensionScriptStep[]) : [];
      inputs.push({
        id: item.id.trim(),
        name,
        description: "",
        scope: "global",
        projectId: "",
        folder,
        program: { steps },
        parameters: [],
        triggers: [],
        origin: "user",
        version: 1,
      });
    }

    if (inputs.length === 0) {
      const currentStatus = storage.status();
      if (!currentStatus.durable) {
        return {
          migrated: false,
          importedCount: 0,
          skippedCount: 0,
          backupWritten,
          storageMode: currentStatus.mode,
          reason: "non_durable_storage",
        };
      }
      try {
        kv.setItem(
          migratedKey,
          JSON.stringify({
            migratedAt: new Date().toISOString(),
            mode: currentStatus.mode,
            importedCount: 0,
            skippedCount: 0,
          }),
        );
      } catch {
        // Ignore quota errors on empty-list marker writes.
      }
      return {
        migrated: true,
        importedCount: 0,
        skippedCount: 0,
        backupWritten,
        storageMode: currentStatus.mode,
      };
    }

    const result = await storage.importScripts(inputs);
    const finalStatus = storage.status();
    if (!finalStatus.durable) {
      // Do not stamp the permanent completion marker when storage is non-durable
      // (or degraded to memory during import), so the next durable session migrates cleanly.
      return {
        migrated: false,
        importedCount: result.imported.length,
        skippedCount: result.skipped.length,
        backupWritten,
        storageMode: finalStatus.mode,
        reason: "non_durable_storage",
      };
    }
    try {
      kv.setItem(
        migratedKey,
        JSON.stringify({
          migratedAt: new Date().toISOString(),
          mode: finalStatus.mode,
          importedCount: result.imported.length,
          skippedCount: result.skipped.length,
        }),
      );
    } catch {
      // Import already succeeded; marker failure is non-fatal because import is idempotent.
    }
    return {
      migrated: true,
      importedCount: result.imported.length,
      skippedCount: result.skipped.length,
      backupWritten,
      storageMode: finalStatus.mode,
    };
  } catch (error) {
    return {
      migrated: false,
      importedCount: 0,
      skippedCount: 0,
      backupWritten,
      storageMode: storage.status().mode,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
