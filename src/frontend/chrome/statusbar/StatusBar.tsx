/**
 * The bottom status bar.
 *
 * It shows the always-open chart-info readouts at the leading edge and the
 * build version plus feedback link at the trailing edge. Chart readouts are
 * published by `chartInfoPresenter.ts`, so the bar only lays them out.
 */
import { useSyncExternalStore } from "react";
import { Button } from "../../../design/components/button/Button.tsx";
import { showToast } from "../../../design/patterns/ToastHost.tsx";
import { useTranslation } from "../../../i18n/react.ts";
import {
  BUILD_APP_BUILD_TIME,
  BUILD_APP_VERSION,
  formatBuildTime,
} from "../../../core/platform/buildInfo.ts";
import { isWebHost } from "../../../core/platform/environment.ts";
import { HELP_SURVEY_URL } from "../../../core/platform/desktop/helpLinks.ts";
import { openExternalUrl } from "../../../core/platform/desktop/openExternal.ts";
import { ChartInfoView } from "./ChartInfoView.tsx";
import { getChartInfoRows, subscribeChartInfoRows } from "./chartInfoPresenter.ts";
import { errorMessage } from "../../../core/utils/errors.ts";
import { useThemeUi } from "../../app/useThemeUi.ts";
import { ThemeUiNodeView, type ThemeUiItem } from "../../platform/themeUi.tsx";
import { ThemeRegion } from "../../platform/ThemeRegion.tsx";
import { ThemeRegionComposer } from "../../platform/ThemeRegionComposer.tsx";

/** Bottom status bar showing chart-info rows and the feedback link; modes may hide it. */
export function StatusBar({ hidden = false }: { hidden?: boolean }) {
  const { t } = useTranslation();
  const themeUi = useThemeUi();
  const chartInfoRows = useSyncExternalStore(
    subscribeChartInfoRows,
    getChartInfoRows,
    getChartInfoRows,
  );
  const feedbackLabel = t("chrome.statusBar.bugReport");
  const buildTime = isWebHost() ? formatBuildTime(BUILD_APP_BUILD_TIME) : "";
  const versionLabel = buildTime ? `${BUILD_APP_VERSION} - ${buildTime}` : BUILD_APP_VERSION;
  const infoTemplate = themeUi.slots["statusbar.info"];
  const actionsTemplate = themeUi.slots["statusbar.actions"];
  const openFeedback = () => {
    void openExternalUrl(HELP_SURVEY_URL).catch((reason: unknown) => {
      showToast({
        message: t("settings.action.openLinkFailed", {
          message: errorMessage(reason),
        }),
        level: "error",
        source: feedbackLabel,
      });
    });
  };
  const chartItems: ThemeUiItem[] = chartInfoRows.flatMap((row, rowIndex) =>
    row.items.map((item) => ({
      id: `chart:${rowIndex}:${item.key}`,
      label: item.text,
    })),
  );
  const footerItems: ThemeUiItem[] = [
    { id: "status:version", label: versionLabel },
    { id: "status:feedback", label: feedbackLabel, onActivate: openFeedback },
  ];
  const infoNode = (
    <div id="chart-info" className="chart-info">
      {infoTemplate ? (
        <ThemeUiNodeView
          tree={infoTemplate}
          bindings={{ statusItems: chartItems, expanded: true }}
        />
      ) : (
        <ChartInfoView rows={chartInfoRows} />
      )}
    </div>
  );
  const actionsNode = (
    <div className="status-bar-actions">
      {actionsTemplate ? (
        <ThemeUiNodeView
          tree={actionsTemplate}
          bindings={{ statusItems: footerItems, expanded: true }}
        />
      ) : (
        <>
          <span className="status-bar-version">{versionLabel}</span>
          <Button className="status-bar-bug-report" variant="ghost" onClick={openFeedback}>
            {feedbackLabel}
          </Button>
        </>
      )}
    </div>
  );

  return (
    <footer hidden={hidden}>
      <ThemeRegionComposer
        region="statusbar"
        parts={{ info: infoNode, actions: actionsNode }}
        critical={["info", "actions"]}
        fallback={
          <>
            {infoNode}
            {actionsNode}
          </>
        }
      />
      <ThemeRegion region="statusbar" />
    </footer>
  );
}
