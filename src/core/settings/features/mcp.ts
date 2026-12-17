/**
 * Registers the local MCP page under General: the master toggle, access
 * tier, independent high-risk write toggles, custom prompt persistence, and
 * the MCP connection details control.
 *
 * The legacy boolean consent key stays in place so the local backend and
 * runtime-port guards keep their existing contract. The stored access-mode
 * value stays synchronized with the master toggle.
 */
import {
  MCP_ACCEPT_SCOPE_KEY,
  MCP_ACCESS_MODE_KEY,
  MCP_ALLOW_ASSET_MUTATION_KEY,
  MCP_ALLOW_LINE_DELETION_KEY,
  MCP_CUSTOM_PROMPT_KEY,
  MCP_ENABLED_KEY,
  MCP_TRUSTED_CHART_KEY,
  MCP_TRUSTED_SESSION_KEY,
} from "../../mcp/enabled.ts";
import { values } from "../../state/values.ts";
import { declarePersistedValue, settingsRegistry } from "../settings.ts";
import type { SettingDefinition, SettingsNavigation } from "../types.ts";

const navigation: SettingsNavigation = {
  key: "general.mcp",
  parent: "general",
  label: "settings.group.localAi",
  icon: "external",
  order: 30,
  hosts: ["desktop"],
};

const fields: SettingDefinition[] = [
  {
    key: MCP_ENABLED_KEY,
    navigation: "general.mcp",
    group: "",
    label: "settings.field.mcp-enabled.label",
    description: "settings.field.mcp-enabled.description",
    keywords: "settings.keywords.mcp-enabled",
    control: "toggle",
    default: false,
    hosts: ["desktop"],
    // The source changes every run, so consent is bound to this profile and the
    // sandbox rather than to a package fingerprint.
    confirm: {
      title: "settings.mcp.enableWarning.title",
      description: "settings.mcp.enableWarning.description",
      label: "settings.mcp.enableWarning.confirm",
      cancelLabel: "common.action.cancel",
    },
  },
  {
    key: MCP_ACCESS_MODE_KEY,
    navigation: "general.mcp",
    group: "",
    label: "settings.field.mcp-access-mode.label",
    description: "settings.field.mcp-access-mode.description",
    keywords: "settings.keywords.mcp-access-mode",
    control: "select",
    default: "write",
    options: [
      { value: "off", label: "settings.option.mcp-access-mode.off" },
      { value: "read", label: "settings.option.mcp-access-mode.read" },
      { value: "write", label: "settings.option.mcp-access-mode.write" },
    ],
    hosts: ["desktop"],
    enabledWhen: { key: MCP_ENABLED_KEY, equals: true },
    hideResetWhenDisabled: true,
  },
  {
    key: MCP_ACCEPT_SCOPE_KEY,
    navigation: "general.mcp",
    group: "",
    label: "settings.field.mcp-proposal-accept-scope.label",
    description: "settings.field.mcp-proposal-accept-scope.description",
    control: "select",
    default: "once",
    options: [
      { value: "once", label: "settings.option.mcp-proposal-accept-scope.once" },
      { value: "session", label: "settings.option.mcp-proposal-accept-scope.session" },
      { value: "chart", label: "settings.option.mcp-proposal-accept-scope.chart" },
      { value: "global", label: "settings.option.mcp-proposal-accept-scope.global" },
    ],
    hosts: ["desktop"],
    enabledWhen: { key: MCP_ENABLED_KEY, equals: true },
  },
  {
    key: MCP_ALLOW_LINE_DELETION_KEY,
    navigation: "general.mcp",
    group: "",
    label: "settings.field.mcp-allow-line-deletion.label",
    description: "settings.field.mcp-allow-line-deletion.description",
    control: "toggle",
    default: false,
    hosts: ["desktop"],
    enabledWhen: { key: MCP_ENABLED_KEY, equals: true },
  },
  {
    key: MCP_ALLOW_ASSET_MUTATION_KEY,
    navigation: "general.mcp",
    group: "",
    label: "settings.field.mcp-allow-asset-mutation.label",
    description: "settings.field.mcp-allow-asset-mutation.description",
    control: "toggle",
    default: false,
    hosts: ["desktop"],
    enabledWhen: { key: MCP_ENABLED_KEY, equals: true },
  },
  {
    key: "mcp-access",
    navigation: "general.mcp",
    group: "",
    label: "settings.field.mcp-access.label",
    control: "custom",
    fullWidth: true,
    interactiveWhenDisabled: true,
    hosts: ["desktop"],
    enabledWhen: { key: MCP_ENABLED_KEY, equals: true },
  },
];

settingsRegistry.registerNavigation(navigation);
settingsRegistry.registerSettings(fields);

declarePersistedValue(MCP_CUSTOM_PROMPT_KEY, "", (value) => {
  if (value !== undefined && typeof value !== "string") {
    throw new TypeError("Custom AI prompt must be a string");
  }
});

declarePersistedValue(MCP_TRUSTED_SESSION_KEY, "", (value) => {
  if (value !== undefined && typeof value !== "string") {
    throw new TypeError("Trusted MCP session id must be a string");
  }
});

declarePersistedValue(MCP_TRUSTED_CHART_KEY, "", (value) => {
  if (value !== undefined && typeof value !== "string") {
    throw new TypeError("Trusted MCP chart key must be a string");
  }
});

let syncInstalled = false;

/**
 * Keep the legacy consent switch and access-mode preference aligned and cancel
 * any running cell immediately whenever execution is disabled.
 */
export function installMcpAccessSync(): () => void {
  if (syncInstalled) {
    return () => {};
  }
  syncInstalled = true;
  let syncing = false;

  const stopEnabled = values.byId.subscribe(MCP_ENABLED_KEY, () => {
    if (syncing) {
      return;
    }
    syncing = true;
    try {
      const enabled = values.byId.get<boolean>(MCP_ENABLED_KEY) === true;
      const mode = values.byId.get<string>(MCP_ACCESS_MODE_KEY);
      if (!enabled) {
        if (mode !== "off") {
          values.byId.set(MCP_ACCESS_MODE_KEY, "off");
        }
      } else if (mode === "off") {
        values.byId.set(MCP_ACCESS_MODE_KEY, "write");
      }
    } finally {
      syncing = false;
    }
  });

  const stopMode = values.byId.subscribe(MCP_ACCESS_MODE_KEY, () => {
    if (syncing) {
      return;
    }
    syncing = true;
    try {
      const mode = values.byId.get<string>(MCP_ACCESS_MODE_KEY);
      const enabled = values.byId.get<boolean>(MCP_ENABLED_KEY) === true;
      if (mode === "off") {
        if (enabled) {
          values.byId.set(MCP_ENABLED_KEY, false);
        }
      } else if ((mode === "read" || mode === "write") && !enabled) {
        // Never enable MCP implicitly from a mode write or default reset:
        // enabling it must go through the explicit master toggle and consent.
        values.byId.set(MCP_ACCESS_MODE_KEY, "off");
      }
    } finally {
      syncing = false;
    }
  });

  const stopAcceptScope = values.byId.subscribe(MCP_ACCEPT_SCOPE_KEY, () => {
    const scope = values.byId.get<string>(MCP_ACCEPT_SCOPE_KEY);
    if (scope !== "session") {
      values.byId.set(MCP_TRUSTED_SESSION_KEY, "");
    }
    if (scope !== "chart") {
      values.byId.set(MCP_TRUSTED_CHART_KEY, "");
    }
  });

  return () => {
    stopEnabled();
    stopMode();
    stopAcceptScope();
    syncInstalled = false;
  };
}

installMcpAccessSync();
