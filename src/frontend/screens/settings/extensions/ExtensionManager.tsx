/**
 * The Extensions settings group.
 *
 * The page owns the all-extensions-disabled notice, the installed-extension list, and the
 * install dialog; individual cards only enable, disable, or remove a package.
 * A package dropped on the window arrives here through `requestLocalPackageReview`
 * and opens the ordinary review dialog with that path pre-filled.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "../../../../i18n/react.ts";
import { registerSettingsPage, type SettingsPageContext } from "../settingsContributions.ts";
import {
  exitExtensionSafeMode,
  getExtensionStartupState,
  refreshPackagedExtensions,
  subscribeExtensionStartupState,
} from "../../../platform/extensionLoader.ts";
import { useSurfacePolling } from "../useSurfacePolling.ts";
import { Button } from "../../../../design/components/button/Button.tsx";
import { InlineAlert } from "../../../../design/components/alert/InlineAlert.tsx";
import { ExtensionListView } from "./ExtensionListView.tsx";
import { ExtensionInstallDialog } from "./ExtensionInstallDialog.tsx";
import {
  subscribePendingLocalPackage,
  takePendingLocalPackage,
} from "../settingsWindowController.ts";

/**
 * The settings page owns the page-level all-extensions-disabled notice, the installed
 * extension list, and the install dialog.
 */
export function ExtensionManager({ active, getSettingControl }: SettingsPageContext) {
  const { t } = useTranslation();
  const [installOpen, setInstallOpen] = useState(false);
  const [zipPickerBusy, setZipPickerBusy] = useState(false);
  const [exitingSafeMode, setExitingSafeMode] = useState(false);
  // A package drop publishes a path and opens this page; consuming it here keeps
  // the dialog mounted for exactly the review the user asked for.
  const [reviewPath, setReviewPath] = useState<string | null>(null);
  const [reviewFile, setReviewFile] = useState<File | null>(null);
  useEffect(() => {
    /** Take one pending package and open its review. */
    const consume = () => {
      const path = takePendingLocalPackage();
      if (!path) {
        return;
      }
      setReviewPath(path);
      setInstallOpen(true);
    };
    consume();
    return subscribePendingLocalPackage(consume);
  }, []);
  // The page stays mounted while the settings window is open; folder discovery
  // and manifest reloads only run while this section is the active one.
  useSurfacePolling(active, refreshPackagedExtensions);
  const startup = useSyncExternalStore(
    subscribeExtensionStartupState,
    getExtensionStartupState,
    getExtensionStartupState,
  );
  const canExitSafeMode = startup.safeMode && startup.reason !== "query";
  /** Leave safe mode in this session and restore Extensions without restarting. */
  const leaveSafeMode = async () => {
    setExitingSafeMode(true);
    try {
      await exitExtensionSafeMode();
    } finally {
      setExitingSafeMode(false);
    }
  };
  /** Select a local ZIP, then route it through the ordinary review dialog. */
  const selectZip = async () => {
    if (!("__TAURI_INTERNALS__" in window)) {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".zip,application/zip";
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) {
          return;
        }
        setReviewPath(null);
        setReviewFile(file);
        setInstallOpen(true);
      };
      input.click();
      return;
    }
    setZipPickerBusy(true);
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        directory: false,
        multiple: false,
        title: t("settings.extensions.install.localArchiveTitle"),
        filters: [{ name: "Extension package", extensions: ["zip"] }],
      });
      if (typeof selected !== "string") {
        return;
      }
      setReviewFile(null);
      setReviewPath(selected);
      setInstallOpen(true);
    } finally {
      setZipPickerBusy(false);
    }
  };

  return (
    <section className="redux-setting-group redux-extension-manager">
      {startup.safeMode && (
        <InlineAlert className="extension-safe-mode">
          <span>{t("settings.extensions.review.extensionsDisabled")}</span>
          {canExitSafeMode && (
            <Button
              variant="outlined"
              disabled={exitingSafeMode}
              onClick={() => void leaveSafeMode()}
            >
              {t("settings.extensions.action.exitSafeMode")}
            </Button>
          )}
        </InlineAlert>
      )}
      <div className="redux-extension-manager-heading">
        <div>
          <h2>{t("settings.extensions.installed.title")}</h2>
          {startup.safeMode && (
            <p className="redux-setting-description">
              {t("settings.extensions.install.extensionsDisabledHint")}
            </p>
          )}
        </div>
      </div>
      <ExtensionListView
        disclaimerControl={() => getSettingControl?.("extensions-disclaimer-accepted") ?? null}
      />
      <div className="redux-footer-bar">
        <div className="redux-footer-actions">
          <Button
            variant="outlined"
            disabled={startup.safeMode || zipPickerBusy}
            onClick={() => void selectZip()}
          >
            {t("settings.extensions.install.localArchive")}
          </Button>
          <Button
            variant="solid"
            disabled={startup.safeMode}
            onClick={() => {
              setReviewPath(null);
              setInstallOpen(true);
            }}
          >
            {t("settings.extensions.install.github")}
          </Button>
        </div>
      </div>
      {installOpen && (
        <ExtensionInstallDialog
          {...(reviewPath ? { initialLocalPath: reviewPath } : {})}
          {...(reviewFile ? { initialLocalFile: reviewFile } : {})}
          onClose={() => {
            setInstallOpen(false);
            setReviewPath(null);
            setReviewFile(null);
          }}
        />
      )}
    </section>
  );
}

registerSettingsPage("extensions", {
  keywords: "settings.search.extensionKeywords",
  component: ExtensionManager,
});
