/**
 * Pure data models, fingerprinting, draft compilation, and localStorage UI
 * shell helpers shared by the script workbench library store.
 */
import type { TrustedExtensionManifest } from "../../../../../core/extensions/extensionContract.ts";
import type { ScriptProgram } from "../../../../../core/extensions/scriptProgram.ts";
import {
  programFromSteps,
  StepProgramRefused,
} from "../../../../../core/extensions/stepProgram.ts";
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";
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

const storageKey = LEGACY_WORKBENCH_STORAGE_KEY;

/** Registry owner namespace assigned to workbench-authored local scripts. */
export const WORKBENCH_LOCAL_OWNER = "workbench-local";

/** Trusted manifest shared by all host-owned declarative workbench scripts. */
export const WORKBENCH_LOCAL_MANIFEST: TrustedExtensionManifest = Object.freeze({
  id: WORKBENCH_LOCAL_OWNER,
  name: "My scripts",
  version: "1.0.0",
  kind: "data-only",
  engines: { "rpe-redux": 1 },
  capabilities: Object.freeze([
    "chart.read",
    "chart.write",
    "selection.read",
    "ui.notice",
  ] as const),
  translations: Object.freeze({
    en: Object.freeze({ name: "My scripts" }),
    zh: Object.freeze({ name: "我的脚本" }),
  }),
});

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
  readonly parameters?: unknown;
  readonly triggers?: readonly unknown[];
  readonly origin?: WorkbenchScriptOrigin;
}

/** Workbench-owned name and folder overrides for any registered script. */
export interface ScriptLibraryMetadata {
  readonly name: string;
  readonly folder: string;
}

/** Snapshot of folders, local scripts, editable drafts, and local metadata. */
export interface ScriptLibraryState {
  readonly folders: readonly { readonly id: string; readonly name: string }[];
  readonly scripts: readonly LibraryScript[];
  readonly drafts: Readonly<Record<string, readonly ExtensionScriptStep[]>>;
  readonly metadata?: Readonly<Record<string, ScriptLibraryMetadata>>;
}

/** Build the registry key used when a workbench local script is registered. */
export function workbenchLocalScriptKey(scriptId: string): string {
  return `${WORKBENCH_LOCAL_OWNER}:${scriptId}`;
}

/** Compute a canonical fingerprint across every persisted script field for mutation diffing. */
export function scriptPersistedFingerprint(script: LibraryScript): string {
  const scope = script.scope ?? "global";
  return JSON.stringify({
    name: script.name,
    description: script.description ?? "",
    scope,
    projectId: scope === "project" ? (script.projectId ?? "").trim() : "",
    folder: script.folder,
    steps: script.steps,
    parameters: script.parameters ?? [],
    triggers: script.triggers ?? [],
    origin: script.origin ?? "user",
  });
}

/** Compute a deterministic fingerprint for one local script registration. */
export function localRegistrationFingerprint(script: LibraryScript): string {
  return JSON.stringify({
    name: script.name,
    description: script.description ?? "",
    steps: script.steps,
    origin: script.origin ?? "user",
  });
}

/** Convert a persisted backend/IndexedDB script record into a workbench `LibraryScript`. */
export function libraryScriptFromRecord(record: WorkbenchScriptRecord): LibraryScript {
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
    parameters: record.parameters,
    triggers: record.triggers,
    origin: record.origin,
  };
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

/** Read the raw localStorage shell (folders, drafts, metadata, and cached scripts). */
export function readLocalStorageShell(
  kv: KeyValueStorageLike | null = defaultLocalStorage(),
): ScriptLibraryState {
  if (!kv) {
    return { folders: [], scripts: [], drafts: {}, metadata: {} };
  }
  const raw = kv.getItem(storageKey);
  if (!raw) {
    return { folders: [], scripts: [], drafts: {}, metadata: {} };
  }
  try {
    const value = JSON.parse(raw) as ScriptLibraryState | null;
    if (value && Array.isArray(value.folders) && Array.isArray(value.scripts) && value.drafts) {
      return {
        folders: value.folders,
        scripts: value.scripts,
        drafts: value.drafts,
        metadata: value.metadata ?? {},
      };
    }
  } catch {
    // Preserve malformed legacy JSON before returning an empty in-memory shell.
    backupLegacyShellIfNeeded(kv, raw);
  }
  return { folders: [], scripts: [], drafts: {}, metadata: {} };
}

/** Write the local UI mirror (folders, drafts, metadata, and script cache). */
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
