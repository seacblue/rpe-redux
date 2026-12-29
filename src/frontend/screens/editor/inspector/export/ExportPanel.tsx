/** Non-modal export controls for the editor Inspector. */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  createChartExport,
  createChartTextExport,
  projectChartForExportTarget,
  chartExportWarningsAsync,
  type ChartExportFormat,
  type ChartExportTarget,
  type ExportWarning,
} from "../../../../../core/global/document/export.ts";
import {
  useEditorRuntime,
  useEditorRuntimeValue,
  type EditorRuntime,
} from "../../workspace/runtime/composition/EditorRuntime.tsx";
import type { EditorSession } from "../../../../../core/edit/session/session.ts";
import { currentDocumentStore } from "../../../../platform/documentStoreHandle.ts";
import { download } from "../../../../platform/download.ts";
import { showToast } from "../../../../../design/patterns/ToastHost.tsx";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";
import { InspectorPage } from "../../../../chrome/inspectorPage/InspectorPage.tsx";

interface LoadedExportWarnings {
  key: string;
  warnings: readonly ExportWarning[];
}

const NO_EXPORT_WARNINGS: readonly ExportWarning[] = Object.freeze([]);
const exportSessionIds = new WeakMap<EditorSession, number>();
let nextExportSessionId = 1;

/** Stable identity for one replaceable editor session and its content revision. */
function exportSessionKey(session: EditorSession): string {
  let id = exportSessionIds.get(session);
  if (id === undefined) {
    id = nextExportSessionId++;
    exportSessionIds.set(session, id);
  }
  return `${id}:${session.contentRevision}`;
}

/** Subscribe to content revisions only, ignoring selection-only publications. */
function useExportSessionKey(runtime: EditorRuntime | null): string {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!runtime) {
        return () => {};
      }
      let session = runtime.getSession();
      session.addEventListener("change", onStoreChange);
      const unsubscribeRuntime = runtime.providers.session.subscribe(() => {
        const next = runtime.getSession();
        if (next !== session) {
          session.removeEventListener("change", onStoreChange);
          session = next;
          session.addEventListener("change", onStoreChange);
        }
        onStoreChange();
      });
      return () => {
        unsubscribeRuntime();
        session.removeEventListener("change", onStoreChange);
      };
    },
    [runtime],
  );
  const getSnapshot = useCallback(
    () => (runtime ? exportSessionKey(runtime.getSession()) : ""),
    [runtime],
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => "");
}

/** Export controls intentionally keep loss information inline instead of opening a modal. */
export function ExportPanel() {
  const runtime = useEditorRuntime();
  // Inspector panes stay mounted while hidden. Do not scan the chart until the pane is shown.
  const active = useEditorRuntimeValue((current) => current.ui.activeInspector, "") === "export";
  const { t } = useTranslation();
  const [format, setFormat] = useState<ChartExportFormat>("pez");
  const [target, setTarget] = useState<ChartExportTarget>("phira");
  const [busy, setBusy] = useState(false);
  const sessionKey = useExportSessionKey(runtime);
  const session = runtime?.getSession();
  const chartName = runtime?.providers.document.currentChartName() ?? "";
  const effectiveTarget = format === "pez" ? target : "phira";
  const requestKey =
    active && format === "pez" && session ? `${sessionKey}|${chartName}|${effectiveTarget}` : "";
  const [warningResult, setWarningResult] = useState<LoadedExportWarnings | null>(null);
  useEffect(() => {
    if (!runtime || !requestKey) {
      return undefined;
    }
    const controller = new AbortController();
    const currentSession = runtime.getSession();
    const chartDocument = currentSession.chartDocument;
    const resolvedKey = requestKey;
    void (async () => {
      try {
        const chart = chartDocument
          ? await chartDocument.materializeAll({
              signal: controller.signal,
              onProgress: () => {},
            })
          : currentSession.chart;
        const warnings = await chartExportWarningsAsync(chart, chartName, "pez", effectiveTarget, {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setWarningResult({ key: resolvedKey, warnings });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("Export warning inspection failed", error);
          setWarningResult({ key: resolvedKey, warnings: NO_EXPORT_WARNINGS });
        }
      }
    })();
    return () => controller.abort();
  }, [chartName, effectiveTarget, requestKey, runtime]);
  if (!runtime || !active) {
    return null;
  }
  const targetLabel =
    effectiveTarget === "phira-pro"
      ? t("editor.dialogs.exportDialog.targetPhiraPro")
      : t("editor.dialogs.exportDialog.targetPhira");
  const warnings =
    requestKey && warningResult?.key === requestKey ? warningResult.warnings : NO_EXPORT_WARNINGS;
  const warningPending = requestKey !== "" && warningResult?.key !== requestKey;
  const run = async () => {
    setBusy(true);
    try {
      const assets = runtime.providers.document.currentAssets();
      const chart = runtime.getSession().chart;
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
    <InspectorPage
      className="redux-export-panel"
      contentClassName="redux-export-content"
      footer={
        <FooterBar className="redux-export-actions">
          <FooterActions>
            <Button variant="solid" onClick={() => void run()} disabled={busy}>
              {t("editor.dialogs.exportDialog.export")}
            </Button>
          </FooterActions>
        </FooterBar>
      }
    >
      <div className="redux-export-body" aria-busy={warningPending}>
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
    </InspectorPage>
  );
}
