/** The post-update surface: a version feature or the brief updated notice. */
import { useSyncExternalStore } from "react";
import { Button } from "../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../design/components/icon/Icon.tsx";
import {
  activeTheme,
  setActiveTheme,
  subscribeActiveTheme,
} from "../../../../core/theme/activeTheme.ts";
import { getThemePackage, registerBuiltinThemes } from "../../../../core/theme/registry.ts";
import { themePreviewDataUrl } from "../../../../core/theme/previewSvg.ts";
import { packageName } from "../../../../core/utils/packageName.ts";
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

/** The curated feature body: a theme preview/copy or a generic headline/body. */
export function PostUpdateIntroContent({
  version,
  release,
}: {
  version: string;
  release: WhatsNewRelease | null;
}): React.JSX.Element {
  const { t, language } = useTranslation();
  const currentTheme = useSyncExternalStore(subscribeActiveTheme, activeTheme, activeTheme);
  registerBuiltinThemes();
  if (!release) {
    return (
      <div className="redux-post-update">
        <p className="redux-post-update-notice">
          {t("chrome.postUpdate.updatedBody", { version })}
        </p>
      </div>
    );
  }
  const theme = release.theme ? getThemePackage(release.theme) : undefined;
  const themeName = theme ? packageName(theme.name, language) : "";
  return (
    <div className={`redux-post-update${theme ? " redux-post-update-feature" : ""}`}>
      {theme ? (
        <img
          className="redux-post-update-theme-preview"
          src={themePreviewDataUrl(theme, getThemePackage("dark")?.colors ?? {})}
          alt=""
          draggable={false}
        />
      ) : null}
      <div className="redux-post-update-copy">
        <h3>{t(release.headlineKey)}</h3>
        <p>{t(release.bodyKey)}</p>
      </div>
      {theme && currentTheme === release.theme ? (
        <p className="redux-post-update-current">
          {t("chrome.postUpdate.currentTheme", { theme: themeName })}
        </p>
      ) : null}
    </div>
  );
}

/** Footer decision row: choose the featured theme or dismiss the update surface. */
export function PostUpdateActions({
  release,
  onClose,
}: {
  release: WhatsNewRelease | null;
  onClose(): void;
}): React.JSX.Element {
  const { t, language } = useTranslation();
  registerBuiltinThemes();
  if (!release) {
    return (
      <Button variant="outlined" onClick={onClose}>
        {t("chrome.postUpdate.close")}
      </Button>
    );
  }
  const theme = release.theme ? getThemePackage(release.theme) : undefined;
  if (!theme) {
    return (
      <Button variant="solid" onClick={onClose}>
        {t("chrome.postUpdate.start")}
      </Button>
    );
  }
  const themeName = packageName(theme.name, language);
  return (
    <>
      <Button variant="outlined" onClick={onClose}>
        {t("chrome.postUpdate.keepTheme")}
      </Button>
      <Button
        variant="solid"
        data-action="post-update-use-theme"
        onClick={() => {
          setActiveTheme(theme.id);
          onClose();
        }}
      >
        {t("chrome.postUpdate.useTheme", { theme: themeName })}
      </Button>
    </>
  );
}
