/**
 * Persists a stable chart/resource snapshot into the SQLite documentStore, then
 * reconciles the result with the live session.
 *
 * A path argument is an explicit export, not the normal save. The browser/desktop
 * distinction disappears for saving: both use the local service, while the native
 * document store remains the import and export transport.
 */
import { t } from "../../../../../../i18n/index.ts";
import {
  showProgressToast,
  type ToastHandle,
} from "../../../../../../design/patterns/ToastHost.tsx";
import { serializeChartOffThread, serializeChartStream } from "./chartSerializeOffThread.ts";
import { registeredChartDocument } from "../../../../../../core/global/chart/streaming/chartDocumentRegistry.ts";
import { projectChartForExport } from "../../../../../../core/global/chart/exportProjection.ts";
import {
  assetNames,
  assetPath,
  snapshotAssets,
} from "../../../../../../core/global/document/resources.ts";
import { localService } from "../../../../../../core/global/documentStore/service.ts";
import { materializeAssets } from "../../../../../../core/global/documentStore/document.ts";
import { LocalDocumentError } from "../../../../../../core/global/documentStore/client.ts";
import {
  catalogIdFor,
  rememberCatalogPath,
} from "../../../../../../core/global/documentStore/documentCatalog.ts";
import { saveDocumentRecord } from "../../../../../../core/global/documentStore/save.ts";
import type { AssetMap } from "../../../../../../core/global/document/types.ts";
import { collaborationRoomDocument } from "../../../../../../core/collaboration/ui.ts";
import { markFailurePresented } from "../../../../../../core/contracts/failure.ts";
import type { TauriDocumentStore } from "../../../../../../core/platform/desktop/documentStore.ts";
import type { EditorSession } from "../../../../../../core/edit/session/session.ts";
import type { DocumentRef } from "../../../../../../core/global/documentStore/types.ts";
import type { ProjectDocumentStore } from "../../../../../../core/global/documentStore/client.ts";
import type { SaveResult } from "../../../../../../core/global/document/desktopTypes.ts";
import { createSaveFlight } from "./saveFlight.ts";

/** Live document state and persistence side effects used by the saver. */
export interface DocumentSaverDependencies {
  documents: TauriDocumentStore | null;
  currentSession: () => EditorSession;
  currentGeneration?: () => number;
  currentAssets: () => AssetMap;
  currentChartName: () => string;
  currentDocumentRecord?: () => DocumentRef | null;
  currentSourcePath?: () => string | null;
  currentAssetFolders?: () => string[];
  /** Current inherited-plus-foreground edit total written into chartTime. */
  currentEditSeconds?: () => number;
  /** New foreground seconds to add to the documentStore project total on success. */
  editSecondsDelta?: () => number;
  /** Test seam; production resolves the shared sidecar connection. */
  openDocumentStore?: () => Promise<ProjectDocumentStore | null>;
  setAssetDirty: (dirty: boolean) => void;
  setDocumentRecord: (project: DocumentRef) => void;
  setChartName?: (name: string) => void;
  renderSession: () => void;
  onSaved?: (
    snapshot: EditorSession["chart"],
    result: Extract<SaveResult, { status: "saved" }>,
    generation: number,
  ) => void;
}

/** Persistence side effects a background backup can suppress. */
export interface SaveOptions {
  /** Keep the saver from clearing the dirty baseline or showing its own toast. */
  quiet?: boolean;
  /** Report save progress to a caller that already owns a progress surface. */
  onProgress?: (value: number) => void;
}

/** An explicit progress owner for background saves that report elsewhere. */
const backgroundProgressOwner: ToastHandle = {
  id: 0,
  update() {},
  setProgress() {},
  finish() {},
  fail() {},
  dismiss() {},
};

