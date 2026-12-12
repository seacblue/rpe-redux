/**
 * Local fallback persistence engines (IndexedDB and explicit non-durable
 * memory) plus shared normalization helpers for workbench scripts.
 */
import type { ExtensionScriptStep } from "../../extensions/steps.ts";
import { isRecord } from "../../utils/guards.ts";
import { LocalLibraryError } from "./http.ts";
import type {
  WorkbenchScriptFilter,
  WorkbenchScriptImportResult,
  WorkbenchScriptOrigin,
  WorkbenchScriptProgramPayload,
  WorkbenchScriptRecord,
  WorkbenchScriptSaveResult,
  WorkbenchScriptScope,
  WorkbenchScriptStorage,
  WorkbenchScriptUpsertInput,
  WorkbenchStorageStatus,
} from "./workbenchScripts.ts";

const IDB_DATABASE_NAME = "rpe-redux.workbench-scripts.v1";
const IDB_STORE_NAME = "scripts";
const IDB_VERSION = 1;
const RFC3339_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/** Parse and canonicalize an optional RFC3339 timestamp string to UTC ISO-8601. */
function normalizeOptionalTimestamp(raw: unknown, field: string): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw !== "string") {
    throw new LocalLibraryError(`${field} must be an RFC3339 timestamp string`, {
      status: 400,
      code: "invalid_script",
    });
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }
  const parsedMs = RFC3339_TIMESTAMP_RE.test(trimmed) ? Date.parse(trimmed) : Number.NaN;
  if (!Number.isFinite(parsedMs)) {
    throw new LocalLibraryError(`${field} must be a valid RFC3339 timestamp`, {
      status: 400,
      code: "invalid_script",
    });
  }
  return new Date(parsedMs).toISOString();
}

/** Compare two timestamps chronologically when both parse cleanly, falling back lexically. */
function compareTimestamps(left: string, right: string): number {
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs)) {
    return leftMs < rightMs ? -1 : leftMs > rightMs ? 1 : 0;
  }
  return left.localeCompare(right);
}

/** Validate `parameters` as either a JSON array or an `ExtensionParameterSchema` object. */
function normalizeParametersValue(raw: unknown): unknown {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (Array.isArray(raw) || isRecord(raw)) {
    return raw;
  }
  throw new LocalLibraryError("Workbench script parameters must be an array or object", {
    status: 400,
    code: "invalid_script",
  });
}

/** Validate `triggers` as a JSON array (defaults to empty array). */
function normalizeTriggersValue(raw: unknown): readonly unknown[] {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (Array.isArray(raw)) {
    return raw;
  }
  throw new LocalLibraryError("Workbench script triggers must be an array", {
    status: 400,
    code: "invalid_script",
  });
}

/** Validate `origin` provenance (`"user"` or `"ai"`, defaults to `"user"`). */
function normalizeOriginValue(raw: unknown): WorkbenchScriptOrigin {
  if (raw === undefined || raw === null || raw === "") {
    return "user";
  }
  if (raw === "user" || raw === "ai") {
    return raw;
  }
  throw new LocalLibraryError(`Invalid workbench script origin: ${String(raw)}`, {
    status: 400,
    code: "invalid_script",
  });
}

/** Extract declarative `ExtensionScriptStep[]` from a stored program payload. */
export function extractStepsFromProgram(program: unknown): readonly ExtensionScriptStep[] {
  if (Array.isArray(program)) {
    return program as readonly ExtensionScriptStep[];
  }
  if (isRecord(program) && Array.isArray(program.steps)) {
    return program.steps as readonly ExtensionScriptStep[];
  }
  return [];
}

/** Normalize an authored program or step list into the canonical persisted JSON object. */
export function normalizeProgramPayload(
  input: Pick<WorkbenchScriptUpsertInput, "steps" | "program">,
): WorkbenchScriptProgramPayload | Record<string, unknown> {
  if (input.program !== undefined && input.program !== null) {
    if (Array.isArray(input.program)) {
      return { steps: input.program as readonly ExtensionScriptStep[] };
    }
    if (isRecord(input.program)) {
      if (input.steps !== undefined && !Array.isArray(input.program.steps)) {
        return { ...input.program, steps: [...input.steps] };
      }
      return input.program;
    }
  }
  return { steps: input.steps ? [...input.steps] : [] };
}

