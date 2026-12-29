/** App-launch prompt that invites a GitHub star after recurring milestones. */
import { useEffect, useRef, useState } from "react";
import { PermissionPrompt } from "../../design/components/permissionPrompt/PermissionPrompt.tsx";
import { PREFERENCE_SECTIONS, preferences } from "../../core/state/preferences.ts";
import { isRecord } from "../../core/utils/guards.ts";
import { openExternalUrl } from "../../core/platform/desktop/openExternal.ts";
import { showToast } from "../../design/patterns/ToastHost.tsx";
import { useTranslation } from "../../i18n/react.ts";
import { nextLaunchCount, shouldPromptForLaunch } from "./sessionPromptState.ts";

const GITHUB_URL = "https://github.com/seacblue/rpe-redux";
const LAUNCH_COUNT_KEY = "session-prompt.app-launches";
const NEVER_REMIND_KEY = "session-prompt.github-star.never";

/** Returns the durable values section, treating malformed data as empty. */
function storedValues(): Record<string, unknown> {
  const values = preferences.read<unknown>(PREFERENCE_SECTIONS.values, null);
  return isRecord(values) ? values : {};
}

/** Whether the user permanently dismissed the Star prompt. */
function neverRemind(): boolean {
  return storedValues()[NEVER_REMIND_KEY] === true;
}

/** Persists the user's lifetime opt-out without disturbing other value entries. */
function rememberNeverRemind(): void {
  preferences.write(PREFERENCE_SECTIONS.values, {
    ...storedValues(),
    [NEVER_REMIND_KEY]: true,
  });
}

/** Records one launch and presents the Star prompt at each tenth launch. */
export function SessionPrompts() {
  const { t } = useTranslation();
  const recorded = useRef(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (recorded.current) {
      return;
    }
    recorded.current = true;
    // Automation launches must stay deterministic and must not accumulate
    // milestone counters in a shared development profile.
    if ((globalThis as { __REDUX_TEST_API__?: unknown }).__REDUX_TEST_API__ === true) {
      return;
    }
    const values = storedValues();
    const launchCount = nextLaunchCount(values[LAUNCH_COUNT_KEY]);
    preferences.write(PREFERENCE_SECTIONS.values, {
      ...values,
      [LAUNCH_COUNT_KEY]: launchCount,
    });
    if (shouldPromptForLaunch(launchCount, neverRemind())) {
      const frame = requestAnimationFrame(() => setOpen(true));
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, []);

  /** Closes the topbar prompt for this launch without changing future reminders. */
  const dismiss = () => setOpen(false);

  /** Opens the repository and closes the prompt; opener failures stay non-blocking. */
  const openGithub = () => {
    setOpen(false);
    void openExternalUrl(GITHUB_URL).catch(() => {
      showToast({
        message: t("chrome.sessionPrompt.openFailed.description"),
        level: "warning",
        source: t("chrome.sessionPrompt.openFailed.title"),
      });
    });
  };

  /** Records the lifetime opt-out and closes the prompt. */
  const neverRemindAgain = () => {
    rememberNeverRemind();
    setOpen(false);
  };

  return (
    <PermissionPrompt
      open={open}
      icon="star"
      title={t("chrome.sessionPrompt.star.title")}
      description={t("chrome.sessionPrompt.star.description")}
      actionLabel={t("chrome.sessionPrompt.action.openGithub")}
      onAction={openGithub}
      secondaryActionLabel={t("chrome.sessionPrompt.action.never")}
      onSecondaryAction={neverRemindAgain}
      closeLabel={t("common.action.close")}
      onClose={dismiss}
    />
  );
}
