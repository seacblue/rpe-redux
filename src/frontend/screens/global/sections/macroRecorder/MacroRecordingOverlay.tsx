/**
 * Keeps a small stop control visible after the script inspector collapses for
 * macro recording. The overlay owns no chart edits; the core recorder captures
 * the active session and the script editor receives the completed step list.
 */
import { createPortal } from "react-dom";
import { useEffect, useSyncExternalStore } from "react";
import {
  bindMacroRecorderSession,
  getMacroRecorderSnapshot,
  stopMacroRecording,
  subscribeMacroRecorder,
} from "../../../../../core/edit/session/macroRecorder.ts";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { showToast } from "../../../../../design/patterns/ToastHost.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { useEditorSession } from "../../../editor/workspace/runtime/providers/SessionProvider.tsx";
import { insertMacroIntoActiveScript } from "../../../editor/inspector/scripts/macroScriptBridge.ts";

/** Render the persistent stop affordance while a macro is recording. */
export function MacroRecordingOverlay() {
  const { t } = useTranslation();
  const sessionRuntime = useEditorSession();
  const session = useSyncExternalStore(
    sessionRuntime.subscribe,
    () => sessionRuntime.current,
    () => sessionRuntime.current,
  );
  const snapshot = useSyncExternalStore(
    subscribeMacroRecorder,
    getMacroRecorderSnapshot,
    getMacroRecorderSnapshot,
  );

  useEffect(() => {
    const documentKey =
      typeof session.chart.META?.id === "string" && session.chart.META.id.trim()
        ? session.chart.META.id.trim()
        : undefined;
    bindMacroRecorderSession(session, documentKey);
  }, [session]);

  if (!snapshot.recording || typeof document === "undefined") {
    return null;
  }

  const finishRecording = async () => {
    stopMacroRecording();
    const result = await insertMacroIntoActiveScript({
      steps: getMacroRecorderSnapshot().steps,
    });
    const skipped = result.skippedCount ?? 0;
    if (!result.ok) {
      showToast({
        message: result.reason?.includes("cursor")
          ? t("editorPanels.macroRecorder.noTarget" as never)
          : skipped > 0
            ? t("editorPanels.macroRecorder.emptyConversionSkipped" as never, { skipped })
            : t("editorPanels.macroRecorder.emptyConversion" as never),
        level: "warning",
      });
      return;
    }
    const inserted = result.insertedCount ?? 0;
    showToast({
      message:
        skipped > 0
          ? t("editorPanels.macroRecorder.completedSkipped" as never, {
              inserted,
              skipped,
            })
          : t("editorPanels.macroRecorder.completed" as never, { inserted }),
      level: skipped > 0 ? "warning" : "success",
    });
  };

  return createPortal(
    <div className="redux-macro-recording-overlay" role="status" data-macro-recording="true">
      <span className="redux-macro-recording-dot" aria-hidden="true" />
      <span>{t("editorPanels.macroRecorder.overlay" as never)}</span>
      <IconButton
        icon="close"
        size="small"
        variant="danger"
        label={t("editorPanels.macroRecorder.stop")}
        onClick={() => {
          void finishRecording();
        }}
      />
    </div>,
    document.body,
  );
}
