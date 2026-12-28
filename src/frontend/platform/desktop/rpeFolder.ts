/**
 * Adapter for choosing and reading a native RPE installation.
 *
 * The picker returns a path; the local service is the single owner of folder
 * classification and returns the RPE sidecars and direct chart folders under
 * Resources. Chart bytes still flow through the existing document store when
 * the migration imports them.
 */
import { isDesktop } from "../../../core/platform/environment.ts";
import { localService } from "../../../core/global/documentStore/service.ts";
import { t } from "../../../i18n/index.ts";
import type { RpeFolderScan } from "../../../core/migration/rpe.ts";

/** Ask the user for an RPE root, or null when the dialog is cancelled. */
export async function chooseRpeFolder(): Promise<string | null> {
  if (!isDesktop()) {
    return null;
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    directory: true,
    multiple: false,
    title: t("workspace.welcome.rpe.pickFolder"),
  });
  return typeof selected === "string" ? selected : null;
}

/**
 * Read the classification details for one RPE root.
 *
 * The local service classifies the folder, so its item carries the settings
 * and chart rows the review needs. When the service cannot run, the caller
 * receives that error rather than a separately maintained native classifier.
 */
export async function readRpeFolder(path: string): Promise<RpeFolderScan> {
  const found = await localService();
  if (!found) {
    throw new Error("The local service is unavailable.");
  }
  const { items } = await found.project.classifyDropped([path]);
  const details = items[0]?.details;
  if (!details) {
    throw new Error("The folder is not a classified RPE root.");
  }
  return details;
}
