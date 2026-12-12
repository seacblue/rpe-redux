/**
 * Pure data models, schema normalization, fingerprinting, draft compilation,
 * and localStorage UI shell helpers shared by the script workbench library store.
 */
import type {
  ExtensionParameter,
  ExtensionParameterSchema,
} from "../../../../../core/extensions/parameters.ts";
import type { ScriptProgram } from "../../../../../core/extensions/scriptProgram.ts";
import { scriptSelectionKey } from "../../../../../core/extensions/scriptProjection.ts";
import {
  normalizeScriptTriggers,
  type ScriptTriggerDefinition,
} from "../../../../../core/extensions/scriptTriggers.ts";
import {
  programFromSteps,
  StepProgramRefused,
} from "../../../../../core/extensions/stepProgram.ts";
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";
import type { Shortcut } from "../../../../../core/shortcuts/types.ts";
import {
  extractStepsFromProgram,
  LEGACY_WORKBENCH_BACKUP_KEY,
  LEGACY_WORKBENCH_MIGRATED_KEY,
  LEGACY_WORKBENCH_STORAGE_KEY,
  type KeyValueStorageLike,
  type WorkbenchScriptOrigin,
  type WorkbenchScriptRecord,
  type WorkbenchScriptScope,
} from "../../../../../core/global/library/workbenchScripts.ts";
import { isRecord } from "../../../../../core/utils/guards.ts";

const storageKey = LEGACY_WORKBENCH_STORAGE_KEY;

/** Canonical owner identifier shared by all workbench-authored local scripts. */
export const WORKBENCH_LOCAL_OWNER = "workbench-local";

/** One workbench-authored script held in the UI store and synced to storage. */
export interface LibraryScript {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly steps: readonly ExtensionScriptStep[];
  readonly description?: string;
  readonly scope?: WorkbenchScriptScope;
  readonly projectId?: string;
  readonly version?: number;
  readonly createdAt?: string;
  readonly updatedAt?: string;
  readonly parameters?: ExtensionParameterSchema;
  readonly triggers?: readonly ScriptTriggerDefinition[];
  readonly origin?: WorkbenchScriptOrigin;
}

/** Workbench-owned name and folder overrides for any registered script. */
export interface ScriptLibraryMetadata {
  readonly name: string;
  readonly folder: string;
}

/** Snapshot of folders, local scripts, editable drafts, shortcuts, triggers, and local metadata. */
export interface ScriptLibraryState {
  readonly folders: readonly { readonly id: string; readonly name: string }[];
  readonly scripts: readonly LibraryScript[];
  readonly drafts: Readonly<Record<string, readonly ExtensionScriptStep[]>>;
  readonly metadata?: Readonly<Record<string, ScriptLibraryMetadata>>;
  /** Legacy fallback bindings migrated into `shortcutRegistry` when present. */
  readonly shortcuts?: Readonly<Record<string, readonly Shortcut[]>>;
  /** Per-script declarative gesture triggers keyed by selection key. */
  readonly triggers?: Readonly<Record<string, readonly ScriptTriggerDefinition[]>>;
}

/** Selection key for one workbench-owned local script. */
export function workbenchLocalSelectionKey(scriptId: string): string {
  return scriptSelectionKey({ owner: WORKBENCH_LOCAL_OWNER, scriptId });
}

/**
 * Normalize stored parameter definitions (either an `ExtensionParameterSchema`
 * object or a legacy array of named parameters) into `ExtensionParameterSchema`.
 */
export function normalizeStoredParameterSchema(raw: unknown): ExtensionParameterSchema | undefined {
  if (!raw) {
    return undefined;
  }
  if (isRecord(raw) && isRecord(raw.parameters)) {
    const entries = Object.entries(raw.parameters);
    if (entries.length === 0) {
      return undefined;
    }
    return raw as unknown as ExtensionParameterSchema;
  }
  if (Array.isArray(raw)) {
    const map: Record<string, ExtensionParameter> = {};
    for (const entry of raw) {
      if (!isRecord(entry) || typeof entry.name !== "string" || !entry.name.trim()) {
        continue;
      }
      if (typeof entry.kind !== "string") {
        continue;
      }
      map[entry.name.trim()] = entry as unknown as ExtensionParameter;
    }
    return Object.keys(map).length > 0 ? { parameters: map } : undefined;
  }
  return undefined;
}

