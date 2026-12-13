/**
 * Title-bar AI session indicator and global emergency stop control.
 *
 * Stays hidden while AI code execution is off and idle. While a code cell is
 * running, it surfaces a prominent running indicator and one-click emergency
 * stop backed by `codeCellRuntime.cancel()`. While enabled and idle, it shows
 * the active access tier (`read` / `write`) with quick navigation to settings
 * and a one-click off switch that also aborts any in-flight cell.
 */
import { useSyncExternalStore } from "react";
import {
  CODE_CELL_ACCESS_MODE_KEY,
  CODE_EXECUTION_KEY,
  type CodeCellAccessMode,
} from "../../../core/codecell/enabled.ts";
import { codeCellRuntime } from "../../../core/codecell/runtime.ts";
import type { CodeCellActiveRun } from "../../../core/codecell/runtimeEvents.ts";
import { isDesktop } from "../../../core/platform/environment.ts";
import { values } from "../../../core/state/values.ts";
import { Button } from "../../../design/components/button/Button.tsx";
import { ChipButton } from "../../../design/components/chip/ChipButton.tsx";
import { IconButton } from "../../../design/components/button/IconButton.tsx";
import { Icon } from "../../../design/components/icon/Icon.tsx";
import { useTranslation } from "../../../i18n/react.ts";
import { useSetting } from "../../screens/settings/useSetting.ts";
import { openSettings } from "../../screens/settings/settingsWindowController.ts";

const subscribeRuntime = (listener: () => void): (() => void) =>
  codeCellRuntime.subscribe(listener);
const readRunning = (): boolean => codeCellRuntime.isRunning();
const readActiveRun = (): CodeCellActiveRun | null => codeCellRuntime.activeRunInfo();

/** Resolve the effective user-configured AI access mode from settings values. */
function resolveAccessMode(enabled: boolean, rawMode: string): CodeCellAccessMode {
  if (!enabled || rawMode === "off") {
    return "off";
  }
  return rawMode === "read" ? "read" : "write";
}

/** Disable AI execution immediately and cancel any active sandbox run. */
export function disableAiCodeExecution(): void {
  codeCellRuntime.cancel();
  if (values.byId.has(CODE_EXECUTION_KEY)) {
    values.byId.setUser(CODE_EXECUTION_KEY, false);
  }
  if (values.byId.has(CODE_CELL_ACCESS_MODE_KEY)) {
    values.byId.set(CODE_CELL_ACCESS_MODE_KEY, "off");
  }
}

/** Shows the live AI code-cell state and emergency stop in the title bar. */
export function AiRunningControl() {
  const { t } = useTranslation();
  const running = useSyncExternalStore(subscribeRuntime, readRunning, readRunning);
  const activeRun = useSyncExternalStore(subscribeRuntime, readActiveRun, readActiveRun);
  const enabled = useSetting<boolean>(CODE_EXECUTION_KEY, false);
  const rawMode = useSetting<string>(CODE_CELL_ACCESS_MODE_KEY, "write");
  const mode = resolveAccessMode(enabled, rawMode);

  if (!isDesktop() || (!running && mode === "off")) {
    return null;
  }

  if (running) {
    const profile = activeRun?.profile ?? (mode === "read" ? "read" : "write");
    const profileText = t(
      profile === "read" ? "chrome.ai.profile.read" : "chrome.ai.profile.write",
    );
    return (
      <div
        className="redux-ai-running is-running"
        role="status"
        aria-live="polite"
        data-ai-running="true"
        data-profile={profile}
      >
        <span className="redux-ai-running-indicator">
          <span className="redux-ai-running-dot" aria-hidden="true" />
          <span className="redux-ai-running-text">
            {t("chrome.ai.running", { profile: profileText })}
          </span>
        </span>
        <Button
          variant="danger"
          size="sm"
          density="compact"
          className="redux-ai-stop-button"
          data-action="ai-stop"
          data-tip-title={t("chrome.ai.stopHint")}
          onClick={() => codeCellRuntime.cancel()}
        >
          <Icon name="close" size={14} />
          {t("chrome.ai.stop")}
        </Button>
      </div>
    );
  }

  return (
    <div className="redux-ai-running is-idle" data-ai-running="false" data-mode={mode}>
      <ChipButton
        className="redux-ai-mode-badge"
        icon="bot"
        data-action="ai-settings"
        data-tip-title={t("chrome.ai.openSettingsHint")}
        onClick={() => openSettings("general.codeCell")}
      >
        {t(mode === "read" ? "chrome.ai.modeRead" : "chrome.ai.modeWrite")}
      </ChipButton>
      <IconButton
        icon="close"
        size="small"
        variant="plain"
        className="redux-ai-disable-button"
        data-action="ai-disable"
        label={t("chrome.ai.quickDisable")}
        onClick={disableAiCodeExecution}
      />
    </div>
  );
}
