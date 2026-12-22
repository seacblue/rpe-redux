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
import { useTranslation } from "../../../../../i18n/react.ts";
import { useEditorRuntime } from "../../../editor/workspace/runtime/composition/EditorRuntime.tsx";
import { insertMacroIntoActiveScript } from "../../../editor/inspector/scripts/macroScriptBridge.ts";

/** Render the persistent stop affordance while a macro is recording. */
export function MacroRecordingOverlay() {
  const { t } = useTranslation();
  const runtime = useEditorRuntime();
  const snapshot = useSyncExternalStore(
    subscribeMacroRecorder,
    getMacroRecorderSnapshot,
    getMacroRecorderSnapshot,
  );

  useEffect(() => {
    if (!runtime) {
      return undefined;
    }
    const session = runtime.getSession();
    const documentKey =
      typeof session.chart.META?.id === "string" && session.chart.META.id.trim()
        ? session.chart.META.id.trim()
        : undefined;
    bindMacroRecorderSession(session, documentKey);
  }, [runtime]);

  if (!snapshot.recording || typeof document === "undefined") {
    return null;
  }

  const finishRecording = () => {
    stopMacroRecording();
    void insertMacroIntoActiveScript({ steps: getMacroRecorderSnapshot().steps });
  };

  return createPortal(
    <div className="redux-macro-recording-overlay" role="status" data-macro-recording="true">
      <span className="redux-macro-recording-dot" aria-hidden="true" />
      <span>{t("editorPanels.macroRecorder.recording")}</span>
      <IconButton
        icon="close"
        size="small"
        variant="danger"
        label={t("editorPanels.macroRecorder.stop")}
        onClick={finishRecording}
      />
    </div>,
    document.body,
  );
}
