/**
 * The chart-loading overlay: progress and stage text, or the error that stopped
 * the load. It subscribes to the core loading snapshot; the document lifecycle
 * decides when a load starts and ends.
 *
 * The overlay reports no transfer size or rate: a chart usually opens from local
 * disk, so Resource Timing bytes would describe the same machine reading its own
 * files. Network transfer belongs to the startup splash, not to this surface.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { loadingProgress } from "../../../../../../core/global/document/loading.ts";
import { Button } from "../../../../../../design/components/button/Button.tsx";
import { Modal } from "../../../../../../design/components/modal/Modal.tsx";
import { Progress } from "../../../../../../design/components/progress/Progress.tsx";
import { useTranslation } from "../../../../../../i18n/react.ts";
import {
  editorEntranceSettled,
  subscribeToEditorEntrance,
} from "../../../../../app/editorEntrance.ts";

/** Shortest time a completed load stays up, so the bar is seen landing. */
const COMPLETION_FLOOR_MS = 220;
/** Longest the card waits for the workspace to finish taking the screen. */
const COMPLETION_CAP_MS = 1_500;

/**
 * The chart-loading modal.
 *
 * A persistent modal instance rather than a queued request, because an import
 * may still enqueue a resource choice while its progress is visible.
 */
export function ChartLoading() {
  const { t } = useTranslation();
  const state = useSyncExternalStore(loadingProgress.subscribe, loadingProgress.getSnapshot);
  const settled = useSyncExternalStore(subscribeToEditorEntrance, editorEntranceSettled);
  const shown = state;
  const id = state?.id;
  const status = state?.status;
  /** When this load reported complete; the card's floor and cap run from here. */
  const completed = useRef<{ id: number; at: number } | null>(null);
  useEffect(() => {
    if (status === "complete" && id !== undefined) {
      if (completed.current?.id !== id) {
        completed.current = { id, at: performance.now() };
      }
      return;
    }
    completed.current = null;
  }, [id, status]);
  useEffect(() => {
    if (status !== "complete" || id === undefined) {
      return undefined;
    }
    const start = completed.current;
    if (!start || start.id !== id) {
      return undefined;
    }
    const dismiss = () => {
      const current = loadingProgress.getSnapshot();
      if (current?.id === id && current.status === "complete") {
        loadingProgress.dismiss();
      }
    };
    // The card leaves once the workspace entrance has finished and the bar has
    // been seen landing; the cap covers a theme whose entrance never reports.
    const elapsed = performance.now() - start.at;
    const remaining = settled ? COMPLETION_FLOOR_MS - elapsed : COMPLETION_CAP_MS - elapsed;
    const timer = window.setTimeout(dismiss, Math.max(0, remaining));
    return () => window.clearTimeout(timer);
  }, [id, status, settled]);
  const failed = shown?.status === "error";
  return (
    <Modal
      open={Boolean(state)}
      instanceKey={id === undefined ? undefined : String(id)}
      onClose={() => loadingProgress.dismiss()}
      label={t(shown?.status === "error" ? "workspace.loading.failed" : "workspace.loading.title")}
      closeButton={failed}
      className="redux-chart-loading"
      onCancel={(event) => {
        if (!failed) {
          event.preventDefault();
        }
      }}
      actions={
        failed ? (
          <Button type="button" variant="outlined" onClick={() => loadingProgress.dismiss()}>
            {t("common.action.close")}
          </Button>
        ) : undefined
      }
    >
      <div role="status" data-state={shown?.status}>
        {/* A failed load is a message box: the stage that failed is not a heading
            for the error, so the body only reports the problem. */}
        {!failed && (
          <p className="redux-loading-stage" aria-live="polite">
            {t(`workspace.loading.${shown?.stage ?? "read"}`)}...
            {shown && shown.total > 0 ? ` ${shown.completed}/${shown.total}` : ""}
          </p>
        )}
        {/* A failed load keeps the modal focused on the error, without a
          progress bar and percentage beside it. */}
        {failed ? (
          <div className="redux-loading-error" role="alert">
            <p className="redux-loading-error-message">{shown.error}</p>
            {shown.errorSolution && (
              <p className="redux-loading-error-solution">
                <span className="redux-loading-error-label">
                  {t("workspace.loading.solution")}:
                </span>{" "}
                {shown.errorSolution}
              </p>
            )}
            {shown.errorCode && (
              <p className="redux-loading-error-code">
                ({t("workspace.loading.errorCode")}: {shown.errorCode})
              </p>
            )}
          </div>
        ) : (
          <>
            <Progress
              max={100}
              value={shown?.percent ?? 0}
              label={t("workspace.loading.progress")}
              valueText={`${Math.floor(shown?.percent ?? 0)}%`}
            />
            <p className="redux-loading-percent">{Math.floor(shown?.percent ?? 0)}%</p>
          </>
        )}
      </div>
    </Modal>
  );
}
