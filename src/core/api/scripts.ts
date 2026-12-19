/**
 * Host facade for registering, running, listing, and previewing reusable scripts.
 *
 * Extension packages may still contribute through their package context; this
 * handle is the application-wide script catalog used by host automation and users.
 */
import {
  previewExtensionScript,
  type ExtensionScriptPreviewResult,
} from "../extensions/extensionScriptPreview.ts";
import { EXTENSION_CAPABILITIES } from "../extensions/capabilities.ts";
import {
  scriptRegistry,
  type ExtensionScriptDefinition,
  type ExtensionScriptResult,
  type ExtensionScriptSnapshot,
  type ScriptRunOptions,
} from "../extensions/scripts.ts";
import type { ExtensionDisposer } from "../extensions/registry.ts";
import type { ReduxApi } from "./index.ts";
import { ApiProtocolError } from "../contracts/result.ts";

const HOST_SCRIPT_OWNER = "host.scripts";
const HOST_SCRIPT_MANIFEST = Object.freeze({
  id: HOST_SCRIPT_OWNER,
  name: "Redux Scripts",
  version: "1.0.0",
  kind: "script" as const,
  engines: { "rpe-redux": 1 },
  capabilities: EXTENSION_CAPABILITIES,
});
let reduxApiProvider: (() => ReduxApi) | null = null;
const hostDisposers = new Map<string, ExtensionDisposer>();

/** Connect the complete host facade used by registered application scripts. */
export function connectScriptsApi(provider: () => ReduxApi): () => void {
  reduxApiProvider = provider;
  return () => {
    if (reduxApiProvider === provider) {
      reduxApiProvider = null;
    }
  };
}

/** Resolve a public script key to the registry's immutable snapshot id. */
function findScript(key: string): ExtensionScriptSnapshot | undefined {
  return scriptRegistry
    .list()
    .find(
      (script) =>
        script.id === key ||
        script.scriptId === key ||
        `${script.owner}:${script.scriptId}` === key,
    );
}

/** Return a stable failed result when a script key is not registered. */
function unavailableScript(message: string): ExtensionScriptResult {
  return { ok: false, reason: message };
}
/** Public contract of the `redux.scripts` handle. */
export interface ScriptsHandle {
  /** Register one application-owned script and receive its disposer. */
  register(definition: ExtensionScriptDefinition): ExtensionDisposer;
  /** Remove one application-owned script; returns false when it was not owned here. */
  unregister(id: string): boolean;
  /** List every registered script that can be used as a reusable operation. */
  list(): readonly ScriptSummary[];
  /** Execute one registered script through the shared script runtime. */
  run(
    key: string,
    values?: Readonly<Record<string, unknown>>,
    options?: ScriptRunOptions,
  ): Promise<ExtensionScriptResult>;
  /** Preview one registered script without writing the chart. */
  preview(
    key: string,
    values?: Readonly<Record<string, unknown>>,
  ): Promise<ExtensionScriptPreviewResult>;
  /** Observe registration and run-history changes; returns a disposer. */
  subscribe(listener: () => void): ExtensionDisposer;
}

/** Public summary of one enabled script. */
export interface ScriptSummary {
  readonly key: string;
  readonly owner: string;
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly parameters?: ExtensionScriptSnapshot["parameters"];
  readonly steps?: ExtensionScriptSnapshot["steps"];
}

/** Build one unavailable preview envelope for an unknown Extension script. */
function unavailableExtensionPreview(message: string): ExtensionScriptPreviewResult {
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

/** Host facade for the application-wide script catalog and runtime. */
export const scripts: ScriptsHandle = Object.freeze({
  register(definition: ExtensionScriptDefinition): ExtensionDisposer {
    if (!reduxApiProvider) {
      throw new ApiProtocolError("unavailable", "Redux scripts host is unavailable", {
        retryable: true,
      });
    }
    const id = definition.id.trim();
    if (!id) {
      throw new ApiProtocolError("invalid_request", "Script id must be nonempty");
    }
    const controller = new AbortController();
    const disposeRegistry = scriptRegistry.register(
      HOST_SCRIPT_OWNER,
      HOST_SCRIPT_MANIFEST,
      definition,
      controller.signal,
      undefined,
      reduxApiProvider,
    );
    let active = true;
    const dispose = () => {
      if (!active) {
        return;
      }
      active = false;
      if (hostDisposers.get(id) === dispose) {
        hostDisposers.delete(id);
      }
      controller.abort();
      disposeRegistry();
    };
    hostDisposers.set(id, dispose);
    return dispose;
  },
  unregister(id: string): boolean {
    const dispose = hostDisposers.get(id);
    if (!dispose) {
      return false;
    }
    dispose();
    return true;
  },
  list(): readonly ScriptSummary[] {
    return scriptRegistry.list().map((script) =>
      Object.freeze({
        key: `${script.owner}:${script.scriptId}`,
        owner: script.owner,
        id: script.scriptId,
        label: script.label,
        ...(script.description ? { description: script.description } : {}),
        ...(script.parameters ? { parameters: script.parameters } : {}),
        ...(script.steps ? { steps: script.steps } : {}),
      }),
    );
  },
  async run(
    key: string,
    values?: Readonly<Record<string, unknown>>,
    options?: ScriptRunOptions,
  ): Promise<ExtensionScriptResult> {
    const snapshot = findScript(key);
    return snapshot
      ? scriptRegistry.run(snapshot.id, values, options)
      : unavailableScript("Script is not registered");
  },
  async preview(
    key: string,
    values?: Readonly<Record<string, unknown>>,
  ): Promise<ExtensionScriptPreviewResult> {
    const snapshot = findScript(key);
    if (!snapshot) {
      return unavailableExtensionPreview("Extension script is not registered");
    }
    return previewExtensionScript(snapshot, values);
  },
  subscribe(listener: () => void): ExtensionDisposer {
    return scriptRegistry.subscribe(listener);
  },
});
