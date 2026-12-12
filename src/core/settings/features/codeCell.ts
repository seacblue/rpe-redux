/**
 * Registers the local Code Cell page under General: the master toggle, access
 * tier, independent high-risk write toggles, custom prompt persistence, and
 * the loopback/MCP access details control.
 *
 * `code-execution-enabled` stays a boolean preference so the local backend and
 * runtime port guards keep their existing contract; `code-cell-access-mode`
 * stays synchronized with it and immediately aborts any active cell on disable.
 */
import {
  CODE_CELL_ACCESS_MODE_KEY,
  CODE_CELL_ALLOW_ASSET_MUTATION_KEY,
  CODE_CELL_ALLOW_LINE_DELETION_KEY,
  CODE_CELL_ALLOW_SCRIPT_WRITE_KEY,
  CODE_CELL_CUSTOM_PROMPT_KEY,
  CODE_EXECUTION_KEY,
} from "../../codecell/enabled.ts";
import { codeCellRuntime } from "../../codecell/runtime.ts";
import { values } from "../../state/values.ts";
import { declarePersistedValue, settingsRegistry } from "../settings.ts";
import type { SettingDefinition, SettingsNavigation } from "../types.ts";

const navigation: SettingsNavigation = {
  key: "general.codeCell",
  parent: "general",
  label: "settings.group.localAi",
  icon: "external",
  order: 30,
  hosts: ["desktop"],
};

const fields: SettingDefinition[] = [
  {
    key: CODE_EXECUTION_KEY,
    navigation: "general.codeCell",
    group: "",
    label: "settings.field.code-execution-enabled.label",
    description: "settings.field.code-execution-enabled.description",
    control: "toggle",
    default: false,
    hosts: ["desktop"],
    // The source changes every run, so consent is bound to this profile and the
    // sandbox rather than to a package fingerprint.
    confirm: {
      title: "settings.codeCell.enableWarning.title",
      description: "settings.codeCell.enableWarning.description",
      label: "settings.codeCell.enableWarning.confirm",
      cancelLabel: "common.action.cancel",
    },
  },
  {
    key: CODE_CELL_ACCESS_MODE_KEY,
    navigation: "general.codeCell",
    group: "",
    label: "settings.field.code-cell-access-mode.label",
    description: "settings.field.code-cell-access-mode.description",
    control: "select",
    default: "write",
    options: [
      { value: "off", label: "settings.option.code-cell-access-mode.off" },
      { value: "read", label: "settings.option.code-cell-access-mode.read" },
      { value: "write", label: "settings.option.code-cell-access-mode.write" },
    ],
    hosts: ["desktop"],
    enabledWhen: { key: CODE_EXECUTION_KEY, equals: true },
    hideResetWhenDisabled: true,
  },
  {
    key: CODE_CELL_ALLOW_LINE_DELETION_KEY,
    navigation: "general.codeCell",
    group: "",
    label: "settings.field.code-cell-allow-line-deletion.label",
    description: "settings.field.code-cell-allow-line-deletion.description",
    control: "toggle",
    default: false,
    hosts: ["desktop"],
    enabledWhen: { key: CODE_EXECUTION_KEY, equals: true },
  },
  {
    key: CODE_CELL_ALLOW_ASSET_MUTATION_KEY,
    navigation: "general.codeCell",
    group: "",
    label: "settings.field.code-cell-allow-asset-mutation.label",
    description: "settings.field.code-cell-allow-asset-mutation.description",
    control: "toggle",
    default: false,
    hosts: ["desktop"],
    enabledWhen: { key: CODE_EXECUTION_KEY, equals: true },
  },
  {
    key: CODE_CELL_ALLOW_SCRIPT_WRITE_KEY,
    navigation: "general.codeCell",
    group: "",
    label: "settings.field.code-cell-allow-script-write.label",
    description: "settings.field.code-cell-allow-script-write.description",
    control: "toggle",
    default: false,
    hosts: ["desktop"],
    enabledWhen: { key: CODE_CELL_ACCESS_MODE_KEY, equals: "write" },
    disabledWhen: { key: CODE_EXECUTION_KEY, equals: false },
    confirm: {
      title: "settings.codeCell.allowScriptWriteWarning.title",
      description: "settings.codeCell.allowScriptWriteWarning.description",
      label: "settings.codeCell.allowScriptWriteWarning.confirm",
      cancelLabel: "common.action.cancel",
    },
  },
  {
    key: "code-cell-access",
    navigation: "general.codeCell",
    group: "",
    label: "settings.field.code-cell-access.label",
    control: "custom",
    fullWidth: true,
    interactiveWhenDisabled: true,
    hosts: ["desktop"],
    enabledWhen: { key: CODE_EXECUTION_KEY, equals: true },
  },
];

settingsRegistry.registerNavigation(navigation);
settingsRegistry.registerSettings(fields);

declarePersistedValue(CODE_CELL_CUSTOM_PROMPT_KEY, "", (value) => {
  if (value !== undefined && typeof value !== "string") {
    throw new TypeError("Custom AI prompt must be a string");
  }
});

let syncInstalled = false;

/**
 * Keep `code-execution-enabled` and `code-cell-access-mode` aligned and cancel
 * any running cell immediately whenever execution is disabled.
 */
export function installCodeCellAccessSync(): () => void {
  if (syncInstalled) {
    return () => {};
  }
  syncInstalled = true;
  let syncing = false;

  const stopEnabled = values.byId.subscribe(CODE_EXECUTION_KEY, () => {
    if (syncing) {
      return;
    }
    syncing = true;
    try {
      const enabled = values.byId.get<boolean>(CODE_EXECUTION_KEY) === true;
      const mode = values.byId.get<string>(CODE_CELL_ACCESS_MODE_KEY);
      if (!enabled) {
        codeCellRuntime.cancel();
        if (mode !== "off") {
          values.byId.set(CODE_CELL_ACCESS_MODE_KEY, "off");
        }
      } else if (mode === "off") {
        values.byId.set(CODE_CELL_ACCESS_MODE_KEY, "write");
      }
    } finally {
      syncing = false;
    }
  });

  const stopMode = values.byId.subscribe(CODE_CELL_ACCESS_MODE_KEY, () => {
    if (syncing) {
      return;
    }
    syncing = true;
    try {
      const mode = values.byId.get<string>(CODE_CELL_ACCESS_MODE_KEY);
      const enabled = values.byId.get<boolean>(CODE_EXECUTION_KEY) === true;
      if (mode === "off") {
        codeCellRuntime.cancel();
        if (enabled) {
          values.byId.set(CODE_EXECUTION_KEY, false);
        }
      } else if ((mode === "read" || mode === "write") && !enabled) {
        // Never enable code execution implicitly from a mode write or default
        // reset: enabling execution must go through the explicit master toggle
        // and its consent dialog.
        values.byId.set(CODE_CELL_ACCESS_MODE_KEY, "off");
      }
    } finally {
      syncing = false;
    }
  });

  return () => {
    stopEnabled();
    stopMode();
    syncInstalled = false;
  };
}

installCodeCellAccessSync();