/** Normalize persisted trigger map entries into canonical `ScriptTriggerDefinition[]`. */
export function normalizeStoredTriggers(
  raw: unknown,
): Readonly<Record<string, readonly ScriptTriggerDefinition[]>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const normalized: Record<string, readonly ScriptTriggerDefinition[]> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const list = Array.isArray(value)
      ? normalizeScriptTriggers(value)
      : value && typeof value === "object"
        ? normalizeScriptTriggers([value])
        : [];
    if (list.length > 0) {
      normalized[key] = list;
    }
  }
  return normalized;
}

/** Resolve the effective canonical triggers list for one local script across map + script fields. */
export function effectiveLocalScriptTriggers(
  script: LibraryScript,
  triggersMap?: Readonly<Record<string, readonly ScriptTriggerDefinition[]>>,
): readonly ScriptTriggerDefinition[] {
  const key = workbenchLocalSelectionKey(script.id);
  if (triggersMap && Object.hasOwn(triggersMap, key)) {
    return normalizeScriptTriggers(triggersMap[key]);
  }
  return normalizeScriptTriggers(script.triggers);
}

/** Compute a canonical fingerprint across every persisted script field for mutation diffing. */
export function scriptPersistedFingerprint(
  script: LibraryScript,
  triggersMap?: Readonly<Record<string, readonly ScriptTriggerDefinition[]>>,
): string {
  const scope = script.scope ?? "global";
  return JSON.stringify({
    name: script.name,
    description: script.description ?? "",
    scope,
    projectId: scope === "project" ? (script.projectId ?? "").trim() : "",
    folder: script.folder,
    steps: script.steps,
    parameters: normalizeStoredParameterSchema(script.parameters) ?? [],
    triggers: effectiveLocalScriptTriggers(script, triggersMap),
    origin: script.origin ?? "user",
  });
}

/** Convert a persisted backend/IndexedDB script record into a workbench `LibraryScript`. */
export function libraryScriptFromRecord(record: WorkbenchScriptRecord): LibraryScript {
  const parameters = normalizeStoredParameterSchema(record.parameters);
  const triggers = normalizeScriptTriggers(record.triggers);
  return {
    id: record.id,
    name: record.name,
    folder: record.folder,
    steps: extractStepsFromProgram(record.program),
    description: record.description,
    scope: record.scope,
    projectId: record.projectId,
    version: record.version,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(parameters ? { parameters } : {}),
    ...(triggers.length > 0 ? { triggers } : {}),
    origin: record.origin,
  };
}

/** Merge persisted local script triggers into the workbench selection-keyed triggers map. */
export function mergeTriggersMapWithScripts(
  baseTriggers: Readonly<Record<string, readonly ScriptTriggerDefinition[]>> | undefined,
  scripts: readonly LibraryScript[],
  pendingIds: ReadonlySet<string>,
): Readonly<Record<string, readonly ScriptTriggerDefinition[]>> {
  const localPrefix = `${WORKBENCH_LOCAL_OWNER}:`;
  const next: Record<string, readonly ScriptTriggerDefinition[]> = {};
  const liveLocalIds = new Set(scripts.map((script) => script.id));
  for (const [key, value] of Object.entries(baseTriggers ?? {})) {
    if (!key.startsWith(localPrefix)) {
      next[key] = value;
      continue;
    }
    const scriptId = key.slice(localPrefix.length);
    if (pendingIds.has(scriptId) && liveLocalIds.has(scriptId)) {
      next[key] = value;
    }
  }
  for (const script of scripts) {
    if (pendingIds.has(script.id)) {
      continue;
    }
    const key = workbenchLocalSelectionKey(script.id);
    const triggers = normalizeScriptTriggers(script.triggers);
    if (triggers.length > 0) {
      next[key] = triggers;
    }
  }
  return next;
}

