/**
 * Host facade for listing and detach-previewing registered Extension scripts.
 *
 * Extension packages own script registration and execution; this handle exposes
 * only the read-only inventory and side-effect-free preview used by Agent / MCP
 * callers and host tooling. It never writes to chart or script storage.
 */
import {
  previewExtensionScript,
  type ExtensionScriptPreviewResult,
} from "../extensions/extensionScriptPreview.ts";
import { scriptRegistry, type ExtensionScriptSnapshot } from "../extensions/scripts.ts";

/** Public contract of the `redux.scripts` handle. */
export interface ScriptsHandle {
  /** List enabled Extension scripts that can be used as reusable operations. */
  listExtensions(): readonly ExtensionScriptSummary[];
  /** Preview one enabled Extension script without writing the chart. */
  previewExtension(
    key: string,
    values?: Readonly<Record<string, unknown>>,
  ): Promise<ExtensionScriptPreviewResult>;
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

/** Host facade for the registered Extension script inventory and detached preview. */
export const scripts: ScriptsHandle = Object.freeze({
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
      }),
    );
  },
  async previewExtension(
    key: string,
    values?: Readonly<Record<string, unknown>>,
  ): Promise<ExtensionScriptPreviewResult> {
    const snapshot = scriptRegistry
      .list()
      .find((script) => `${script.owner}:${script.scriptId}` === key);
    if (!snapshot) {
      return unavailableExtensionPreview("Extension script is not registered");
    }
    return previewExtensionScript(snapshot, values);
  },
});
