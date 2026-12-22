/**
 * Imperative post-update modal. A curated version introduction opens when the
 * installed version has one; otherwise the same surface shows the brief
 * updated notice. Its changelog link is the only path to the full changelog.
 */
import { createElement } from "react";
import { t } from "../../../../i18n/index.ts";
import { dismissModal, presentModal } from "../../../overlays/modals/modalQueue.ts";
import {
  PostUpdateActions,
  PostUpdateChangelogButton,
  PostUpdateIntroContent,
  PostUpdateTitleMeta,
  resetPostUpdateStep,
} from "./PostUpdateIntroContent.tsx";
import { whatsNewForVersion } from "./whatsNew.ts";
import type { UpdateApplied } from "./updateStore.ts";

const POST_UPDATE_ID = "help.postUpdate";

/** Present the first-launch post-update surface for one recorded update. */
export function openPostUpdateIntro(updated: UpdateApplied, openChangelog: () => boolean): boolean {
  const release = whatsNewForVersion(updated.to_version);
  resetPostUpdateStep();
  const close = () => dismissModal(POST_UPDATE_ID);
  const showChangelog = () => {
    dismissModal(POST_UPDATE_ID);
    openChangelog();
  };
  presentModal(POST_UPDATE_ID, {
    label: release ? t("chrome.postUpdate.whatsNewTitle") : t("chrome.postUpdate.updatedTitle"),
    ...(release
      ? { titleMeta: createElement(PostUpdateTitleMeta, { version: updated.to_version }) }
      : {}),
    headerActions: createElement(PostUpdateChangelogButton, { onClick: showChangelog }),
    className: "redux-post-update-dialog",
    onClose: close,
    children: createElement(PostUpdateIntroContent, {
      version: updated.to_version,
      release,
    }),
    actions: createElement(PostUpdateActions, {
      release,
      onClose: close,
    }),
  });
  return true;
}
