/**
 * Extension emergency recovery and editor script gesture dispatcher bridge.
 *
 * The stop chord (`Ctrl+Alt+Shift+F11`) stays outside the shortcut registry so
 * it still works when a third-party package breaks ordinary input. Script
 * trigger failure reporting reuses the shared `ToastHost` while keeping
 * `core/extensions/` host-independent.
 */
import { matches } from "../../core/shortcuts/keyMatching.ts";
import type { Shortcut } from "../../core/shortcuts/types.ts";
import { extensionRuntime } from "../../core/extensions/extensionRuntime.ts";
import { ScriptGestureDispatcher } from "../../core/extensions/scriptGestureDispatcher.ts";
import {
  scriptTriggerRegistry,
  setActiveSequencePreview,
} from "../../core/extensions/scriptTriggers.ts";
import { showToast } from "../../design/patterns/ToastHost.tsx";
import { tRaw } from "../../i18n/index.ts";

/** Hidden chord that disables every third-party extension when ordinary input is broken. */
const EXTENSION_EMERGENCY_BINDING: Shortcut = {
  key: "F11",
  modifiers: ["CTRL", "ALT", "SHIFT"],
};

/**
 * Create the editor's gesture dispatcher backed by `scriptTriggerRegistry` and
 * the live sequence HUD preview store.
 */
export function createEditorScriptGestureBridge(): ScriptGestureDispatcher {
  return new ScriptGestureDispatcher({
    registry: scriptTriggerRegistry,
    publishPreview: setActiveSequencePreview,
    onError: (error, entry) => {
      const reason = error instanceof Error ? error.message : String(error);
      console.error("[redux.scripts] gesture trigger failed", {
        scriptKey: entry.scriptKey,
        error,
      });
      showToast({
        level: "error",
        key: `script.trigger.${entry.scriptKey}`,
        message: tRaw("workspace.scripts.triggerFailed", {
          name: tRaw(entry.label),
          reason,
        }),
        duration: 6000,
      });
    },
  });
}

/**
 * Install the emergency recovery chord.
 *
 * The recovery chord runs before scopes and modals so a broken third-party
 * package cannot lock the user out of recovery.
 */
export function installExtensionRecovery(): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (!matches(event, EXTENSION_EMERGENCY_BINDING)) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const results = extensionRuntime.disableAll();
    const disabledCount = results.filter((entry) => entry.ok).length;
    document.documentElement.dataset.extensionsDisabled = "emergency";
    window.dispatchEvent(new CustomEvent("redux:extensions-disabled", { detail: "emergency" }));
    showToast({
      level: "warning",
      message: tRaw(
        disabledCount > 0
          ? "settings.extensions.recovery.disabledCount"
          : "settings.extensions.recovery.noneActive",
        disabledCount > 0 ? { count: disabledCount } : undefined,
      ),
      duration: 6000,
    });
  };
  window.addEventListener("keydown", onKeyDown, true);
  return () => {
    window.removeEventListener("keydown", onKeyDown, true);
  };
}
