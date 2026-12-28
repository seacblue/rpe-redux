/**
 * Extension emergency recovery chord.
 *
 * The stop chord (`Ctrl+Alt+Shift+F11`) stays outside the shortcut registry so
 * it still works when a third-party package breaks ordinary input.
 */
import { matches } from "../../core/shortcuts/keyMatching.ts";
import type { Shortcut } from "../../core/shortcuts/types.ts";
import { extensionRuntime } from "../../core/extensions/extensionRuntime.ts";
import { showToast } from "../../design/patterns/ToastHost.tsx";
import { tRaw } from "../../i18n/index.ts";

/** Hidden chord that disables every third-party extension when ordinary input is broken. */
const EXTENSION_EMERGENCY_BINDING: Shortcut = {
  key: "F11",
  modifiers: ["CTRL", "ALT", "SHIFT"],
};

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
