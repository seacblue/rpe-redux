/** The post-update surface: a stable status notice with a changelog entry point. */
import { Button } from "../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../design/components/icon/Icon.tsx";
import { useTranslation } from "../../../../i18n/react.ts";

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

/** Generic update status content; release-specific details stay in the changelog. */
export function PostUpdateIntroContent({
  version,
  isPrerelease,
}: {
  version: string;
  isPrerelease: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="redux-post-update">
      <p className="redux-post-update-notice">
        {t(isPrerelease ? "chrome.postUpdate.previewBody" : "chrome.postUpdate.updatedBody", {
          version,
        })}
      </p>
    </div>
  );
}

/** Footer action for dismissing the generic post-update notice. */
export function PostUpdateActions({ onClose }: { onClose(): void }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Button variant="outlined" onClick={onClose}>
      {t("chrome.postUpdate.close")}
    </Button>
  );
}
