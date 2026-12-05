/** Renders the macro recorder's controls, captured steps, and responsive inspector. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { InspectorPageSplit } from "../../../../chrome/inspectorPage/InspectorPageSplit.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  bindMacroRecorderSession,
  clearMacroRecording,
  getMacroRecorderSnapshot,
  startMacroRecording,
  stopMacroRecording,
  subscribeMacroRecorder,
  type MacroRecorderStep,
} from "../../../../../core/edit/session/macroRecorder.ts";
import { useEditorSession } from "../../../editor/workspace/runtime/providers/SessionProvider.tsx";

/** Formats a history timestamp without leaking locale assumptions into the recorder model. */
function formatStepTime(timestamp: number, language: string): string {
  return new Intl.DateTimeFormat(language, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(timestamp);
}

/** Produces the stable export payload for the captured macro steps. */
function macroJson(steps: readonly MacroRecorderStep[]): string {
  return JSON.stringify(
    {
      version: 1,
      kind: "rpe-redux-macro",
      steps: steps.map(({ historyId, label, affectedCount, at }) => ({
        historyId,
        label,
        affectedCount,
        at,
      })),
    },
    null,
    2,
  );
}

/** Downloads the current captured draft without adding file-system concerns to core. */
function exportMacro(steps: readonly MacroRecorderStep[]): void {
  const blob = new Blob([macroJson(steps)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "rpe-redux-macro.json";
  anchor.click();
  URL.revokeObjectURL(url);
}

/** The compact/list face of the recorder, which becomes the left column when expanded. */
function MacroRecorderList({
  recording,
  startedAt,
  steps,
  selectedId,
  language,
  onSelect,
}: {
  recording: boolean;
  startedAt: number | null;
  steps: readonly MacroRecorderStep[];
  selectedId: number | null;
  language: string;
  onSelect(id: number): void;
}) {
  const { t } = useTranslation();
  return (
    <section className="macro-recorder-list" aria-label={t("editorPanels.macroRecorder.steps")}>
      <header className="macro-recorder-toolbar">
        <div className={`macro-recorder-status${recording ? " is-recording" : ""}`}>
          <strong>{t("editorPanels.macroRecorder.title")}</strong>
          <small>
            {recording && startedAt !== null
              ? t("editorPanels.macroRecorder.recordingSince", {
                  time: formatStepTime(startedAt, language),
                  count: steps.length,
                })
              : recording
                ? t("editorPanels.macroRecorder.recording")
                : t("editorPanels.macroRecorder.idle", { count: steps.length })}
          </small>
        </div>
        <div className="macro-recorder-actions">
          {recording ? (
            <Button variant="danger" size="sm" onClick={stopMacroRecording}>
              {t("editorPanels.macroRecorder.stop")}
            </Button>
          ) : (
            <Button variant="solid" size="sm" onClick={() => startMacroRecording()}>
              {t("editorPanels.macroRecorder.record")}
            </Button>
          )}
          <Button
            variant="outlined"
            size="sm"
            disabled={steps.length === 0 || recording}
            onClick={() => exportMacro(steps)}
          >
            {t("editorPanels.macroRecorder.export")}
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={steps.length === 0 && !recording}
            onClick={clearMacroRecording}
          >
            {t("editorPanels.macroRecorder.clear")}
          </Button>
        </div>
      </header>
      {steps.length === 0 ? (
        <EmptyState
          icon="clapperboard"
          title={t("editorPanels.macroRecorder.emptyTitle")}
          description={t("editorPanels.macroRecorder.empty")}
        />
      ) : (
        <div className="macro-recorder-step-list" role="list">
          {steps.map((step, index) => (
            <Button
              className={`macro-recorder-step${selectedId === step.historyId ? " is-selected" : ""}`}
              key={step.historyId}
              type="button"
              variant="plain"
              role="listitem"
              onClick={() => onSelect(step.historyId)}
            >
              <span className="macro-recorder-step-index">{index + 1}</span>
              <span className="macro-recorder-step-copy">
                <strong>{step.label}</strong>
                <small>
                  {formatStepTime(step.at, language)} ·{" "}
                  {t("editorPanels.macroRecorder.affected", { count: step.affectedCount })}
                </small>
              </span>
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}

/** The detail face of the recorder, which becomes the right column when expanded. */
function MacroRecorderDetails({
  step,
  language,
}: {
  step: MacroRecorderStep | undefined;
  language: string;
}) {
  const { t } = useTranslation();
  if (!step) {
    return (
      <section className="macro-recorder-details">
        <EmptyState
          icon="select"
          title={t("editorPanels.macroRecorder.selectTitle")}
          description={t("editorPanels.macroRecorder.select")}
        />
      </section>
    );
  }
  return (
    <section
      className="macro-recorder-details"
      aria-label={t("editorPanels.macroRecorder.details")}
    >
      <div className="macro-recorder-detail-heading">
        <small>{t("editorPanels.macroRecorder.step", { id: step.historyId })}</small>
        <h2>{step.label}</h2>
      </div>
      <dl className="macro-recorder-detail-grid">
        <div>
          <dt>{t("editorPanels.macroRecorder.time")}</dt>
          <dd>{formatStepTime(step.at, language)}</dd>
        </div>
        <div>
          <dt>{t("editorPanels.macroRecorder.affectedLabel")}</dt>
          <dd>{step.affectedCount}</dd>
        </div>
        <div>
          <dt>{t("editorPanels.macroRecorder.historyId")}</dt>
          <dd>{step.historyId}</dd>
        </div>
      </dl>
      <p className="macro-recorder-detail-hint">{t("editorPanels.macroRecorder.detailHint")}</p>
    </section>
  );
}

/** Owns the session binding and adapts the same recorder page between two layouts. */
export function MacroRecorderPanel() {
  const { language, t } = useTranslation();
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
  const [selectedIdState, setSelectedId] = useState<number | null>(null);

  useEffect(() => bindMacroRecorderSession(session), [session]);
  const selectedId = snapshot.steps.some((step) => step.historyId === selectedIdState)
    ? selectedIdState
    : (snapshot.steps.at(-1)?.historyId ?? null);
  const selectedStep = snapshot.steps.find((step) => step.historyId === selectedId);
  return (
    <div className="macro-recorder-panel">
      <InspectorPageSplit
        top={
          <MacroRecorderList
            recording={snapshot.recording}
            startedAt={snapshot.startedAt}
            steps={snapshot.steps}
            selectedId={selectedId}
            language={language}
            onSelect={setSelectedId}
          />
        }
        bottom={<MacroRecorderDetails step={selectedStep} language={language} />}
        topLabel={t("editorPanels.macroRecorder.steps")}
        bottomLabel={t("editorPanels.macroRecorder.details")}
      />
    </div>
  );
}
