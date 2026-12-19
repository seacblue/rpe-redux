/**
 * Home-screen runtime for opening projects and importing files.
 *
 * A file import writes the chart and its resources to SQLite without opening
 * the resulting project document. Explicit open actions own document loading;
 * a project with no assets can still find its source file and repair resources.
 */
import { localService } from "../../../core/global/documentStore/service.ts";
import { bindCurrentDocumentAssets } from "../../platform/documentStoreHandle.ts";
import { t } from "../../../i18n/index.ts";
import { showToast } from "../../../design/patterns/ToastHost.tsx";
import { beginLoading, loadingProgress } from "../../../core/global/document/loading.ts";
import { TauriDocumentStore } from "../../../core/platform/desktop/documentStore.ts";
import type { DocumentSummary } from "../../../core/global/documentStore/client.ts";
import type { DropClassification } from "../../../core/global/document/dropIntake.ts";
import type { LoadTask } from "../../../core/global/document/loading.ts";
import { ProjectHome } from "./projectDocuments.ts";
import {
  confirmExportWarnings,
  showExportDialog,
} from "../editor/workspace/document/export/exportPrompt.ts";
import { openSettings, requestLocalPackageReview } from "../settings/settingsWindowController.ts";
import type { AssetMap, EditorCandidate } from "../../../core/global/document/types.ts";
import type { DocumentRef } from "../../../core/global/documentStore/types.ts";
import type { Chart } from "../../../core/global/chart/chart.ts";
import {
  projectCandidate,
  documentCandidate,
} from "../editor/workspace/document/open/projectCandidate.ts";
import {
  catalogIdFor,
  catalogPathFor,
  rememberCatalogPath,
} from "../../../core/global/documentStore/documentCatalog.ts";
import {
  materializeAssets,
  openDocumentChartDocument,
  openDocumentRecord,
} from "../../../core/global/documentStore/document.ts";
import { importChartToDocumentStore } from "../../../core/global/documentStore/import.ts";
import { shouldRepairDocumentAssetsFromNativeRpe } from "./documentAssetRepair.ts";
import { startLongTask, finishLongTask } from "../../../core/state/longTasks.ts";
import {
  chartExportWarnings,
  createChartExport,
  createChartTextExport,
  projectChartForExportTarget,
} from "../../../core/global/document/export.ts";
import { download } from "../../platform/download.ts";
import {
  chooseRpeImport as chooseRpeFolderMigration,
  importRpePath,
  type RpeImportDeps,
} from "./rpeImport.ts";
import { choosePeImport as choosePeFolderMigration, importPeFolder } from "./peImport.ts";
import {
  chooseExternalImport as chooseExternalChartImport,
  importExternalPath,
  type ExternalImportDeps,
} from "./externalImport.ts";
import { importLoadProgress, importWriteProgress, throwIfAborted } from "./importProgress.ts";
import { importBrowserChartFiles } from "./browserImport.ts";

/** Error raised when the local project service is unavailable. */
function documentStoreMissing(): Error {
  return new Error(t("editor.app.error.documentStoreDown"));
}

/** Builds the PEZ export file name, replacing path-hostile characters. */
function exportFileName(name: string): string {
  const trimmed = name.trim() || "chart";
  return `${trimmed.replace(/[\\/:*?"<>|]/g, "_")}.pez`;
}

/** The chart's own title, falling back to the container's file name. */
function chartTitle(chart: unknown, fallback: string): string {
  if (chart && typeof chart === "object") {
    const meta = (chart as { META?: { name?: unknown } }).META;
    if (meta && typeof meta.name === "string" && meta.name.trim()) {
      return meta.name.trim();
    }
  }
  return fallback;
}

/** The last segment of a Windows or POSIX path, for a drop label. */
function pathLabel(value: string): string {
  return value.split(/[\\/]/).filter(Boolean).at(-1) ?? value;
}

/** The display name a classified package should show. */
function dropName(item: DropClassification): string {
  return item.name?.trim() || item.packageId?.trim() || pathLabel(item.path);
}

