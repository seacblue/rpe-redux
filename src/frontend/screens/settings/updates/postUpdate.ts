/**
 * Imperative post-update modal with a stable generic notice and changelog link.
 */
import { createElement } from "react";
import { t } from "../../../../i18n/index.ts";
import { isPrereleaseVersion } from "../../../../core/utils/version.ts";
import { dismissModal, presentModal } from "../../../overlays/modals/modalQueue.ts";
import {
  PostUpdateActions,
  PostUpdateChangelogButton,
  PostUpdateIntroContent,
  PostUpdateTitleMeta,
} from "./PostUpdateIntroContent.tsx";
import type { UpdateApplied } from "./updateStore.ts";

const POST_UPDATE_ID = "help.postUpdate";

/** Present the first-launch post-update surface for one recorded update. */
export function openPostUpdateIntro(updated: UpdateApplied, openChangelog: () => boolean): boolean {
  const isPrerelease = isPrereleaseVersion(updated.to_version);
  const close = () => dismissModal(POST_UPDATE_ID);
  const showChangelog = () => {
    dismissModal(POST_UPDATE_ID);
    openChangelog();
  };
  presentModal(POST_UPDATE_ID, {
    label: t(isPrerelease ? "chrome.postUpdate.previewTitle" : "chrome.postUpdate.updatedTitle"),
    titleMeta: createElement(PostUpdateTitleMeta, { version: updated.to_version }),
    headerActions: createElement(PostUpdateChangelogButton, { onClick: showChangelog }),
    className: "redux-post-update-dialog",
    onClose: close,
    children: createElement(PostUpdateIntroContent, {
      version: updated.to_version,
      isPrerelease,
    }),
    actions: createElement(PostUpdateActions, {
      onClose: close,
    }),
  });
  return true;
}
