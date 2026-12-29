/**
 * The document's own verbs, in one module.
 *
 * The file menu, the welcome screen, the metadata pane and the editor's own keys
 * all ask for the same handful of things: start a blank chart, open one, save it,
 * save it elsewhere, close it, pick its cover, pick its music, show its assets.
 * They live here as named functions so a command's `run` names a function
 * directly: `documents.openDocument` is this file's function.
 *
 * The editor connects its own pieces - the desktop store, the candidate loader,
 * the image loader, the session getter - while it mounts, through
 * `connectDocumentService`, and disconnects them when it is disposed. Nothing is
 * connected while the shell sits at the start page, and every verb here does
 * nothing then, which is what a command that fires before a chart is open should
 * do.
 */
import { t } from "../../../../../../i18n/index.ts";
import { type AssetMap } from "../../../../../../core/global/document/types.ts";
import { type LoadTask } from "../../../../../../core/global/document/loading.ts";
import type { TauriDocumentStore } from "../../../../../../core/platform/desktop/documentStore.ts";
import type { EditorCandidate } from "../../../../../../core/global/document/types.ts";
import type { DocumentRef } from "../../../../../../core/global/documentStore/types.ts";
import { openPane } from "../../../inspector/controller.ts";
import { showNoBackups, openRestorePrompt } from "../restore/restorePrompt.ts";
import { appendSnapshot } from "../save/snapshots.ts";
import {
  CHART_BROWSER_FILE_ACCEPT,
  CHART_FILE_ACCEPT,
  openChartFiles,
} from "../open/chartFiles.ts";
import { requestChoice, requestConfirm } from "../../../../../overlays/modals/prompts.ts";
import type { MediaKind } from "../../../chartMetadata/MediaFields.tsx";
import {
  mediaKindForFileName,
  prepareMediaFile,
  type PreparedMedia,
} from "../../../chartMetadata/mediaFile.ts";
import { pickFiles } from "../../../../../platform/filePicker.ts";
import type { EditorSession } from "../../../../../../core/edit/session/session.ts";
import { createLateBound } from "../../../../../../core/utils/lateBound.ts";
import { requestNewChartDetectionChoice } from "./newChartDetectionPrompt.ts";
import {
  newChartDetectionTrigger,
  readTimingDetectionPreference,
  resolveNewChartDetection,
  type NewChartDetectionTrigger,
  writeTimingDetectionPreference,
} from "./newChartDetectionPreference.ts";
import { openTimingDetection } from "../../timingDetection/timingDetectionState.ts";
import { getEditorVisibility } from "../../../../../../core/edit/state/visibility.ts";

/** The images the asset pane picks up from the project folder. */
const PROJECT_IMAGE_PATTERN = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;

/** Editor services the document menu verbs call. */
export interface DocumentServiceBindings {
  documents: TauriDocumentStore | null;
  openNativeDocument(): Promise<void>;
  guardReplace(action: () => unknown): Promise<boolean>;
  /** Create a blank chart; timing detection waits for its first audio file. */
  createBlankChart(trigger?: NewChartDetectionTrigger): Promise<void>;
  /** Replace one metadata resource with already validated media bytes. */
  replaceMedia(kind: MediaKind, prepared: PreparedMedia): Promise<void>;
  hasUnsavedChanges(): boolean;
  loadCandidate(
    candidate: EditorCandidate,
    assets: AssetMap,
    task?: LoadTask,
    reason?: DocumentLoadReason,
  ): Promise<void>;
  save(): unknown;
  saveAs(): unknown;
  pickMedia(kind: MediaKind): Promise<void>;
  /**
   * Reload a Project document after its stored chart was replaced.
   *
   * A restore writes the project's chart in the Project document store, so the editor has to
   * read it back the same way an open does. The caller has already decided what
   * happens to unsaved work, so this never asks again.
   */
  reloadProject(projectId: string): Promise<void>;
  /** Getter: opening a chart installs a fresh asset map. */
  getAssets(): AssetMap;
  getSession(): EditorSession;
  getChartName(): string;
  /** The open Project document, or null for a native file. */
  projectDocumentId(): string | null;
  setDocumentRecord(project: DocumentRef | null): void;
  renderSession(): void;
  notify(message: string, level: string): void;
  reportError(error: unknown): void;
  /** The asset pane's own model, refreshed after its folder has been read. */
  assetLibrary: { render(): Promise<void> };
}

