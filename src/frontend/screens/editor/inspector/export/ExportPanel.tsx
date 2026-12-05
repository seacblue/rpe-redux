/** Non-modal export controls for the editor Inspector. */
import { useState } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  createChartExport,
  createChartTextExport,
  projectChartForExportTarget,
  chartExportWarnings,
  type ChartExportFormat,
  type ChartExportTarget,
} from "../../../../../core/global/document/export.ts";
import { useEditorRuntime } from "../../workspace/runtime/composition/EditorRuntime.tsx";
import { currentDocumentStore } from "../../../../platform/documentStoreHandle.ts";
import { download } from "../../../../platform/download.ts";
import { showToast } from "../../../../../design/patterns/ToastHost.tsx";

/** Export controls intentionally keep loss information inline instead of opening a modal. */
export function ExportPanel() {
  const { t } = useTranslation();
  const runtime = useEditorRuntime();
  const [format, setFormat] = useState<ChartExportFormat>("pez");
  const [target, setTarget] = useState<ChartExportTarget>("phira");
  const [busy, setBusy] = useState(false);
  if (!runtime) {
    return null;
  }
  const chart = runtime.getSession().chart;
  const chartName = runtime.providers.document.currentChartName();
  const effectiveTarget = format === "pez" ? target : "phira";
  const targetLabel =
    effectiveTarget === "phira-pro"
      ? t("editor.dialogs.exportDialog.targetPhiraPro")
      : t("editor.dialogs.exportDialog.targetPhira");
  const warnings =
    format === "pez" ? chartExportWarnings(chart, chartName, format, effectiveTarget) : [];
  const run = async () => {
    setBusy(true);
    try {
      const assets = runtime.providers.document.currentAssets();
      const projected = projectChartForExportTarget(chart, chartName, effectiveTarget);
      if (format === "pez") {
        const store = currentDocumentStore();
        if (store) {
          const result = await store.export(projected, assets, {
            format: "pez",
            name: `${chartName}.pez`,
          });
          if (result?.path) {
            showToast({
              message: t("editor.app.status.exported", { name: result.path }),
              level: "success",
            });
          }
          return;
        }
        const result = createChartExport(projected, assets, chartName, {
          target: effectiveTarget,
          name: chartName,
        });
        download(result.blob, result.name);
        return;
      }
      const result = createChartTextExport(projected, chartName, format, {
        target: effectiveTarget,
        name: chartName,
      });
      const store = currentDocumentStore();
      if (store) {
        await store.exportText(result.text, {
          name: result.name,
          extension: format === "official" ? "json" : "pec",
          filter: t(
            format === "official" ? "system.document.officialFilter" : "system.document.pecFilter",
          ),
        });
      } else {
        download(new Blob([result.text], { type: result.mime }), result.name);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="redux-export-panel">
      <div className="redux-export-scroll">
        <div className="redux-export-options">
          <FieldRow
            layout="inline"
            density="compact"
            label={t("editor.dialogs.exportDialog.format")}
            control={(id) => (
              <Select
                id={id}
                value={format}
                onChange={(event) => setFormat(event.target.value as ChartExportFormat)}
              >
                <option value="pez">{t("editor.dialogs.exportDialog.formatPez")}</option>
                <option value="pec">{t("editor.dialogs.exportDialog.formatPec")}</option>
                <option value="official">{t("editor.dialogs.exportDialog.formatOfficial")}</option>
              </Select>
            )}
          />
          {format === "pez" && (
            <FieldRow
              layout="inline"
              density="compact"
              label={t("editor.dialogs.exportDialog.target")}
              control={(id) => (
                <Select
                  id={id}
                  value={target}
                  onChange={(event) => setTarget(event.target.value as ChartExportTarget)}
                >
                  <option value="phira">{t("editor.dialogs.exportDialog.targetPhira")}</option>
                  <option value="phira-pro">
                    {t("editor.dialogs.exportDialog.targetPhiraPro")}
                  </option>
                </Select>
              )}
            />
          )}
        </div>
        {warnings.length > 0 && (
          <p className="redux-export-warning" role="status">
            {t("editor.dialogs.exportDialog.lossWarningInline", {
              target: targetLabel,
              count: warnings.length,
            })}
          </p>
        )}
      </div>
      <div className="redux-export-actions redux-footer-bar">
        <div className="redux-footer-actions">
          <Button variant="solid" onClick={() => void run()} disabled={busy}>
            {t("editor.dialogs.exportDialog.export")}
          </Button>
        </div>
      </div>
    </div>
  );
}
