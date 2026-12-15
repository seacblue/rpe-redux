/**
 * Host facade for inspecting, compiling, previewing, and saving workbench
 * declarative scripts.
 *
 * Read, static compilation, and detached preview calls never mutate the active
 * chart. Saving through this facade enforces the user-controlled
 * `allowScriptWrite` policy gate and notifies mounted workbench views on
 * success.
 */
import { codeCellAccessMode, type CodeCellAccessMode } from "../codecell/enabled.ts";
import {
  createWorkbenchScriptStorage,
  type WorkbenchScriptFilter,
  type WorkbenchScriptRecord,
  type WorkbenchScriptSaveResult,
  type WorkbenchScriptStorage,
  type WorkbenchScriptUpsertInput,
  type WorkbenchStorageStatus,
} from "../global/library/workbenchScripts.ts";
import {
  authorizeWorkbenchScriptSave,
  compileWorkbenchScript,
  isWorkbenchScriptWriteAllowed,
  notifyWorkbenchScriptsChanged,
  previewWorkbenchScript,
  type WorkbenchCompileResult,
  type WorkbenchPreviewOptions,
  type WorkbenchPreviewResult,
  type WorkbenchScriptInteropInput,
} from "../edit/codecell/workbenchScriptInterop.ts";
import { scriptRegistry, type ExtensionScriptSnapshot } from "../extensions/scripts.ts";

let customStorage: WorkbenchScriptStorage | null = null;
let defaultStorage: WorkbenchScriptStorage | null = null;

/** Resolve the active workbench script store used by the `scripts` facade. */
function activeStorage(): WorkbenchScriptStorage {
  if (customStorage) {
    return customStorage;
  }
  defaultStorage ??= createWorkbenchScriptStorage();
  return defaultStorage;
}

/**
 * Override the workbench script store used by `redux.scripts` (used by tests
 * and custom hosts). Returns a disposer that restores the default store.
 */
export function setScriptsApiStorage(storage: WorkbenchScriptStorage | null): () => void {
  customStorage = storage;
  return () => {
    if (customStorage === storage) {
      customStorage = null;
    }
  };
}

/** Controlled error thrown when an unauthorized caller attempts to save a script. */
export class WorkbenchScriptAccessError extends Error {
  readonly code: "disabled" | "capabilityDenied" | "invalid_request" | "compile_error";

  constructor(
    code: "disabled" | "capabilityDenied" | "invalid_request" | "compile_error",
    message: string,
  ) {
    super(message);
    this.name = "WorkbenchScriptAccessError";
    this.code = code;
  }
}

/** Options accepted by `scripts.save`. */
export interface ScriptsApiSaveOptions {
  /** Override code-execution consent check (used by tests). */
  readonly codeEnabled?: () => boolean;
  /** Override AI access mode check (`off` | `read` | `write`, used by tests). */
  readonly accessMode?: () => CodeCellAccessMode;
  /** Override `allowScriptWrite` check (used by tests). */
  readonly allowScriptWrite?: () => boolean;
}

/** Public contract of the `redux.scripts` handle. */
export interface ScriptsHandle {
  storageStatus(): WorkbenchStorageStatus;
  allowWrite(): boolean;
  list(filter?: WorkbenchScriptFilter): Promise<readonly WorkbenchScriptRecord[]>;
  get(id: string): Promise<WorkbenchScriptRecord | null>;
  compile(input: WorkbenchScriptInteropInput): WorkbenchCompileResult;
  preview(
    input: WorkbenchScriptInteropInput,
    options?: WorkbenchPreviewOptions,
  ): Promise<WorkbenchPreviewResult>;
  /** List enabled Extension scripts that can be used as reusable operations. */
  listExtensions(): readonly ExtensionScriptSummary[];
  /** Preview one enabled Extension script without writing the chart. */
  previewExtension(
    key: string,
    values?: Readonly<Record<string, unknown>>,
  ): Promise<WorkbenchPreviewResult>;
  save(
    input: Omit<WorkbenchScriptUpsertInput, "id"> & { readonly id?: string },
    options?: ScriptsApiSaveOptions,
  ): Promise<
    WorkbenchScriptSaveResult & {
      readonly canExecute: boolean;
      readonly diagnostics: WorkbenchCompileResult["diagnostics"];
    }
  >;
}