/** Coerce a backend or local record into a validated `WorkbenchScriptRecord`. */
export function normalizeWorkbenchRecord(raw: unknown): WorkbenchScriptRecord {
  if (!isRecord(raw)) {
    throw new Error("Invalid workbench script record");
  }
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!id || !name) {
    throw new Error("Workbench script record requires id and name");
  }
  const scope: WorkbenchScriptScope = raw.scope === "project" ? "project" : "global";
  const projectId =
    scope === "project" && typeof raw.projectId === "string" ? raw.projectId.trim() : "";
  const now = new Date().toISOString();
  const program = normalizeProgramPayload({
    program: raw.program,
    steps: Array.isArray(raw.steps) ? (raw.steps as readonly ExtensionScriptStep[]) : undefined,
  });
  return {
    id,
    name,
    description: typeof raw.description === "string" ? raw.description : "",
    scope,
    projectId,
    folder: typeof raw.folder === "string" ? raw.folder : "",
    program,
    parameters:
      raw.parameters === undefined || raw.parameters === null
        ? []
        : Array.isArray(raw.parameters) || isRecord(raw.parameters)
          ? raw.parameters
          : [],
    triggers: Array.isArray(raw.triggers) ? raw.triggers : [],
    origin: raw.origin === "ai" ? "ai" : "user",
    version:
      typeof raw.version === "number" && Number.isInteger(raw.version) && raw.version > 0
        ? raw.version
        : 1,
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : now,
  };
}