/**
 * Route a dropped Extension package into the ordinary review dialog.
 *
 * The classifier only identifies the package; installation still reads the
 * bytes, shows the capability consent, and writes the managed root through the
 * same dialog the Install button uses. An invalid package opens nothing and
 * explains why instead.
 */
function offerPackageSettings(item: DropClassification, kind: "extension" | "skin"): void {
  const name = dropName(item);
  if (!item.valid) {
    showToast({
      message: t("workspace.welcome.drop.invalidPackage", { name }),
      level: "warning",
    });
    return;
  }
  if (kind === "extension") {
    requestLocalPackageReview(item.path);
    return;
  }
  showToast({
    message: t("workspace.welcome.drop.skinDetected", { name }),
    level: "info",
    actions: [
      {
        label: t("workspace.welcome.drop.openSettings"),
        onSelect: () => openSettings("appearance.skin"),
      },
    ],
  });
}

/** Connects the home view's open and rename actions to the live editor session. */
export function createEditorHomeRuntime(deps: {
  documents: TauriDocumentStore | null;
  guardReplace(action: () => unknown): Promise<boolean>;
  loadCandidate(candidate: EditorCandidate, assets: AssetMap, task?: LoadTask): Promise<void>;
  reportError(error: unknown): void;
  getDocumentRecord(): DocumentRef | null;
  setDocumentRecord(project: DocumentRef | null): void;
}): ProjectHome {
  let latestOpenRequest = 0;

  /** Opens a project project and keeps feedback visible across the initial read. */
  const openDocumentRecordById = async (id: string): Promise<void> => {
    const requestId = ++latestOpenRequest;
    const task = beginLoading(id);
    try {
      const found = await localService();
      if (!found) {
        throw documentStoreMissing();
      }
      // The HTTP service streams chart lines; a host that keeps the whole
      // chart in its own database (the browser project) returns the project
      // directly instead of answering the frame endpoints.
      const opened = found.project.supportsChartStream()
        ? await openDocumentChartDocument(found.project, id).then((document) => ({
            candidate: documentCandidate(document.project, id, document.chartDocument),
            assets: document.assets,
            dispose: () => document.chartDocument.dispose?.(),
          }))
        : await openDocumentRecord(found.project, id).then((project) => ({
            candidate: projectCandidate(project.project, id),
            assets: project.assets,
            dispose: () => undefined,
          }));
      if (requestId !== latestOpenRequest) {
        opened.dispose();
        return;
      }
      await installOpenedProject(id, opened.candidate, opened.assets, task);
      // The overlay keeps its own exit. A completed load stays up for its
      // entrance grace, which covers the workspace's entrance animation;
      // closing it here exposes that animation from its first, transparent
      // frame, so the editor area flashes empty before the layout arrives.
    } catch (error) {
      if (requestId !== latestOpenRequest) {
        return;
      }
      task.fail(error);
      throw error;
    }
  };

  /** Loads one already-read project project into the editor. */
  const installOpenedProject = async (
    id: string,
    candidate: EditorCandidate,
    assets: AssetMap,
    task?: LoadTask,
  ): Promise<boolean> => {
    if ([...(assets.names?.() ?? [])].length === 0) {
      try {
        await repairAssets(id, { chart: candidate.chart, name: candidate.name });
      } catch (error) {
        // A missing source file must not make a chart with no resources
        // unopenable; the editor can still add assets later.
        console.warn("Unable to migrate project assets", error);
      }
    }
    await deps.documents?.close();
    bindCurrentDocumentAssets(assets);
    await deps.loadCandidate(candidate, assets, task);
    const current = loadingProgress.getSnapshot();
    if (task && current?.id === task.id && current.status === "loading") {
      task.complete();
    }
    return true;
  };

  /** Asks for the export container, then writes the project project. */
  const exportProject = async (id: string): Promise<void> => {
    const found = await localService();
    if (!found) {
      throw documentStoreMissing();
    }
    const opened = await openDocumentRecord(found.project, id);
    const background = opened.project.background
      ? found.project.assetUrl(id, opened.project.background)
      : undefined;
    showExportDialog(
      opened.project.chart as Chart,
      opened.assets,
      opened.project.name,
      (name) => {
        showToast({
          message: t("editor.app.status.exported", { name }),
          level: "success",
          ...(background ? { media: { kind: "image" as const, src: background } } : {}),
        });
      },
      async ({ name, format, target }) => {
        const chart = opened.project.chart as Chart;
        if (format !== "pez") {
          const result = createChartTextExport(chart, opened.project.name, format, {
            name,
            target,
          });
          if (!(await confirmExportWarnings(format, result.warningDetails))) {
            return null;
          }
          if (!deps.documents) {
            download(new Blob([result.text], { type: result.mime }), result.name);
            return result.name;
          }
          const exporter = new TauriDocumentStore();
          try {
            return await exporter.exportText(result.text, {
              name: result.name,
              extension: format === "official" ? "json" : "pec",
              filter: t(
                format === "official"
                  ? "system.document.officialFilter"
                  : "system.document.pecFilter",
              ),
            });
          } finally {
            await exporter.close();
          }
        }
        const assets = await materializeAssets(opened.assets);
        if (!deps.documents) {
          const result = createChartExport(chart, assets, opened.project.name, {
            name: exportFileName(name),
            target,
          });
          if (!(await confirmExportWarnings("pez", result.warnings))) {
            return null;
          }
          download(result.blob, result.name);
          return result.name;
        }
        if (
          !(await confirmExportWarnings(
            "pez",
            chartExportWarnings(chart, opened.project.name, "pez", target),
          ))
        ) {
          return null;
        }
        const exporter = new TauriDocumentStore();
        try {
          const result = await exporter.export(
            projectChartForExportTarget(chart, opened.project.name, target),
            assets,
            {
              format: "pez",
              name: exportFileName(name),
            },
          );
          return result?.path ?? null;
        } finally {
          await exporter.close();
        }
      },
    );
  };

  /**
   * Repairs assets for a project whose manifest is empty but whose source path is
   * remembered: read that file once, keep the current chart, and store its
   * resources.
   */
  const repairAssets = async (
    id: string,
    project: { chart: unknown; name: string },
  ): Promise<void> => {
    const path = catalogPathFor(id);
    const documents = deps.documents;
    if (!path || !documents) {
      return;
    }
    const found = await localService();
    if (!found) {
      return;
    }
    // Asset repair is only valid for an RPE JSON source. PE/PEC and official
    // charts have already been converted during import; reopening their source
    // through the native loader would surface the misleading "RPE JSON not
    // found" modal while the project project itself is perfectly usable.
    let item: DropClassification | undefined;
    try {
      const sourcePath = path.split("#", 1)[0];
      item = (await found.project.classifyDropped([sourcePath])).items[0];
    } catch {
      return;
    }
    if (!shouldRepairDocumentAssetsFromNativeRpe(item)) {
      return;
    }
    const opened = await documents.open(path);
    try {
      await importChartToDocumentStore({
        documentStore: found.project,
        projectId: id,
        chart: project.chart,
        name: project.name,
        assets: opened.assets,
        onProgress: (value) => opened.task.update("read", Math.round(value * 100), 100),
      });
    } finally {
      await documents.close();
    }
  };

  /**
   * Reads one dropped chart and writes it to the project without opening it.
   *
   * A throwaway native store keeps the hidden editor document untouched when
   * the home screen is shown over an open chart.
   */
  const importFile = async (path: string): Promise<string | null> => {
    if (!deps.documents) {
      throw new Error(t("editor.app.notice.desktopOnlyOpenFile"));
    }
    const name = pathLabel(path);
    let taskId = "";
    let cancelled = false;
    const projectId = await new Promise<string | null>((resolve, reject) => {
      taskId = startLongTask({
        label: "workspace.welcome.import.title",
        detail: name,
        stage: t("workspace.welcome.importing", { name }),
        async run({ report, signal }) {
          const loader = new TauriDocumentStore();
          try {
            const opened = await loader.openForImport(
              path,
              (loadStage, completed, total) =>
                report(
                  t("workspace.welcome.importing", { name }),
                  importLoadProgress(loadStage, completed, total),
                ),
              signal,
            );
            throwIfAborted(signal);
            const found = await localService();
            if (!found) {
              throw documentStoreMissing();
            }
            throwIfAborted(signal);
            const existing = catalogIdFor(path);
            const imported = await importChartToDocumentStore({
              documentStore: found.project,
              ...(existing ? { projectId: existing } : {}),
              chart: opened.candidate.chart,
              name: chartTitle(opened.candidate.chart, opened.candidate.name),
              assets: opened.assets,
              signal,
              onProgress: (value) =>
                report(t("workspace.welcome.importing", { name }), importWriteProgress(value)),
            });
            rememberCatalogPath(path, imported.projectId);
            report("", 1);
            try {
              void refreshHome().catch((error) => deps.reportError(error));
            } catch (error) {
              deps.reportError(error);
            }
            showToast({
              message: t("workspace.welcome.drop.imported", { name: imported.name }),
              level: "success",
            });
            resolve(imported.projectId);
          } catch (error) {
            if (signal.aborted) {
              cancelled = true;
              resolve(null);
            } else {
              reject(error);
            }
            throw error;
          } finally {
            await loader.close().catch(() => undefined);
          }
        },
      });
    });
    if (cancelled || projectId === null) {
      return null;
    }
    finishLongTask(taskId, { status: "completed" });
    return projectId;
  };

  /**
   * Opens one project project into the editor.
   *
   * The caller has already made the unsaved-changes decision, so this does the
   * work itself instead of going back through `guardReplace` and asking twice.
   * Used by the drop flow after the save prompt.
   */
  const openImported = async (id: string): Promise<void> => {
    await openDocumentRecordById(id);
  };

  let projectHome: ProjectHome | null = null;
  const refreshHome = () => projectHome?.refresh() ?? Promise.resolve();
  const rpeDeps: RpeImportDeps = {
    documents: deps.documents,
    reportError: deps.reportError,
    refresh: refreshHome,
  };
  const externalDeps: ExternalImportDeps = {
    reportError: deps.reportError,
    refresh: refreshHome,
  };
  /**
   * Convert one external chart package path and open the project it imported.
   *
   * Returns false when the path is not a supported external format so the
   * native open path keeps owning RPE documents. The caller has already handled
   * the unsaved-changes decision for the open that led here.
   */
  const openExternalChartFile = async (path: string): Promise<boolean> => {
    const projectId = await importExternalPath(path, externalDeps);
    if (!projectId) {
      return false;
    }
    await openImported(projectId);
    return true;
  };
  /** Ask the local service which owner a drop belongs to. */
  const classifyPaths = async (
    paths: readonly string[],
  ): Promise<readonly DropClassification[]> => {
    const found = await localService();
    if (!found) {
      throw documentStoreMissing();
    }
    const result = await found.project.classifyDropped(paths);
    return result.items;
  };
  const home = new ProjectHome({
    importRpePath: (path) => importRpePath(path, rpeDeps),
    importRpeInstallation: (path, details) => importRpePath(path, rpeDeps, details),
    importPeInstallation: (path, details) => importPeFolder(path, rpeDeps, details),
    importExternalPath: (path) => importExternalPath(path, externalDeps),
    classifyPaths,
    importExtension: async (item) => offerPackageSettings(item, "extension"),
    importSkin: async (item) => offerPackageSettings(item, "skin"),
    unsupportedDrop: (item) => {
      showToast({
        message: t("workspace.welcome.drop.unsupported", { name: dropName(item) }),
        level: "warning",
      });
    },
    importExternalChart: openExternalChartFile,
    chooseRpeImport: () => chooseRpeFolderMigration(rpeDeps),
    choosePeImport: () => choosePeFolderMigration(rpeDeps),
    chooseExternalImport: () => chooseExternalChartImport(externalDeps),
    openProject: async (id) => {
      return deps.guardReplace(() => openDocumentRecordById(id));
    },
    openImported,
    importFile,
    importFiles: (files) =>
      importBrowserChartFiles(files, {
        reportError: deps.reportError,
        refresh: refreshHome,
      }),
    exportProject,
    reportError: deps.reportError,
    changed: (project: DocumentSummary) => {
      const current = deps.getDocumentRecord();
      if (current?.id === project.id) {
        deps.setDocumentRecord({ ...current, ...project });
      }
    },
  });
  projectHome = home;
  return home;
}
