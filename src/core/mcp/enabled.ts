/**
 * MCP consent, access-mode, and high-risk policy reads.
 *
 * The Settings switches form the consent boundary for MCP-originated edits.
 * The MCP adapter, Settings UI, and guide filtering
 * all read these shared keys and helpers.
 */
import { PREFERENCE_SECTIONS, preferences } from "../state/preferences.ts";
import { values } from "../state/values.ts";

/** Master boolean consent switch (kept boolean for backend preference validation). */
export const MCP_ENABLED_KEY = "code-execution-enabled";
/** Effective AI access tier: disabled, read-only, or read-and-write. */
export const MCP_ACCESS_MODE_KEY = "code-cell-access-mode";
/** Independent switch permitting deletion of existing chart content in AI transactions. */
export const MCP_ALLOW_CHART_DELETION_KEY = "code-cell-allow-line-deletion";
/** Backwards-compatible name for the persisted chart-deletion setting. */
export const MCP_ALLOW_LINE_DELETION_KEY = MCP_ALLOW_CHART_DELETION_KEY;
/** Independent high-risk switch permitting document store asset add/remove mutations. */
export const MCP_ALLOW_ASSET_MUTATION_KEY = "code-cell-allow-asset-mutation";
/** Persisted user-edited AI prompt draft. */
export const MCP_CUSTOM_PROMPT_KEY = "code-cell-custom-prompt";
/** Persisted default scope used when the reviewer accepts a proposal. */
export const MCP_ACCEPT_SCOPE_KEY = "mcp-proposal-accept-scope";
/** Persisted AI-session id trusted for automatic proposal acceptance. */
export const MCP_TRUSTED_SESSION_KEY = "mcp-proposal-trusted-session";
/** Persisted chart key trusted for automatic proposal acceptance. */
export const MCP_TRUSTED_CHART_KEY = "mcp-proposal-trusted-chart";

/** Acceptance scope for MCP proposals, from one-off to global trust. */
export type McpProposalAcceptScope = "once" | "session" | "chart" | "global";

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

/** True when AI transactions are allowed to delete existing chart content. */
export function mcpAllowChartDeletion(): boolean {
  return readSettings()[MCP_ALLOW_CHART_DELETION_KEY] === true;
}

/** Backwards-compatible alias for callers that still use the old line name. */
export function mcpAllowLineDeletion(): boolean {
  return mcpAllowChartDeletion();
}

/** True when AI tools are allowed to add or remove current-project document store assets. */
export function mcpAllowAssetMutation(): boolean {
  return readSettings()[MCP_ALLOW_ASSET_MUTATION_KEY] === true;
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

/** Read the saved acceptance scope; malformed values fall back to one-off review. */
export function mcpAcceptScope(): McpProposalAcceptScope {
  const value = readSettings()[MCP_ACCEPT_SCOPE_KEY];
  return value === "session" || value === "chart" || value === "global" ? value : "once";
}

/** Snapshot of the acceptance policy for MCP document-state and proposal replies. */
export interface McpAcceptanceState {
  readonly scope: McpProposalAcceptScope;
  readonly trustedSession: string;
  readonly trustedChart: string;
}

/** Read the saved scope and the grants effective under that scope. */
export function mcpAcceptanceState(): McpAcceptanceState {
  const settings = readSettings();
  const scope = mcpAcceptScope();
  return Object.freeze({
    scope,
    trustedSession:
      scope === "session" && typeof settings[MCP_TRUSTED_SESSION_KEY] === "string"
        ? settings[MCP_TRUSTED_SESSION_KEY]
        : "",
    trustedChart:
      scope === "chart" && typeof settings[MCP_TRUSTED_CHART_KEY] === "string"
        ? settings[MCP_TRUSTED_CHART_KEY]
        : "",
  });
}

/** Update the persisted acceptance scope shown in Settings and proposal rows. */
export function setMcpAcceptScope(scope: McpProposalAcceptScope): void {
  values.byId.set(MCP_ACCEPT_SCOPE_KEY, scope);
}

/**
 * Whether one incoming proposal may bypass manual review under the saved scope.
 * Session and chart grants only cover the identity recorded by an earlier
 * acceptance; changing the scope away from them clears those grants.
 */
export function mcpShouldAutoAcceptProposal(input: {
  readonly sessionId: string;
  readonly chartKey: string;
}): boolean {
  const scope = mcpAcceptScope();
  if (scope === "global") {
    return true;
  }
  const settings = readSettings();
  if (scope === "session") {
    return (
      input.sessionId !== "unassigned" &&
      typeof settings[MCP_TRUSTED_SESSION_KEY] === "string" &&
      settings[MCP_TRUSTED_SESSION_KEY] === input.sessionId
    );
  }
  if (scope === "chart") {
    return (
      input.chartKey.length > 0 &&
      typeof settings[MCP_TRUSTED_CHART_KEY] === "string" &&
      settings[MCP_TRUSTED_CHART_KEY] === input.chartKey
    );
  }
  return false;
}

/** Record the session or chart grant selected with an accepted proposal. */
export function grantMcpProposalAcceptance(
  scope: McpProposalAcceptScope,
  input: { readonly sessionId: string; readonly chartKey: string },
): void {
  if (scope === "session" && input.sessionId !== "unassigned") {
    values.byId.set(MCP_TRUSTED_SESSION_KEY, input.sessionId);
  } else if (scope === "chart" && input.chartKey.length > 0) {
    values.byId.set(MCP_TRUSTED_CHART_KEY, input.chartKey);
  }
}
