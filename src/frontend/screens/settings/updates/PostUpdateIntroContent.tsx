/** The post-update surface: a curated introduction or the brief updated notice. */
import { Button } from "../../../../design/components/button/Button.tsx";
import { Icon, iconName } from "../../../../design/components/icon/Icon.tsx";
import { useTranslation } from "../../../../i18n/react.ts";
import type { WhatsNewRelease } from "./whatsNew.ts";

/** Version meta in the introduction title, matching the changelog's tiny meta. */
export function PostUpdateTitleMeta({ version }: { version: string }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <span className="redux-post-update-title-meta">
      {t("chrome.postUpdate.versionMeta", { version })}
    </span>
  );
}

/** Body shared by the full introduction and the no-intro brief notice. */
export function PostUpdateIntroContent({
  version,
  release,
  onOpenChangelog,
}: {
  version: string;
  release: WhatsNewRelease | null;
  onOpenChangelog(): void;
}): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div className={`redux-post-update${release ? " redux-post-update-whats-new" : ""}`}>
      {release ? (
        <ul className="redux-post-update-items">
          {release.items.map((item) => (
            <li className="redux-post-update-item" key={item.titleKey}>
              <span className="redux-post-update-icon" aria-hidden="true">
                <Icon name={iconName(item.icon)} size={18} />
              </span>
              <div className="redux-post-update-copy">
                <h4>{t(item.titleKey)}</h4>
                <p>{t(item.bodyKey)}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="redux-post-update-notice">
          {t("chrome.postUpdate.updatedBody", { version })}
        </p>
      )}
      <div className="redux-post-update-footer">
        <Button
          variant="link"
          iconText
          data-action="post-update-open-changelog"
          onClick={onOpenChangelog}
        >
          <Icon name="external" size={14} aria-hidden="true" />
          {t("chrome.postUpdate.openChangelog")}
        </Button>
      </div>
    </div>
  );
}

/** Footer action: start after an introduction, close after the brief notice. */
export function PostUpdateActions({
  fullIntro,
  onClose,
}: {
  fullIntro: boolean;
  onClose(): void;
}): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Button variant={fullIntro ? "solid" : "outlined"} onClick={onClose}>
      {t(fullIntro ? "chrome.postUpdate.start" : "chrome.postUpdate.close")}
    </Button>
  );
}