/** Why a candidate is replacing the current document. */
export type DocumentLoadReason = "open" | "create" | "restore";

const service = createLateBound<DocumentServiceBindings>();
let mediaCreationRequest = 0;

/** Hands the mounted editor's document pieces to the verbs below. */
export function connectDocumentService(bindings: DocumentServiceBindings): () => void {
  return service.bind(bindings);
}

/** Ask the new-chart timing question after the first audio file arrives. */
export async function resolveNewChartDetectionAfterAudio(session: EditorSession): Promise<void> {
  const bound = service.value();
  if (!bound || bound.getSession() !== session) {
    return;
  }
  const choice = await requestNewChartDetectionChoice();
  if (choice === null || service.value() !== bound || bound.getSession() !== session) {
    return;
  }
  const preference = readTimingDetectionPreference();
  const decision = resolveNewChartDetection(preference, choice);
  writeTimingDetectionPreference(decision.preference);
  if (decision.detect) {
    openTimingDetection("new-chart");
  }
}

/** Create a blank Project document and send the user to the metadata inspector. */
export async function newDocument(): Promise<boolean> {
  const bound = service.value();
  if (!bound) {
    return false;
  }
  const install = async (trigger: NewChartDetectionTrigger): Promise<boolean> => {
    try {
      await bound.createBlankChart(trigger);
      if (service.value() !== bound) {
        return false;
      }
      openPane("metadata");
      return true;
    } catch (error) {
      bound.reportError(error);
      return false;
    }
  };
  const installWithPreference = (): Promise<boolean> => {
    return install(newChartDetectionTrigger(readTimingDetectionPreference()));
  };
  if (!bound.hasUnsavedChanges()) {
    return installWithPreference();
  }
  const confirmed = await requestConfirm({
    title: t("chrome.menu.file.new"),
    description: t("editor.dialogs.dialog.unsavedChanges"),
    destructive: true,
  }).catch((error: unknown) => {
    bound.reportError(error);
    return false;
  });
  return confirmed && service.value() === bound ? installWithPreference() : false;
}

/** Validate external media, ask for confirmation, and create a chart using it. */
export async function createNewChartFromMedia(file: File): Promise<boolean> {
  const bound = service.value();
  const kind = mediaKindForFileName(file.name);
  if (!bound || !kind) {
    return false;
  }
  const request = ++mediaCreationRequest;
  let prepared: PreparedMedia;
  try {
    prepared = await prepareMediaFile(file, kind);
  } catch (error) {
    bound.reportError(error);
    return true;
  }
  const accepted = await requestConfirm({
    title: t("workspace.welcome.mediaDrop.confirmTitle", { name: file.name }),
    label: t("common.action.yes"),
    cancelLabel: t("common.action.no"),
  }).catch((error: unknown) => {
    bound.reportError(error);
    return false;
  });
  if (!accepted || service.value() !== bound) {
    return true;
  }
  if (request !== mediaCreationRequest || !getEditorVisibility().atHome) {
    return true;
  }
  if (!(await newDocument()) || service.value() !== bound) {
    return true;
  }
  try {
    await bound.replaceMedia(kind, prepared);
    await bound.save();
  } catch (error) {
    bound.reportError(error);
  }
  return true;
}

/** Offers the parsed candidates from picked files and loads the chosen one. */
function loadPickedCharts(bound: DocumentServiceBindings, files: readonly File[]): Promise<void> {
  return openChartFiles(files, {
    guardReplace: bound.guardReplace,
    loadCandidate: bound.loadCandidate,
    chooseCandidates: async (candidates, assets, task) => {
      const chosen = await requestChoice({
        title: t("editor.app.dialog.chooseChart"),
        description: t("editor.app.dialog.multipleCharts"),
        entries: candidates,
        label: (candidate) => `${candidate.name}, ${candidate.chart.META.name ?? ""}`,
      });
      if (chosen) {
        for (const candidate of candidates) {
          if (candidate !== chosen) {
            candidate.disposeDocument?.();
          }
        }
        await bound.loadCandidate(chosen, assets, task).catch(bound.reportError);
      } else {
        for (const candidate of candidates) {
          candidate.disposeDocument?.();
        }
      }
    },
    reportError: bound.reportError,
  });
}

