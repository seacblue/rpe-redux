/**
 * PhiEditer installation import for the welcome screen.
 *
 * A dropped PhiEditer root is reviewed row by row: its Settings.txt preferences
 * become editable settings and its Settings.txt chart index becomes the chart
 * list. Each selected PEC chart is converted with the same external-format
 * converter as a standalone PEC file, then paired with the song and cover the
 * index names before the project import.
 */
import { applyRpeMigrationPlan } from "../../../core/migration/apply.ts";
import {
  filterRpeMigrationPlan,
  type RpeFolderScan,
  type RpeImportSelection,
  type RpeMigrationPlan,
} from "../../../core/migration/rpe.ts";
import {
  createPeMigrationPlan,
  peChartMediaNames,
  type PeChart,
  type PeFolderScan,
} from "../../../core/migration/pe.ts";
import { parseExternalChartText } from "../../../core/global/chart/formats/external.ts";
import type { AssetMap } from "../../../core/global/document/types.ts";
import { importChartToDocumentStore } from "../../../core/global/documentStore/import.ts";
import {
  catalogIdFor,
  rememberCatalogPath,
} from "../../../core/global/documentStore/documentCatalog.ts";
import { localService } from "../../../core/global/documentStore/service.ts";
import { isDesktop } from "../../../core/platform/environment.ts";
import { startLongTask } from "../../../core/state/longTasks.ts";
import { t } from "../../../i18n/index.ts";
import { showToast } from "../../../design/patterns/ToastHost.tsx";
import { showImportReport } from "../../overlays/modals/importReportPrompt.ts";
import { recordImportReport, type ImportIssue, type ImportReport } from "./importReport.ts";
import { readPickedBytes } from "../../platform/desktop/externalChart.ts";
import { choosePeFolder, readPeFolder } from "../../platform/desktop/peFolder.ts";
import { requestRpeImportReview } from "./rpeImportReview.ts";
import type { RpeImportDeps } from "./rpeImport.ts";
import { importWriteProgress, throwIfAborted } from "./importProgress.ts";
import { ImportTaskScheduler } from "./importTaskScheduler.ts";
import { errorMessage } from "../../../core/utils/errors.ts";

/** Counts reported after one confirmed PhiEditer import. */
export interface PeImportSummary {
  readonly charts: number;
  readonly settings: number;
  readonly warnings: number;
  readonly projectIds: readonly string[];
}

/** Read one chart file as text through the native reader. */
async function readChartText(path: string): Promise<string> {
  const bytes = await readPickedBytes(path);
  return new TextDecoder("utf-8").decode(bytes);
}

/**
 * Build the review scan for one PhiEditer folder.
 *
 * The settings text is already converted into the plan, so the review shows the
 * same setting rows as an RPE migration without re-parsing the sidecar.
 */
function reviewScan(scan: PeFolderScan): RpeFolderScan {
  return {
    root: scan.root,
    installation: true,
    source: "phiediter",
    settingsText: null,
    hotkeysText: null,
    uiText: null,
    charts: scan.charts,
    warnings: scan.warnings,
  };
}

/** Import one converted chart with its media, and return its project id. */
async function importPeChart(
  chart: PeChart,
  group: string,
  assets: AssetMap,
  onProgress?: (value: number) => void,
  signal?: AbortSignal,
): Promise<{ projectId: string; warnings: readonly string[] }> {
  throwIfAborted(signal);
  const text = await readChartText(chart.path);
  throwIfAborted(signal);
  onProgress?.(0.2);
  const { song: songName, picture: pictureName } = peChartMediaNames(chart);
  const converted = parseExternalChartText(text, {
    name: chart.name,
    composer: chart.composer,
    charter: chart.charter,
    level: chart.group,
    song: songName,
    background: pictureName,
  });
  if (!converted) {
    throw new Error(`PhiEditer chart could not be converted: ${chart.chart || chart.folder}`);
  }
  onProgress?.(0.45);
  // The converter keeps the metadata it was given; the asset names only become
  // references when the importer actually stages those bytes.
  converted.chart.META.song = songName && assets.has(songName) ? songName : "";
  converted.chart.META.background = pictureName && assets.has(pictureName) ? pictureName : "";
  const found = await localService();
  if (!found) {
    throw new Error(t("editor.app.error.documentStoreDown"));
  }
  const existing = catalogIdFor(chart.path);
  const result = await importChartToDocumentStore({
    documentStore: found.project,
    ...(existing ? { projectId: existing } : {}),
    chart: converted.chart,
    name: chart.name,
    group,
    assets,
    signal,
    onProgress: (value) => onProgress?.(importWriteProgress(value)),
  });
  onProgress?.(1);
  return { projectId: result.projectId, warnings: converted.warnings };
}