/** Validated upsert input shape consumed by HTTP, IndexedDB, and memory stores. */
export interface NormalizedWorkbenchUpsert {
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
  readonly expectedVersion?: number;
  readonly version?: number;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

/** Validate and normalize one upsert input before writing to any backend. */
export function normalizeWorkbenchUpsert(
  input: WorkbenchScriptUpsertInput,
): NormalizedWorkbenchUpsert {
  const id = input.id.trim();
  const name = input.name.trim();
  if (!id) {
    throw new LocalLibraryError("Workbench script id must be non-empty", {
      status: 400,
      code: "invalid_script",
    });
  }
  if (!name) {
    throw new LocalLibraryError("Workbench script name must be non-empty", {
      status: 400,
      code: "invalid_script",
    });
  }
  const scope: WorkbenchScriptScope = input.scope ?? "global";
  if (scope !== "global" && scope !== "project") {
    throw new LocalLibraryError(`Invalid workbench script scope: ${String(scope)}`, {
      status: 400,
      code: "invalid_script",
    });
  }
  const projectId = scope === "project" ? (input.projectId ?? "").trim() : "";
  if (scope === "project" && !projectId) {
    throw new LocalLibraryError("Project-scoped workbench scripts require projectId", {
      status: 400,
      code: "invalid_script",
    });
  }
  if (
    input.expectedVersion !== undefined &&
    (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0)
  ) {
    throw new LocalLibraryError("expectedVersion must be a non-negative integer", {
      status: 400,
      code: "invalid_script",
    });
  }
  const createdAt = normalizeOptionalTimestamp(input.createdAt, "createdAt");
  const updatedAt = normalizeOptionalTimestamp(input.updatedAt, "updatedAt");
  return {
    id,
    name,
    description: input.description ?? "",
    scope,
    projectId,
    folder: input.folder ?? "",
    program: normalizeProgramPayload(input),
    parameters: normalizeParametersValue(input.parameters),
    triggers: normalizeTriggersValue(input.triggers),
    origin: normalizeOriginValue(input.origin),
    ...(input.expectedVersion !== undefined ? { expectedVersion: input.expectedVersion } : {}),
    ...(input.version !== undefined ? { version: input.version } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

/** Apply the shared scope/project filter semantics used by SQLite and local stores. */
function matchesFilter(record: WorkbenchScriptRecord, filter?: WorkbenchScriptFilter): boolean {
  if (!filter) {
    return true;
  }
  const scope = filter.scope;
  const projectId = filter.projectId?.trim() ?? "";
  if (scope === "global") {
    return record.scope === "global";
  }
  if (scope === "project") {
    if (record.scope !== "project") {
      return false;
    }
    return !projectId || record.projectId === projectId;
  }
  if (projectId) {
    return (
      record.scope === "global" || (record.scope === "project" && record.projectId === projectId)
    );
  }
  return true;
}

/** Sort scripts identically to the SQLite index order (`updatedAt DESC`, `id ASC`). */
function sortRecords(records: readonly WorkbenchScriptRecord[]): WorkbenchScriptRecord[] {
  return [...records].sort((left, right) => {
    const cmp = compareTimestamps(right.updatedAt, left.updatedAt);
    if (cmp !== 0) {
      return cmp;
    }
    return left.id.localeCompare(right.id);
  });
}

/** Apply optional pagination slice (`offset`, `limit`) to a sorted list. */
function paginateRecords(
  records: readonly WorkbenchScriptRecord[],
  filter?: WorkbenchScriptFilter,
): WorkbenchScriptRecord[] {
  const offset =
    filter?.offset !== undefined && Number.isInteger(filter.offset) && filter.offset > 0
      ? filter.offset
      : 0;
  const limit =
    filter?.limit !== undefined && Number.isInteger(filter.limit) && filter.limit > 0
      ? filter.limit
      : undefined;
  return limit !== undefined ? records.slice(offset, offset + limit) : records.slice(offset);
}

/** Decide whether an existing stored row should block an idempotent import row. */
function shouldSkipImport(
  existing: WorkbenchScriptRecord | undefined,
  incoming: NormalizedWorkbenchUpsert,
): boolean {
  if (!existing) {
    return false;
  }
  const incomingVersion = incoming.version ?? 0;
  if (incomingVersion <= 0 || existing.version >= incomingVersion) {
    return true;
  }
  if (incoming.updatedAt && compareTimestamps(existing.updatedAt, incoming.updatedAt) >= 0) {
    return true;
  }
  return false;
}

/** Open the browser IndexedDB database used when no Go sidecar is active. */
function openWorkbenchDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(IDB_DATABASE_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        const store = db.createObjectStore(IDB_STORE_NAME, { keyPath: "id" });
        store.createIndex("scope_project", ["scope", "projectId"], { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Failed to open IndexedDB"));
  });
}

/** Resolve browser IndexedDB when running in a browser environment. */
function defaultIndexedDbFactory(): IDBFactory | undefined {
  return typeof globalThis !== "undefined" ? globalThis.indexedDB : undefined;
}

/** Create an in-memory fallback store with explicit non-durable status reporting. */
export function createMemoryWorkbenchScriptStorage(
  degradedReason = "indexeddb_unavailable",
  lastError?: string,
): WorkbenchScriptStorage {
  const rows = new Map<string, WorkbenchScriptRecord>();
  const statusSnapshot: WorkbenchStorageStatus = Object.freeze({
    mode: "memory",
    durable: false,
    degradedReason,
    ...(lastError ? { lastError } : {}),
  });

  return {
    status: () => statusSnapshot,
    async list(filter) {
      return paginateRecords(
        sortRecords([...rows.values()].filter((record) => matchesFilter(record, filter))),
        filter,
      );
    },
    async get(id) {
      return rows.get(id) ?? null;
    },
    async save(input) {
      const normalized = normalizeWorkbenchUpsert(input);
      const existing = rows.get(normalized.id);
      if (!existing && normalized.expectedVersion !== undefined && normalized.expectedVersion > 0) {
        throw new LocalLibraryError("Workbench script version conflict", {
          status: 409,
          code: "version_conflict",
          details: { currentVersion: 0 },
        });
      }
      if (
        existing &&
        normalized.expectedVersion !== undefined &&
        existing.version !== normalized.expectedVersion
      ) {
        throw new LocalLibraryError("Workbench script version conflict", {
          status: 409,
          code: "version_conflict",
          details: { currentVersion: existing.version },
        });
      }
      const now = new Date().toISOString();
      const record: WorkbenchScriptRecord = {
        id: normalized.id,
        name: normalized.name,
        description: normalized.description,
        scope: normalized.scope,
        projectId: normalized.projectId,
        folder: normalized.folder,
        program: normalized.program,
        parameters: normalized.parameters,
        triggers: normalized.triggers,
        origin: normalized.origin,
        version: existing ? existing.version + 1 : 1,
        createdAt: existing ? existing.createdAt : (normalized.createdAt ?? now),
        updatedAt: normalized.updatedAt ?? now,
      };
      rows.set(record.id, record);
      return { script: record, created: !existing };
    },
    async delete(id) {
      return rows.delete(id);
    },
    async importScripts(scripts) {
      const imported: WorkbenchScriptRecord[] = [];
      const skipped: string[] = [];
      const now = new Date().toISOString();
      for (const raw of scripts) {
        const normalized = normalizeWorkbenchUpsert(raw);
        const existing = rows.get(normalized.id);
        if (shouldSkipImport(existing, normalized)) {
          skipped.push(normalized.id);
          continue;
        }
        const record: WorkbenchScriptRecord = {
          id: normalized.id,
          name: normalized.name,
          description: normalized.description,
          scope: normalized.scope,
          projectId: normalized.projectId,
          folder: normalized.folder,
          program: normalized.program,
          parameters: normalized.parameters,
          triggers: normalized.triggers,
          origin: normalized.origin,
          version: normalized.version && normalized.version > 0 ? normalized.version : 1,
          createdAt: existing ? existing.createdAt : (normalized.createdAt ?? now),
          updatedAt: normalized.updatedAt ?? now,
        };
        rows.set(record.id, record);
        imported.push(record);
      }
      return { imported, skipped, total: scripts.length };
    },
  };
}

/** Create an IndexedDB-backed workbench script store for browser-only sessions. */
export function createIndexedDbWorkbenchScriptStorage(
  indexedDbFactory: IDBFactory | undefined = defaultIndexedDbFactory(),
): WorkbenchScriptStorage {
  let dbPromise: Promise<IDBDatabase> | null = null;
  let memoryFallback: WorkbenchScriptStorage | null = null;
  let currentStatus: WorkbenchStorageStatus = indexedDbFactory
    ? Object.freeze({ mode: "indexeddb", durable: true })
    : Object.freeze({
        mode: "memory",
        durable: false,
        degradedReason: "indexeddb_unavailable",
      });

  const degradeToMemory = (reason: string, error?: unknown): WorkbenchScriptStorage => {
    const message = error instanceof Error ? error.message : error ? String(error) : undefined;
    if (!memoryFallback) {
      memoryFallback = createMemoryWorkbenchScriptStorage(reason, message);
    }
    currentStatus = Object.freeze({
      mode: "memory",
      durable: false,
      degradedReason: reason,
      ...(message ? { lastError: message } : {}),
    });
    return memoryFallback;
  };

  const withDb = async <T>(
    run: (db: IDBDatabase) => Promise<T>,
    fallback: (memory: WorkbenchScriptStorage) => Promise<T>,
  ): Promise<T> => {
    if (!indexedDbFactory || memoryFallback) {
      return fallback(degradeToMemory("indexeddb_unavailable"));
    }
    let db: IDBDatabase;
    try {
      dbPromise ??= openWorkbenchDatabase(indexedDbFactory);
      db = await dbPromise;
    } catch (error) {
      dbPromise = null;
      return fallback(degradeToMemory("indexeddb_error", error));
    }
    try {
      return await run(db);
    } catch (error) {
      // Business errors such as 409 version_conflict, 404, or 400 validation
      // rejections must propagate intact rather than degrading healthy IDB storage.
      if (error instanceof LocalLibraryError) {
        throw error;
      }
      dbPromise = null;
      return fallback(degradeToMemory("indexeddb_error", error));
    }
  };

  return {
    status: () => currentStatus,
    list(filter) {
      return withDb(
        (db) =>
          new Promise<readonly WorkbenchScriptRecord[]>((resolve, reject) => {
            const tx = db.transaction(IDB_STORE_NAME, "readonly");
            const req = tx.objectStore(IDB_STORE_NAME).getAll();
            let raw: unknown[] = [];
            req.onerror = () => reject(req.error ?? new Error("IndexedDB list failed"));
            req.onsuccess = () => {
              raw = Array.isArray(req.result) ? req.result : [];
            };
            tx.oncomplete = () => {
              try {
                resolve(
                  paginateRecords(
                    sortRecords(
                      raw
                        .map((item) => normalizeWorkbenchRecord(item))
                        .filter((record) => matchesFilter(record, filter)),
                    ),
                    filter,
                  ),
                );
              } catch (error) {
                reject(error);
              }
            };
            tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
            tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
          }),
        (memory) => memory.list(filter),
      );
    },
    get(id) {
      return withDb(
        (db) =>
          new Promise<WorkbenchScriptRecord | null>((resolve, reject) => {
            const tx = db.transaction(IDB_STORE_NAME, "readonly");
            const req = tx.objectStore(IDB_STORE_NAME).get(id);
            let raw: unknown = undefined;
            req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
            req.onsuccess = () => {
              raw = req.result;
            };
            tx.oncomplete = () => {
              try {
                resolve(raw ? normalizeWorkbenchRecord(raw) : null);
              } catch (error) {
                reject(error);
              }
            };
            tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
            tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
          }),
        (memory) => memory.get(id),
      );
    },
    save(input) {
      const normalized = normalizeWorkbenchUpsert(input);
      return withDb(
        (db) =>
          new Promise<WorkbenchScriptSaveResult>((resolve, reject) => {
            const tx = db.transaction(IDB_STORE_NAME, "readwrite");
            const objectStore = tx.objectStore(IDB_STORE_NAME);
            let savedRecord: WorkbenchScriptRecord | null = null;
            let created = false;
            let conflictError: LocalLibraryError | null = null;

            const getReq = objectStore.get(normalized.id);
            getReq.onerror = () => reject(getReq.error ?? new Error("IndexedDB read failed"));
            getReq.onsuccess = () => {
              const existing = getReq.result ? normalizeWorkbenchRecord(getReq.result) : undefined;
              if (
                !existing &&
                normalized.expectedVersion !== undefined &&
                normalized.expectedVersion > 0
              ) {
                conflictError = new LocalLibraryError("Workbench script version conflict", {
                  status: 409,
                  code: "version_conflict",
                  details: { currentVersion: 0 },
                });
                tx.abort();
                return;
              }
              if (
                existing &&
                normalized.expectedVersion !== undefined &&
                existing.version !== normalized.expectedVersion
              ) {
                conflictError = new LocalLibraryError("Workbench script version conflict", {
                  status: 409,
                  code: "version_conflict",
                  details: { currentVersion: existing.version },
                });
                tx.abort();
                return;
              }
              const now = new Date().toISOString();
              savedRecord = {
                id: normalized.id,
                name: normalized.name,
                description: normalized.description,
                scope: normalized.scope,
                projectId: normalized.projectId,
                folder: normalized.folder,
                program: normalized.program,
                parameters: normalized.parameters,
                triggers: normalized.triggers,
                origin: normalized.origin,
                version: existing ? existing.version + 1 : 1,
                createdAt: existing ? existing.createdAt : (normalized.createdAt ?? now),
                updatedAt: normalized.updatedAt ?? now,
              };
              created = !existing;
              objectStore.put(savedRecord);
            };
            tx.oncomplete = () => {
              if (savedRecord) {
                resolve({ script: savedRecord, created });
              } else {
                reject(new Error("IndexedDB save completed without writing record"));
              }
            };
            tx.onabort = () =>
              reject(conflictError ?? tx.error ?? new Error("IndexedDB transaction aborted"));
            tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
          }),
        (memory) => memory.save(input),
      );
    },
    delete(id) {
      return withDb(
        (db) =>
          new Promise<boolean>((resolve, reject) => {
            const tx = db.transaction(IDB_STORE_NAME, "readwrite");
            const objectStore = tx.objectStore(IDB_STORE_NAME);
            let existed = false;
            const getReq = objectStore.get(id);
            getReq.onerror = () => reject(getReq.error ?? new Error("IndexedDB read failed"));
            getReq.onsuccess = () => {
              if (getReq.result) {
                existed = true;
                objectStore.delete(id);
              }
            };
            tx.oncomplete = () => resolve(existed);
            tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
            tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
          }),
        (memory) => memory.delete(id),
      );
    },
    importScripts(scripts) {
      const normalizedList = scripts.map(normalizeWorkbenchUpsert);
      return withDb(
        (db) =>
          new Promise<WorkbenchScriptImportResult>((resolve, reject) => {
            const tx = db.transaction(IDB_STORE_NAME, "readwrite");
            const objectStore = tx.objectStore(IDB_STORE_NAME);
            const imported: WorkbenchScriptRecord[] = [];
            const skipped: string[] = [];
            const now = new Date().toISOString();

            const processAt = (index: number): void => {
              if (index >= normalizedList.length) {
                return;
              }
              const normalized = normalizedList[index];
              const getReq = objectStore.get(normalized.id);
              getReq.onerror = () => reject(getReq.error ?? new Error("IndexedDB read failed"));
              getReq.onsuccess = () => {
                const existing = getReq.result
                  ? normalizeWorkbenchRecord(getReq.result)
                  : undefined;
                if (shouldSkipImport(existing, normalized)) {
                  skipped.push(normalized.id);
                } else {
                  const record: WorkbenchScriptRecord = {
                    id: normalized.id,
                    name: normalized.name,
                    description: normalized.description,
                    scope: normalized.scope,
                    projectId: normalized.projectId,
                    folder: normalized.folder,
                    program: normalized.program,
                    parameters: normalized.parameters,
                    triggers: normalized.triggers,
                    origin: normalized.origin,
                    version: normalized.version && normalized.version > 0 ? normalized.version : 1,
                    createdAt: existing ? existing.createdAt : (normalized.createdAt ?? now),
                    updatedAt: normalized.updatedAt ?? now,
                  };
                  objectStore.put(record);
                  imported.push(record);
                }
                processAt(index + 1);
              };
            };

            processAt(0);
            tx.oncomplete = () => resolve({ imported, skipped, total: scripts.length });
            tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
            tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
          }),
        (memory) => memory.importScripts(scripts),
      );
    },
  };
}
