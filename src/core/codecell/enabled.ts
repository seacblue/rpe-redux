/**
 * Code-cell consent, access-mode, and high-risk policy reads.
 *
 * The Settings switches form the consent boundary for AI-authored JavaScript.
 * The runtime, the restricted facade, the Settings UI, and the activity pane
 * all read these shared keys and helpers.
 */
import { PREFERENCE_SECTIONS, preferences } from "../state/preferences.ts";

/** Master boolean consent switch (kept boolean for backend preference validation). */
export const CODE_EXECUTION_KEY = "code-execution-enabled";
/** Effective AI access tier: disabled, read-only, or read-and-write. */
export const CODE_CELL_ACCESS_MODE_KEY = "code-cell-access-mode";
/** Independent high-risk switch permitting `lines.delete` in AI transactions. */
export const CODE_CELL_ALLOW_LINE_DELETION_KEY = "code-cell-allow-line-deletion";
/** Independent high-risk switch permitting library asset add/remove mutations. */
export const CODE_CELL_ALLOW_ASSET_MUTATION_KEY = "code-cell-allow-asset-mutation";
/** Independent switch permitting Agent / MCP writes to the workbench script library. */
export const CODE_CELL_ALLOW_SCRIPT_WRITE_KEY = "code-cell-allow-script-write";
/** Persisted user-edited AI prompt draft. */
export const CODE_CELL_CUSTOM_PROMPT_KEY = "code-cell-custom-prompt";

/** User-controlled AI access mode ceiling. */
export type CodeCellAccessMode = "off" | "read" | "write";

/** Snapshot of all user-configured AI access policy switches. */
export interface CodeCellPolicyFlags {
  readonly mode: CodeCellAccessMode;
  readonly allowLineDeletion: boolean;
  readonly allowAssetMutation: boolean;
}

/** Read the persisted settings section safely. */
function readSettings(): Record<string, unknown> {
  return preferences.read<Record<string, unknown>>(PREFERENCE_SECTIONS.settings, {});
}

/** Resolve the user's effective AI access mode ceiling (`off | read | write`). */
export function codeCellAccessMode(): CodeCellAccessMode {
  const settings = readSettings();
  if (settings[CODE_EXECUTION_KEY] !== true) {
    return "off";
  }
  const rawMode = settings[CODE_CELL_ACCESS_MODE_KEY];
  if (rawMode === "off" || rawMode === "read" || rawMode === "write") {
    return rawMode;
  }
  // Existing installs with only `code-execution-enabled: true` stay compatible.
  return "write";
}

/** True while the user has allowed one-shot code cells in Settings (`read` or `write`). */
export function codeExecutionEnabled(): boolean {
  return codeCellAccessMode() !== "off";
}

/** True when AI transactions are allowed to delete judge lines (`lines.delete`). */
export function codeCellAllowLineDeletion(): boolean {
  return readSettings()[CODE_CELL_ALLOW_LINE_DELETION_KEY] === true;
}

/** True when AI cells are allowed to add or remove current-project library assets. */
export function codeCellAllowAssetMutation(): boolean {
  return readSettings()[CODE_CELL_ALLOW_ASSET_MUTATION_KEY] === true;
}

/** True when Agent / MCP tools are allowed to save workbench scripts (requires write mode). */
export function codeCellAllowScriptWrite(): boolean {
  return (
    codeCellAccessMode() === "write" && readSettings()[CODE_CELL_ALLOW_SCRIPT_WRITE_KEY] === true
  );
}

/** Return the user's saved custom AI prompt draft, or an empty string when unset. */
export function codeCellCustomPrompt(): string {
  const value = readSettings()[CODE_CELL_CUSTOM_PROMPT_KEY];
  return typeof value === "string" ? value : "";
}

/** Read all Code Cell access policy flags in one consistent snapshot. */
export function codeCellPolicyFlags(): CodeCellPolicyFlags {
  const settings = readSettings();
  const mode: CodeCellAccessMode =
    settings[CODE_EXECUTION_KEY] !== true
      ? "off"
      : settings[CODE_CELL_ACCESS_MODE_KEY] === "off" ||
          settings[CODE_CELL_ACCESS_MODE_KEY] === "read" ||
          settings[CODE_CELL_ACCESS_MODE_KEY] === "write"
        ? settings[CODE_CELL_ACCESS_MODE_KEY]
        : "write";
  return Object.freeze({
    mode,
    allowLineDeletion: settings[CODE_CELL_ALLOW_LINE_DELETION_KEY] === true,
    allowAssetMutation: settings[CODE_CELL_ALLOW_ASSET_MUTATION_KEY] === true,
  });
}