/** Import the selected charts and apply the selected PhiEditer preferences. */
async function migratePeScan(
  scan: PeFolderScan,
  deps: RpeImportDeps,
  selection: RpeImportSelection,
): Promise<readonly string[]> {
  const plan: RpeMigrationPlan = createPeMigrationPlan(scan.settingsText);
  const approved = filterRpeMigrationPlan(plan, selection);
  const selected = new Set(selection.chartPaths);
  const charts = scan.charts.filter((chart) => selected.has(chart.path));
  const applied = applyRpeMigrationPlan(approved);
  const batchIssues: ImportIssue[] = [
    ...scan.warnings.map((detail) => ({ scope: "", detail })),
    ...applied.warnings.map((detail) => ({ scope: "", detail })),
  ];
  const issues: ImportIssue[] = [...batchIssues];
  const chartReports: ImportReport[] = [];
  const projectIds = new Array<string | undefined>(charts.length);
  const scheduler = new ImportTaskScheduler(charts.map((chart) => chart.estimatedBytes));
  const taskRuns = charts.map(
    (chart, index) =>
      new Promise<void>((resolve) => {
        try {
          startLongTask({
            label: "workspace.welcome.import.chartTask",
            detail: chart.name,
            stage: t("workspace.welcome.rpe.importingChart", { name: chart.name }),
            async run({ report, signal }) {
              const stage = t("workspace.welcome.rpe.importingChart", { name: chart.name });
              const assets = new Map<string, Uint8Array>();
              try {
                report(stage, 0);
                await scheduler.acquire(index, signal);
                report(stage, 0);
                const { song: songName, picture: pictureName } = peChartMediaNames(chart);
                if (chart.songPath && songName) {
                  assets.set(songName, await readPickedBytes(chart.songPath));
                  throwIfAborted(signal);
                }
                if (chart.picturePath && pictureName) {
                  assets.set(pictureName, await readPickedBytes(chart.picturePath));
                  throwIfAborted(signal);
                }
                report(stage, 0.15);
                const imported = await importPeChart(
                  chart,
                  "PhiEditer",
                  assets,
                  (value) => {
                    throwIfAborted(signal);
                    report(stage, value);
                  },
                  signal,
                );
                projectIds[index] = imported.projectId;
                rememberCatalogPath(chart.path, imported.projectId);
                if (imported.warnings.length) {
                  const chartIssues: ImportIssue[] = imported.warnings.map((detail) => ({
                    scope: chart.name,
                    detail,
                  }));
                  const issueReport: ImportReport = {
                    projectId: imported.projectId,
                    title: chart.name,
                    source: t("workspace.welcome.pe.title"),
                    issues: chartIssues,
                  };
                  recordImportReport(issueReport);
                  chartReports.push(issueReport);
                  issues.push(...chartIssues);
                }
                report("", 1);
                try {
                  void deps.refresh().catch((error) => deps.reportError(error));
                } catch (error) {
                  deps.reportError(error);
                }
              } catch (error) {
                if (!signal.aborted) {
                  issues.push({
                    scope: chart.name,
                    detail: errorMessage(error),
                  });
                }
                throw error;
              } finally {
                assets.clear();
                scheduler.release(index);
                resolve();
              }
            },
          });
        } catch (error) {
          issues.push({
            scope: chart.name,
            detail: errorMessage(error),
          });
          resolve();
        }
      }),
  );
  await Promise.all(taskRuns);
  const importedProjectIds = projectIds.filter((id): id is string => id !== undefined);
  const source = t("workspace.welcome.pe.title");
  const reportAction = issues.length
    ? [
        {
          label: t("workspace.welcome.importReport.action"),
          onSelect: () =>
            showImportReport(source, [
              ...chartReports,
              ...(batchIssues.length
                ? [
                    {
                      projectId: "__batch__",
                      title: source,
                      source,
                      issues: batchIssues,
                    },
                  ]
                : []),
            ]),
        },
      ]
    : [];
  showToast({
    message: t("workspace.welcome.rpe.done", {
      charts: importedProjectIds.length,
      settings: applied.settings,
      shortcuts: 0,
      warnings: issues.length,
    }),
    level: issues.length ? "warning" : "success",
    ...(reportAction.length ? { actions: reportAction } : {}),
  });
  return Object.freeze(importedProjectIds);
}

/**
 * Read one dropped PhiEditer installation, review it, and import what was kept.
 *
 * A drop already carries the classification details; the folder picker reads
 * them on demand. Null means the path is not a usable PhiEditer root, while an
 * empty list means the review was declined or nothing was selected.
 */
export async function importPeFolder(
  path: string,
  deps: RpeImportDeps,
  details?: PeFolderScan,
): Promise<readonly string[] | null> {
  if (!isDesktop()) {
    showToast({ message: t("workspace.welcome.pe.desktopOnly"), level: "warning" });
    return null;
  }
  let scan: PeFolderScan;
  if (details) {
    scan = details;
  } else {
    try {
      scan = await readPeFolder(path);
    } catch {
      return null;
    }
  }
  if (!scan.installation && !scan.charts.length) {
    return null;
  }
  const plan = createPeMigrationPlan(scan.settingsText);
  const selection = await requestRpeImportReview(reviewScan(scan), plan);
  if (!selection) {
    return [];
  }
  return migratePeScan(scan, deps, selection);
}

/** Ask for a PhiEditer root and import it; false when cancelled or unreadable. */
export async function choosePeImport(deps: RpeImportDeps): Promise<boolean> {
  if (!isDesktop()) {
    showToast({ message: t("workspace.welcome.pe.desktopOnly"), level: "warning" });
    return false;
  }
  const path = await choosePeFolder();
  if (!path) {
    return false;
  }
  const ids = await importPeFolder(path, deps);
  if (ids === null) {
    showToast({ message: t("workspace.welcome.pe.notFound"), level: "warning" });
    return false;
  }
  return ids.length > 0;
}
