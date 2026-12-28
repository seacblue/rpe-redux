/**
 * Host facade for registering, running, listing, and previewing standalone scripts.
 *
 * Registration is independent of Extensions: every script is one whole
 * declarative program whose shortcut is owned by the standalone script registry.
 */
import { previewScript, type ScriptPreviewResult } from "../scripts/scriptPreview.ts";
import {
  scriptRegistry,
  type ScriptDefinition,
  type ScriptDisposer,
  type ScriptResult,
  type ScriptRunOptions,
  type ScriptSnapshot,
} from "../scripts/scriptRegistry.ts";
import { ApiProtocolError } from "../contracts/result.ts";

let hostConnected = false;
const hostDisposers = new Map<string, ScriptDisposer>();

/** Connect the host facade used by application-owned script registration. */
export function connectScriptsApi(): () => void {
  hostConnected = true;
  return () => {
    hostConnected = false;
  };
}

/** Resolve a public script key to the registry snapshot. */
function findScript(key: string): ScriptSnapshot | undefined {
  return scriptRegistry.list().find((script) => script.id === key);
}

/** Return a stable failed result when a script key is not registered. */
function unavailableScript(message: string): ScriptResult {
  return { ok: false, reason: message };
}

/** Public contract of the `scripts` host handle. */
export interface ScriptsHandle {
  /** Register one application-owned declarative script and receive its disposer. */
  register(definition: ScriptDefinition): ScriptDisposer;
  /** Remove one application-owned script; returns false when it was not owned here. */
  unregister(id: string): boolean;
  /** List every registered script that can be used as a reusable operation. */
  list(): readonly ScriptSummary[];
  /** Execute one registered script through the shared script runtime. */
  run(
    key: string,
    values?: Readonly<Record<string, unknown>>,
    options?: ScriptRunOptions,
  ): Promise<ScriptResult>;
  /** Preview one registered script without writing the chart. */
  preview(key: string, values?: Readonly<Record<string, unknown>>): Promise<ScriptPreviewResult>;
  /** Observe registration and run-history changes; returns a disposer. */
  subscribe(listener: () => void): ScriptDisposer;
}

/** Public summary of one registered script. */
export interface ScriptSummary {
  readonly key: string;
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly parameters?: ScriptSnapshot["parameters"];
  readonly steps?: ScriptSnapshot["steps"];
}

/** Build one unavailable preview envelope for an unknown script. */
function unavailablePreview(message: string): ScriptPreviewResult {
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
  register(definition: ScriptDefinition): ScriptDisposer {
    if (!hostConnected) {
      throw new ApiProtocolError("unavailable", "Redux scripts host is unavailable", {
        retryable: true,
      });
    }
    const id = definition.id.trim();
    if (!id) {
      throw new ApiProtocolError("invalid_request", "Script id must be nonempty");
    }
    const disposeRegistry = scriptRegistry.register({ ...definition, id });
    let active = true;
    const dispose = () => {
      if (!active) {
        return;
      }
      active = false;
      if (hostDisposers.get(id) === dispose) {
        hostDisposers.delete(id);
      }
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
        key: script.id,
        id: script.id,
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
  ): Promise<ScriptResult> {
    const snapshot = findScript(key);
    return snapshot
      ? scriptRegistry.run(snapshot.id, values, options)
      : unavailableScript("Script is not registered");
  },
  async preview(
    key: string,
    values?: Readonly<Record<string, unknown>>,
  ): Promise<ScriptPreviewResult> {
    const snapshot = findScript(key);
    return snapshot
      ? previewScript(snapshot, values)
      : unavailablePreview("Script is not registered");
  },
  subscribe(listener: () => void): ScriptDisposer {
    return scriptRegistry.subscribe(listener);
  },
});