/** Resolve browser localStorage when available in the current runtime. */
export function defaultLocalStorage(): KeyValueStorageLike | null {
  if (typeof globalThis === "undefined") {
    return null;
  }
  try {
    const candidate = "localStorage" in globalThis ? globalThis.localStorage : null;
    // Node exposes a `localStorage` shell whose storage methods are absent unless
    // persistent storage is enabled; treat that unusable shell as unavailable.
    if (!candidate || typeof candidate.getItem !== "function" || typeof candidate.setItem !== "function") {
      return null;
    }
    return candidate;
  } catch {
    return null;
  }
}

/** Preserve raw legacy `localStorage` data in `.backup` if unmigrated or malformed. */
function backupLegacyShellIfNeeded(kv: KeyValueStorageLike, raw: string | null): void {
  if (!raw || kv.getItem(LEGACY_WORKBENCH_BACKUP_KEY)) {
    return;
  }
  let corrupt = false;
  try {
    JSON.parse(raw);
  } catch {
    corrupt = true;
  }
  if (corrupt || !kv.getItem(LEGACY_WORKBENCH_MIGRATED_KEY)) {
    try {
      kv.setItem(LEGACY_WORKBENCH_BACKUP_KEY, raw);
    } catch {
      // Best-effort backup; quota errors must not crash UI shell reads/writes.
    }
  }
}

/** Read the raw localStorage shell (folders, drafts, metadata, shortcuts, triggers, and cached scripts). */
export function readLocalStorageShell(
  kv: KeyValueStorageLike | null = defaultLocalStorage(),
): ScriptLibraryState {
  if (!kv) {
    return { folders: [], scripts: [], drafts: {}, metadata: {}, shortcuts: {}, triggers: {} };
  }
  const raw = kv.getItem(storageKey);
  if (!raw) {
    return { folders: [], scripts: [], drafts: {}, metadata: {}, shortcuts: {}, triggers: {} };
  }
  try {
    const value = JSON.parse(raw) as Partial<ScriptLibraryState> | null;
    if (value && Array.isArray(value.folders) && Array.isArray(value.scripts)) {
      const scripts = value.scripts.map((script) => {
        const parameters = normalizeStoredParameterSchema(script.parameters);
        const triggers = normalizeScriptTriggers(script.triggers);
        return {
          ...script,
          ...(parameters ? { parameters } : {}),
          ...(triggers.length > 0 ? { triggers } : {}),
        };
      });
      return {
        folders: value.folders,
        scripts,
        drafts: value.drafts && typeof value.drafts === "object" ? value.drafts : {},
        metadata: value.metadata && typeof value.metadata === "object" ? value.metadata : {},
        shortcuts: value.shortcuts && typeof value.shortcuts === "object" ? value.shortcuts : {},
        triggers: normalizeStoredTriggers(value.triggers),
      };
    }
  } catch {
    // Preserve malformed legacy JSON before returning an empty in-memory shell.
    backupLegacyShellIfNeeded(kv, raw);
  }
  return { folders: [], scripts: [], drafts: {}, metadata: {}, shortcuts: {}, triggers: {} };
}

/** Write the local UI mirror (folders, drafts, metadata, shortcuts, triggers, and script cache). */
export function writeLocalStorageShell(
  library: ScriptLibraryState,
  kv: KeyValueStorageLike | null = defaultLocalStorage(),
): boolean {
  if (!kv) {
    return false;
  }
  try {
    backupLegacyShellIfNeeded(kv, kv.getItem(storageKey));
    kv.setItem(storageKey, JSON.stringify(library));
    return true;
  } catch {
    return false;
  }
}

/** Compile declarative workbench steps into a `ScriptProgram` for `programOverride` execution. */
export function compileWorkbenchDraftProgram(
  steps: readonly ExtensionScriptStep[],
  source = "",
):
  | { readonly ok: true; readonly program: ScriptProgram }
  | { readonly ok: false; readonly reason: string } {
  try {
    const program = programFromSteps(steps, {
      source,
      resolveText: (text) => (typeof text === "string" ? text : text.key),
    });
    return { ok: true, program };
  } catch (error) {
    if (error instanceof StepProgramRefused) {
      return { ok: false, reason: error.message };
    }
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