/** Save a stable snapshot into the documentStore, or export it when a path is given. */
export function createDocumentSaver(deps: DocumentSaverDependencies) {
  const saveFlight = createSaveFlight<SaveResult | null>();
  /** Resolves the shared documentStore connection. */
  const documentStore =
    deps.openDocumentStore ?? (async () => (await localService())?.project ?? null);

  /** Saves one snapshot after the caller has joined the save flight. */
  const performSave = async (
    saveAs = false,
    path?: string,
    options: SaveOptions = {},
  ): Promise<SaveResult | null> => {
    const current = deps.currentSession();
    const generation = deps.currentGeneration?.() ?? 0;
    const currentEditSeconds = deps.currentEditSeconds?.();
    const editSecondsDelta = deps.editSecondsDelta?.();
    if (currentEditSeconds !== undefined) {
      current.chart.chartTime = currentEditSeconds;
    }
    const snapshot = current.chart;
    const captured = snapshotAssets(deps.currentAssets());
    const project = deps.currentDocumentRecord?.() ?? null;
    const metaName = typeof snapshot.META?.name === "string" ? snapshot.META.name.trim() : "";
    const backgroundPath = assetPath(captured, snapshot.META?.background, deps.currentChartName());
    const background = backgroundPath ? captured.uri?.(backgroundPath) : undefined;
    const progressToast = options.quiet
      ? backgroundProgressOwner
      : showProgressToast(
          t("workspace.document.saving"),
          "info",
          background ? { kind: "image", src: background } : undefined,
        );
    /** Mirrors save progress to the owned toast and any background caller. */
    const reportProgress = (value: number): void => {
      progressToast.setProgress(value);
      options.onProgress?.(value);
    };
    reportProgress(0.05);

    return (async () => {
      const chartDocument = registeredChartDocument(snapshot as object);
      chartDocument?.updateHeaderFromChart?.(snapshot);
      // A file export projects and serializes the complete chart. A paged
      // document must materialize its placeholders first; documentStore saves keep
      // the streamed path below.
      const exportSource = path && chartDocument ? await chartDocument.materializeAll() : snapshot;
      const chartJson =
        path || !chartDocument
          ? await serializeChartOffThread(
              path ? projectChartForExport(exportSource, path) : snapshot,
            )
          : "";
      const chartChunks = !path && chartDocument ? serializeChartStream(snapshot) : undefined;
      reportProgress(0.2);

      // An explicit path is an export. It never becomes the live document.
      if (path) {
        if (!deps.documents) {
          throw new Error(t("editor.app.notice.desktopOnlySaveFile"));
        }
        // A native document can read unchanged resources from its own store.
        // A documentStore document has no native store, so materialize its lazy map.
        const exported = deps.documents.current ? captured : await materializeAssets(captured);
        return deps.documents.export(chartJson, exported, { path });
      }

      const client = await documentStore();
      if (!client) {
        throw new Error(t("editor.app.error.documentStoreDown"));
      }
      // A native document has no project ref, but its file may already have been
      // imported; reuse that project and avoid a second documentStore copy.
      let target = project;
      const sourcePath = deps.currentSourcePath?.() ?? null;
      if (!target?.id && sourcePath) {
        const mappedId = catalogIdFor(sourcePath);
        if (mappedId) {
          try {
            const loaded = await client.get(mappedId, { timeoutMs: 30_000 });
            target = {
              id: loaded.document.id,
              revision: loaded.document.revision,
              name: loaded.document.name,
              ...(loaded.document.group ? { group: loaded.document.group } : {}),
              ...(loaded.document.background ? { background: loaded.document.background } : {}),
              ...(loaded.document.assetFolders
                ? { assetFolders: loaded.document.assetFolders }
                : {}),
              ...(loaded.document.viewState ? { viewState: loaded.document.viewState } : {}),
            };
          } catch (error) {
            // A stale mapping may create a new project; a service failure must
            // still fail the save so no silent duplicate appears.
            if (!(error instanceof LocalDocumentError && error.status === 404)) {
              throw error;
            }
          }
        }
      }
      const projectName = target?.name || metaName || deps.currentChartName();
      const saved = await saveDocumentRecord({
        documentStore: client,
        ...(target?.id ? { projectId: target.id } : {}),
        ...(target && Number.isFinite(target.revision) ? { baseRevision: target.revision } : {}),
        chart: snapshot,
        chartJson,
        ...(chartChunks ? { chartChunks } : {}),
        name: projectName,
        assets: captured,
        ...(target?.viewState ? { viewState: target.viewState } : {}),
        ...(editSecondsDelta !== undefined ? { editSeconds: editSecondsDelta } : {}),
        ...(deps.currentAssetFolders
          ? { assetFolders: deps.currentAssetFolders() }
          : target?.assetFolders
            ? { assetFolders: target.assetFolders }
            : {}),
        duplicate: saveAs,
        ...(saveAs
          ? {
              duplicateName: t("editor.home.duplicateNameSuffix", {
                name: projectName,
              }),
            }
          : {}),
        onProgress: (value) => reportProgress(0.2 + value * 0.75),
      });
      // Cache the committed hashes on the live map. A document first imported
      // from a file (or a brand-new chart) otherwise re-uploads every unchanged
      // asset on the next save.
      const live = deps.currentAssets() as AssetMap & {
        hashes?: Map<string, string>;
        original?: Map<string, Uint8Array>;
      };
      if (!live.hashes) {
        live.hashes = new Map();
      }
      if (!live.original) {
        live.original = new Map();
      }
      for (const entry of saved.manifest) {
        live.hashes.set(entry.name, entry.hash);
        const bytes = live.get(entry.name);
        if (bytes) {
          live.original.set(entry.name, bytes);
        }
      }
      if (saveAs) {
        deps.setChartName?.(saved.name);
      }
      if (sourcePath && (!target?.id || saveAs)) {
        rememberCatalogPath(sourcePath, saved.projectId);
      }
      deps.setDocumentRecord({
        ...(target ?? {}),
        id: saved.projectId,
        revision: saved.revision,
        ...(saveAs ? { name: saved.name } : {}),
        ...(saved.committed?.background ? { background: saved.committed.background } : {}),
        ...(target?.assetFolders || deps.currentAssetFolders
          ? { assetFolders: deps.currentAssetFolders?.() ?? target?.assetFolders }
          : {}),
      });
      return {
        status: "saved" as const,
        storage: "project" as const,
        path: "",
        packed: false,
        chart_name: saved.name,
        remap: {},
        disk_snapshot: null,
        projectId: saved.projectId,
        revision: saved.revision,
      };
    })()
      .then((result) => {
        if (!result) {
          progressToast.dismiss();
          return result;
        }
        if (result.status === "save_conflict") {
          if (options.quiet) {
            throw new Error(t("workspace.document.error.saveConflict"));
          }
          progressToast.finish(
            `${t("workspace.document.error.saveConflict")} ${t("workspace.document.solutionLabel")}: ${t("workspace.document.solution.saveConflict")}`,
            "warning",
          );
          return result;
        }
        if (
          (deps.currentGeneration && generation !== deps.currentGeneration()) ||
          current !== deps.currentSession()
        ) {
          progressToast.dismiss();
          return result;
        }
        // A background backup commits a room-safe documentStore revision without
        // clearing the editor's unsaved baseline. The user still decides when
        // to mark the document saved.
        if (options.quiet) {
          return result;
        }
        current.history.markSaved(snapshot);
        if (current === deps.currentSession()) {
          if (current.chart === snapshot && result.chart) {
            current.history.document = result.chart;
            current.history.markSaved(result.chart);
          }
          const assets = deps.currentAssets();
          const liveNames = new Set(assetNames(assets));
          const capturedNames = new Set(assetNames(captured));
          const assetDirty =
            liveNames.size !== capturedNames.size ||
            [...capturedNames].some((name) => !liveNames.has(name)) ||
            [...captured].some(([name, bytes]) => Boolean(bytes) && assets.get(name) !== bytes);
          deps.setAssetDirty(assetDirty);
          deps.renderSession();
          if (result.storage === "project") {
            progressToast.finish(
              current.history.dirty || assetDirty
                ? t("editor.app.status.savedWithPendingChanges")
                : t("editor.app.status.savedToProject", { name: result.chart_name }),
              "success",
            );
          } else {
            progressToast.finish(
              current.history.dirty || assetDirty
                ? t("editor.app.status.savedWithPendingChanges")
                : t("editor.app.status.savedTo", { path: result.path }),
              "success",
            );
          }
        } else {
          progressToast.dismiss();
        }
        deps.onSaved?.(snapshot, result, generation);
        return result;
      })
      .catch((error: unknown) => {
        const baseMessage =
          error instanceof LocalDocumentError && error.code === "revision_conflict"
            ? t("workspace.document.error.documentRevisionConflict")
            : error instanceof Error && error.message
              ? error.message
              : t("workspace.document.error.saveFailed");
        const solution =
          error instanceof LocalDocumentError && error.code === "revision_conflict"
            ? t("workspace.document.solution.documentRevisionConflict")
            : error &&
                typeof error === "object" &&
                "solution" in error &&
                typeof error.solution === "string"
              ? error.solution
              : t("workspace.document.solution.saveGeneric");
        const message = `${baseMessage} ${t("workspace.document.solutionLabel")}: ${solution}`;
        progressToast.fail(message);
        if (!options.quiet) {
          markFailurePresented(error, "progress");
        }
        throw error;
      });
  };

  /** Saves a document, preserving explicit-save intent over quiet backups. */
  const save = (
    saveAs = false,
    path?: string,
    options: SaveOptions = {},
  ): Promise<SaveResult | null> => {
    // A room chart is a temporary working copy. Only an explicit export path
    // may write it; the normal save path must never create a documentStore entry.
    if (!path && collaborationRoomDocument.get()) {
      return Promise.resolve(null);
    }
    const key = options.quiet ? "quiet" : path ? `export:${path}` : saveAs ? "save-as" : "save";
    return saveFlight.run({ key }, () => performSave(saveAs, path, options));
  };

  return {
    save,
    get pending() {
      return saveFlight.pending;
    },
  };
}
