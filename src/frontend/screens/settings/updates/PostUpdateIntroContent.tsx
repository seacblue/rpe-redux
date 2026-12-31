/** The post-update surface: curated highlight slides or the brief updated notice. */
import { useSyncExternalStore } from "react";
import { Button } from "../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../design/components/icon/Icon.tsx";
import { WizardNav } from "../../../../design/components/wizardNav/WizardNav.tsx";
import { StepTransition } from "../../../../design/components/stepTransition/StepTransition.tsx";
import {
  activeTheme,
  setActiveTheme,
  subscribeActiveTheme,
} from "../../../../core/theme/activeTheme.ts";
import {
  normalizeTimelineGridColorPreset,
  type TimelineGridColorPreset,
} from "../../../../core/settings/timelineGridColors.ts";
import { createValue } from "../../../../core/state/values.ts";
import { useTranslation } from "../../../../i18n/react.ts";
import { GridColorChoiceCards } from "../../../onboarding/QuickGridColorForm.tsx";
import { ThemeChoiceCards } from "../../../onboarding/QuickThemeForm.tsx";
import type { FirstRunTheme } from "../../../onboarding/quickTheme.ts";
import { useSetting } from "../useSetting.ts";
import {
  TIMELINE_GRID_COLOR_PRESET_KEY,
  applyTimelineGridColorPreset,
} from "../timelineGridColorPreset.ts";
import type { WhatsNewRelease } from "./whatsNew.ts";

interface PostUpdateStepState {
  generation: number;
  index: number;
}

/** Shared slide position for one post-update modal content/actions pair. */
const postUpdateStep = createValue<PostUpdateStepState>({
  initial: { generation: 0, index: 0 },
});

/** Reset the highlight slides when a post-update surface opens. */
export function resetPostUpdateStep(): void {
  const previous = postUpdateStep.get();
  postUpdateStep.set({ generation: previous.generation + 1, index: 0 });
}

function usePostUpdateStep(total: number): {
  index: number;
  setIndex(index: number): void;
} {
  const state = useSyncExternalStore(
    postUpdateStep.subscribe,
    postUpdateStep.get,
    postUpdateStep.get,
  );
  const maximum = Math.max(0, total - 1);
  const index = Math.min(Math.max(0, state.index), maximum);
  return {
    index,
    setIndex: (next: number) => {
      const current = postUpdateStep.get();
      postUpdateStep.set({ ...current, index: Math.min(Math.max(0, next), maximum) });
    },
  };
}

/** Version meta in the introduction title, matching the changelog's tiny meta. */
export function PostUpdateTitleMeta({ version }: { version: string }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <span className="redux-post-update-title-meta">
      {t("chrome.postUpdate.versionMeta", { version })}
    </span>
  );
}

/** Header jump button that opens the full changelog from the intro or notice. */
export function PostUpdateChangelogButton({ onClick }: { onClick(): void }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Button
      variant="outlined"
      size="sm"
      iconText
      data-action="post-update-open-changelog"
      onClick={onClick}
    >
      <Icon name="external" size={14} aria-hidden="true" />
      {t("chrome.postUpdate.openChangelog")}
    </Button>
  );
}

/** Highlight slide content: shared selectable cards inside each update item. */
export function PostUpdateIntroContent({
  version,
  release,
}: {
  version: string;
  release: WhatsNewRelease | null;
}): React.JSX.Element {
  const { t } = useTranslation();
  const currentTheme = useSyncExternalStore(subscribeActiveTheme, activeTheme, activeTheme);
  const themeChoice: FirstRunTheme = currentTheme === "rpe-classic" ? "rpe-classic" : "dark";
  const presetValue = useSetting<string>(TIMELINE_GRID_COLOR_PRESET_KEY, "classic");
  const gridChoice: TimelineGridColorPreset = normalizeTimelineGridColorPreset(presetValue);
  const { index } = usePostUpdateStep(release?.items.length ?? 0);
  if (!release) {
    return (
      <div className="redux-post-update">
        <p className="redux-post-update-notice">
          {t("chrome.postUpdate.updatedBody", { version })}
        </p>
      </div>
    );
  }
  const item = release.items[index] ?? release.items[0];
  if (!item) {
    return <div className="redux-post-update" />;
  }
  return (
    <StepTransition stepKey={`${index}:${item.kind}`} index={index}>
      <div className="redux-post-update redux-post-update-slide" data-slide={item.kind}>
        <div className="redux-post-update-copy">
          <h3>{t(item.titleKey)}</h3>
          <p>{t(item.bodyKey)}</p>
        </div>
        {item.kind === "theme" ? (
          <ThemeChoiceCards value={themeChoice} onChange={setActiveTheme} />
        ) : (
          <GridColorChoiceCards value={gridChoice} onChange={applyTimelineGridColorPreset} />
        )}
      </div>
    </StepTransition>
  );
}

/** Footer navigation: the same back/next footer as first-run setup, or notice Close. */
export function PostUpdateActions({
  release,
  onClose,
}: {
  release: WhatsNewRelease | null;
  onClose(): void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { index, setIndex } = usePostUpdateStep(release?.items.length ?? 0);
  if (!release) {
    return (
      <Button variant="outlined" onClick={onClose}>
        {t("chrome.postUpdate.close")}
      </Button>
    );
  }
  const last = index >= release.items.length - 1;
  return (
    <WizardNav
      backLabel={t("onboarding.preferences.back")}
      nextLabel={t(last ? "onboarding.preferences.finish" : "onboarding.preferences.next")}
      backDisabled={index === 0}
      onBack={() => setIndex(index - 1)}
      onNext={() => {
        if (last) {
          onClose();
        } else {
          setIndex(index + 1);
        }
      }}
      backAction="post-update-back"
      nextAction="post-update-next"
    />
  );
}