/** Public summary of one enabled Extension script. */
export interface ExtensionScriptSummary {
  readonly key: string;
  readonly owner: string;
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly parameters?: ExtensionScriptSnapshot["parameters"];
  readonly steps?: ExtensionScriptSnapshot["steps"];
  readonly program?: ExtensionScriptSnapshot["program"];
  readonly origin?: ExtensionScriptSnapshot["origin"];
}

/** Build one unavailable preview envelope for an unknown Extension script. */
function unavailableExtensionPreview(message: string): WorkbenchPreviewResult {
  return {
    ok: false,
    status: "unavailable",
    summary: message,
    affectedCount: 0,
    affectedObjectIds: [],
    changedObjectIds: [],
    notices: [],
    diagnostics: [],
    reason: message,
  };
}

/** Generate a stable script id when a caller omits one during creation. */
function nextScriptId(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }
  return `script-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Controlled host facade for workbench script library interoperability. */
export const scripts: ScriptsHandle = Object.freeze({
  storageStatus(): WorkbenchStorageStatus {
    return activeStorage().status();
  },
  allowWrite(): boolean {
    return codeCellAccessMode() === "write" && isWorkbenchScriptWriteAllowed();
  },
  list(filter?: WorkbenchScriptFilter): Promise<readonly WorkbenchScriptRecord[]> {
    return activeStorage().list(filter);
  },
  get(id: string): Promise<WorkbenchScriptRecord | null> {
    return activeStorage().get(id);
  },
  compile(input: WorkbenchScriptInteropInput): WorkbenchCompileResult {
    return compileWorkbenchScript(input);
  },
  preview(
    input: WorkbenchScriptInteropInput,
    options?: WorkbenchPreviewOptions,
  ): Promise<WorkbenchPreviewResult> {
    return previewWorkbenchScript(input, options);
  },
  listExtensions(): readonly ExtensionScriptSummary[] {
    return scriptRegistry.list().map((script) =>
      Object.freeze({
        key: `${script.owner}:${script.scriptId}`,
        owner: script.owner,
        id: script.scriptId,
        label: script.label,
        ...(script.description ? { description: script.description } : {}),
        ...(script.parameters ? { parameters: script.parameters } : {}),
        ...(script.steps ? { steps: script.steps } : {}),
        ...(script.program ? { program: script.program } : {}),
        ...(script.origin ? { origin: script.origin } : {}),
      }),
    );
  },
  async previewExtension(
    key: string,
    values?: Readonly<Record<string, unknown>>,
  ): Promise<WorkbenchPreviewResult> {
    const snapshot = scriptRegistry
      .list()
      .find((script) => `${script.owner}:${script.scriptId}` === key);
    if (!snapshot) {
      return unavailableExtensionPreview("Extension script is not registered");
    }
    if (snapshot.program === undefined && snapshot.steps === undefined) {
      return unavailableExtensionPreview("Extension script has no declarative source");
    }
    return previewWorkbenchScript(
      {
        name: snapshot.label,
        ...(snapshot.program ? { program: snapshot.program } : {}),
        ...(snapshot.steps ? { steps: snapshot.steps } : {}),
        ...(snapshot.parameters ? { parameters: snapshot.parameters } : {}),
        ...(values ? { values } : {}),
      },
      {},
    );
  },
  async save(
    input: Omit<WorkbenchScriptUpsertInput, "id"> & { readonly id?: string },
    options: ScriptsApiSaveOptions = {},
  ) {
    const auth = authorizeWorkbenchScriptSave(input, {
      codeEnabled: options.codeEnabled,
      accessMode: options.accessMode,
      allowScriptWrite: options.allowScriptWrite,
    });
    if (!auth.ok) {
      throw new WorkbenchScriptAccessError(auth.error.code, auth.error.message);
    }
    const id = input.id?.trim() || nextScriptId();
    const saved = await activeStorage().save({ ...input, id, origin: "ai" });
    notifyWorkbenchScriptsChanged({
      action: "saved",
      id: saved.script.id,
      script: saved.script,
    });
    return {
      ...saved,
      canExecute: auth.canExecute,
      diagnostics: auth.diagnostics,
    };
  },
});
