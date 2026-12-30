/** Prepares one editor candidate, including the current-format conversion gate. */
import { BUILD_APP_VERSION } from "../../../../../../core/platform/buildInfo.ts";
import {
  convertChartToCurrentVersion,
  detectChartCompatibility,
} from "../../../../../../core/global/chart/compatibility.ts";
import { CURRENT_RPE_VERSION, type Chart } from "../../../../../../core/global/chart/chart.ts";
import {
  chartHasLegacyNoiseLines,
  migrateLegacyNoiseLines,
} from "../../../../../../core/global/chart/noise/legacyNoiseMigration.ts";
import type { LoadTask } from "../../../../../../core/global/document/loading.ts";
import type { EditorCandidate } from "../../../../../../core/global/document/types.ts";
import { t } from "../../../../../../i18n/index.ts";
import type { PreparedEditorCandidate } from "./queuedCandidateLoader.ts";

/** Minimal confirmation surface needed by candidate preparation. */
export type CandidateConfirm = (options: {
  title: string;
  description: string;
  detail?: string;
  label: string;
  cancelLabel: string;
}) => Promise<boolean>;

/** Shift a saved line selection after migration removed lines before or at it. */
function remapProjectViewState(
  project: EditorCandidate["project"],
  removedLines: readonly number[],
): EditorCandidate["project"] {
  const lineIndex = project?.viewState?.lineIndex;
  if (!project || typeof lineIndex !== "number" || !removedLines.length) {
    return project;
  }
  const removedBefore = removedLines.filter((index) => index < lineIndex).length;
  const nextIndex = Math.max(0, lineIndex - removedBefore);
  return nextIndex === lineIndex
    ? project
    : { ...project, viewState: { ...project.viewState, lineIndex: nextIndex } };
}

/**
 * Prepare a candidate for the editor.
 *
 * Older chart layouts still ask for conversion confirmation. Legacy noise
 * lines migrate automatically and atomically: a streamed document is
 * materialized only when it contains the marker, converted once, and replaced
 * by its plain migrated chart so no runtime sees the old representation.
 */
export async function prepareEditorCandidate(
  candidate: EditorCandidate,
  requestConfirm: CandidateConfirm,
  task?: LoadTask,
): Promise<PreparedEditorCandidate | null> {
  const report = detectChartCompatibility(candidate.chart);
  const needsNoiseMigration =
    candidate.chartDocument?.hasLegacyNoiseLines === true ||
    (!candidate.chartDocument && chartHasLegacyNoiseLines(candidate.chart));
  const materialize = async (): Promise<Chart> => {
    if (!candidate.chartDocument) {
      return candidate.chart as Chart;
    }
    // A streamed candidate's facade contains placeholders and still owns the
    // old header. Conversion must operate on the complete chart, then the
    // session must use that plain snapshot instead of reinstalling the facade.
    return candidate.chartDocument.materializeAll({
      onProgress: ({ completedLines, totalLines }) =>
        task?.update("parse", completedLines, totalLines),
    });
  };
  let chart: Chart | undefined;
  let converted = false;
  let removedLines: readonly number[] = [];

  if (report.requiresConversion) {
    const confirmed = await requestConfirm({
      title: t("workspace.document.compatibility.title"),
      description:
        report.rpeVersion === null
          ? t("workspace.document.compatibility.descriptionUnknown")
          : t("workspace.document.compatibility.description", { version: report.rpeVersion }),
      detail: report.missingLineFields
        ? t("workspace.document.compatibility.detail", {
            version: CURRENT_RPE_VERSION,
            count: report.missingLineFields,
          })
        : undefined,
      label: t("workspace.document.compatibility.convert"),
      cancelLabel: t("workspace.document.compatibility.cancel"),
    });
    if (!confirmed) {
      return null;
    }
    const source = await materialize();
    const conversionReport = candidate.chartDocument ? detectChartCompatibility(source) : report;
    const conversion = convertChartToCurrentVersion(source, conversionReport, (completed, total) =>
      task?.update("parse", completed, total),
    );
    if (!conversion) {
      return null;
    }
    chart = conversion.chart;
    converted = conversion.converted;
  } else if (report.reduxVersionStatus === "newer") {
    const confirmed = await requestConfirm({
      title: t("workspace.document.compatibility.newerTitle"),
      description: t("workspace.document.compatibility.newerDescription", {
        version: report.reduxVersion ?? "",
        current: BUILD_APP_VERSION,
      }),
      label: t("workspace.document.compatibility.openAnyway"),
      cancelLabel: t("workspace.document.compatibility.cancel"),
    });
    if (!confirmed) {
      return null;
    }
  }

  if (needsNoiseMigration || (chart !== undefined && chartHasLegacyNoiseLines(chart))) {
    const source = chart ?? (await materialize());
    let migration;
    try {
      migration = migrateLegacyNoiseLines(source, {
        onProgress: (completed, total) => task?.update("parse", completed, total),
      });
    } catch (error) {
      candidate.disposeDocument?.();
      throw error;
    }
    chart = migration.chart;
    removedLines = migration.removedLines;
    converted = converted || migration.migratedLines.length > 0;
  }

  if (!converted) {
    return candidate;
  }
  const nextChart = chart ?? (candidate.chart as Chart);
  const project = remapProjectViewState(candidate.project, removedLines);
  if (!candidate.chartDocument) {
    return {
      ...candidate,
      ...(project === candidate.project ? {} : { project }),
      chart: nextChart,
      revisionSeed: undefined,
      converted: true,
    };
  }
  candidate.disposeDocument?.();
  const {
    chartDocument: _chartDocument,
    disposeDocument: _disposeDocument,
    ...plainCandidate
  } = candidate;
  return {
    ...plainCandidate,
    ...(project === plainCandidate.project ? {} : { project }),
    chart: nextChart,
    revisionSeed: undefined,
    converted: true,
  };
}
