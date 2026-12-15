/**
 * MCP consent, access-mode, and high-risk policy reads.
 *
 * The Settings switches form the consent boundary for MCP-originated edits.
 * The MCP adapter, Settings UI, and guide filtering
 * all read these shared keys and helpers.
 */
import { PREFERENCE_SECTIONS, preferences } from "../state/preferences.ts";

/** Master boolean consent switch (kept boolean for backend preference validation). */
export const MCP_ENABLED_KEY = "code-execution-enabled";
/** Effective AI access tier: disabled, read-only, or read-and-write. */
export const MCP_ACCESS_MODE_KEY = "code-cell-access-mode";
/** Independent high-risk switch permitting `lines.delete` in AI transactions. */
export const MCP_ALLOW_LINE_DELETION_KEY = "code-cell-allow-line-deletion";
/** Independent high-risk switch permitting library asset add/remove mutations. */
export const MCP_ALLOW_ASSET_MUTATION_KEY = "code-cell-allow-asset-mutation";
/** Independent switch permitting Agent / MCP writes to the workbench script library. */
export const MCP_ALLOW_SCRIPT_WRITE_KEY = "code-cell-allow-script-write";
/** Persisted user-edited AI prompt draft. */
export const MCP_CUSTOM_PROMPT_KEY = "code-cell-custom-prompt";

/** User-controlled AI access mode ceiling. */
export type McpAccessMode = "off" | "read" | "write";

/** Snapshot of all user-configured AI access policy switches. */
export interface McpPolicyFlags {
  readonly mode: McpAccessMode;
  readonly allowLineDeletion: boolean;
  readonly allowAssetMutation: boolean;
}

/** Read the persisted settings section safely. */
function readSettings(): Record<string, unknown> {
  return preferences.read<Record<string, unknown>>(PREFERENCE_SECTIONS.settings, {});
}

/** Resolve the user's effective AI access mode ceiling (`off | read | write`). */
export function mcpAccessMode(): McpAccessMode {
  const settings = readSettings();
  if (settings[MCP_ENABLED_KEY] !== true) {
    return "off";
  }
  const rawMode = settings[MCP_ACCESS_MODE_KEY];
  if (rawMode === "off" || rawMode === "read" || rawMode === "write") {
    return rawMode;
  }
  // Existing installs with only `code-execution-enabled: true` stay compatible.
  return "write";
}

/** True while the user has allowed MCP access in Settings (`read` or `write`). */
export function mcpEnabled(): boolean {
  return mcpAccessMode() !== "off";
}

/** True when AI transactions are allowed to delete judge lines (`lines.delete`). */
export function mcpAllowLineDeletion(): boolean {
  return readSettings()[MCP_ALLOW_LINE_DELETION_KEY] === true;
}

/** True when AI tools are allowed to add or remove current-project library assets. */
export function mcpAllowAssetMutation(): boolean {
  return readSettings()[MCP_ALLOW_ASSET_MUTATION_KEY] === true;
}

/** True when Agent / MCP tools are allowed to save workbench scripts (requires write mode). */
export function mcpAllowScriptWrite(): boolean {
  return mcpAccessMode() === "write" && readSettings()[MCP_ALLOW_SCRIPT_WRITE_KEY] === true;
}

/** Return the user's saved custom AI prompt draft, or an empty string when unset. */
export function mcpCustomPrompt(): string {
  const value = readSettings()[MCP_CUSTOM_PROMPT_KEY];
  return typeof value === "string" ? value : "";
}

/** Read all MCP access policy flags in one consistent snapshot. */
export function mcpPolicyFlags(): McpPolicyFlags {
  const settings = readSettings();
  const mode: McpAccessMode =
    settings[MCP_ENABLED_KEY] !== true
      ? "off"
      : settings[MCP_ACCESS_MODE_KEY] === "off" ||
          settings[MCP_ACCESS_MODE_KEY] === "read" ||
          settings[MCP_ACCESS_MODE_KEY] === "write"
        ? settings[MCP_ACCESS_MODE_KEY]
        : "write";
  return Object.freeze({
    mode,
    allowLineDeletion: settings[MCP_ALLOW_LINE_DELETION_KEY] === true,
    allowAssetMutation: settings[MCP_ALLOW_ASSET_MUTATION_KEY] === true,
  });
}