/** Opens a chart: the desktop store's picker, or the browser's own file input. */
export function openDocument(): void {
  const bound = service.value();
  if (!bound) {
    return;
  }
  const documents = bound.documents;
  if (documents) {
    bound.guardReplace(() => bound.openNativeDocument());
    return;
  }
  void pickFiles({
    accept: CHART_FILE_ACCEPT,
    browserAccept: CHART_BROWSER_FILE_ACCEPT,
    multiple: true,
  })
    .then((files) => (files ? loadPickedCharts(bound, files) : undefined))
    .catch(bound.reportError);
}

/** Saves the open document into the Project document store. */
export function saveDocument(): void {
  service.value()?.save();
}

/** Whether the open document has unsaved chart or resource changes. */
export function hasUnsavedChanges(): boolean {
  return service.value()?.hasUnsavedChanges() ?? false;
}

/**
 * Append the open chart to its Project document's backup tree.
 *
 * A restore answers "save" by preserving the work this way: the node keeps the
 * chart on screen without committing over the stored chart, so the backup being
 * restored stays a distinct point in the tree.
 */
export async function backupOpenDocument(): Promise<void> {
  const bound = service.value();
  if (!bound) {
    return;
  }
  const projectId = bound.projectDocumentId();
  if (!projectId) {
    throw new Error(t("editor.app.error.documentStoreDown"));
  }
  await appendSnapshot(projectId, bound.getSession().chart, "manual");
}

/**
 * Reload a Project document after its stored chart was replaced.
 *
 * Only an open editor can reload; while the shell sits at the start page the
 * next open reads the restored chart from the document store.
 */
export async function reloadProject(projectId: string): Promise<void> {
  await service.value()?.reloadProject(projectId);
}

/** Save-as needs a store to write a second file into; in the browser it is a no-op. */
export function saveAsDocument(): void {
  const bound = service.value();
  if (bound?.documents) {
    bound.saveAs();
  }
}

/** Picks the cover image: the file input behind it is the editor's. */
export function pickBackground(): void {
  const bound = service.value();
  if (!bound) {
    return;
  }
  void bound.pickMedia("background").catch(bound.reportError);
}

/** Picks the document's music track. */
export function pickMusic(): void {
  const bound = service.value();
  if (!bound) {
    return;
  }
  void bound.pickMedia("song").catch(bound.reportError);
}

/**
 * Opens the assets drawer with the project's images read from disk first.
 *
 * Assets are document-wide, so this opens the drawer pane and leaves the
 * inspector to editing panels.
 */
export async function openAssets(): Promise<void> {
  const bound = service.value();
  if (!bound) {
    return;
  }
  try {
    const store = bound.documents;
    const live = bound.getAssets() as AssetMap & {
      materialize?(pattern?: RegExp): Promise<void>;
    };
    if (live.materialize) {
      await live.materialize(PROJECT_IMAGE_PATTERN);
    } else if (store?.assets) {
      await store.assets.materialize(PROJECT_IMAGE_PATTERN);
      for (const [name, bytes] of store.assets.assets) {
        if (bytes && !bound.getAssets().get(name)) {
          bound.getAssets().set(name, bytes);
        }
      }
    }
    openPane("assets");
    await bound.assetLibrary.render();
  } catch (error) {
    bound.reportError(error);
  }
}

/**
 * Opens the backup list for a Project document.
 *
 * The File menu passes the project it is showing; the home Project list passes the
 * card's project. A document with no Project document has no snapshot tree, so it
 * reports that instead of opening an empty dialog.
 */
export function restoreBackup(projectId?: string): void {
  const bound = service.value();
  if (!bound) {
    return;
  }
  const target = projectId ?? bound.projectDocumentId() ?? "";
  if (!target) {
    showNoBackups();
    return;
  }
  void openRestorePrompt(target);
}

/** The document verbs, as the commands' entry point sees them. */
export const documents = Object.freeze({
  newDocument,
  openDocument,
  saveDocument,
  saveAsDocument,
  pickBackground,
  pickMusic,
  createNewChartFromMedia,
  openAssets,
  restoreBackup,
  hasUnsavedChanges,
  backupOpenDocument,
  reloadProject,
});
