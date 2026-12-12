/** Renders the macro recorder's controls, replay options, script export, and step inspector. */
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  InlineAlert,
  type InlineAlertTone,
} from "../../../../../design/components/alert/InlineAlert.tsx";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { InspectorPageSplit } from "../../../../chrome/inspectorPage/InspectorPageSplit.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  dialogDefaultPath,
  rememberDialogFile,
} from "../../../../../core/platform/desktop/dialogPath.ts";
import { isDesktop } from "../../../../../core/platform/environment.ts";
import {
  bindMacroRecorderSession,
  clearMacroRecording,
  getMacroRecorderSnapshot,
  loadImportedMacroSteps,
  macroStepsToDeclarativeScript,
  replayMacro,
  startMacroRecording,
  stopMacroRecording,
  subscribeMacroRecorder,
  type MacroRecorderStep,
} from "../../../../../core/edit/session/macroRecorder.ts";
import {
  parseMacroDocument,
  serializeMacroDocument,
} from "../../../../../core/edit/session/macroPayload.ts";
import { exportMacroToWorkbenchScript } from "../../../../../core/edit/session/macroWorkbenchBridge.ts";
import { pickFiles } from "../../../../platform/filePicker.ts";
import { writeExportBytes } from "../../../../platform/desktop/externalChart.ts";
import { useEditorSession } from "../../../editor/workspace/runtime/providers/SessionProvider.tsx";

interface RecorderFeedback {
  readonly tone: InlineAlertTone;
  readonly message: string;
}

/** Formats a history timestamp without leaking locale assumptions into the recorder model. */
function formatStepTime(timestamp: number, language: string): string {
  return new Intl.DateTimeFormat(language, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(timestamp);
}

/** Parses optional replay offset and line override fields into validated options. */
function parseReplayInputs(
  beatOffsetText: string,
  targetLineText: string,
):
  | { readonly ok: true; readonly beatOffset?: number; readonly targetLineIndex?: number }
  | { readonly ok: false; readonly errorKey: "beatOffset" | "targetLine" } {
  const trimmedOffset = beatOffsetText.trim();
  let beatOffset: number | undefined;
  if (trimmedOffset.length > 0) {
    const parsed = Number(trimmedOffset);
    if (!Number.isFinite(parsed)) {
      return { ok: false, errorKey: "beatOffset" };
    }
    beatOffset = parsed;
  }
  const trimmedLine = targetLineText.trim();
  let targetLineIndex: number | undefined;
  if (trimmedLine.length > 0) {
    const parsed = Number(trimmedLine);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return { ok: false, errorKey: "targetLine" };
    }
    targetLineIndex = parsed;
  }
  return { ok: true, beatOffset, targetLineIndex };
}

const MAX_PAYLOAD_PREVIEW_CHARS = 8_000;

/** Format a macro payload for inspector display with a bounded character cap. */
function formatPayloadPreview(payload: unknown): string {
  const serialized = JSON.stringify(payload, null, 2);
  if (serialized.length <= MAX_PAYLOAD_PREVIEW_CHARS) {
    return serialized;
  }
  return `${serialized.slice(0, MAX_PAYLOAD_PREVIEW_CHARS)}\n... (${serialized.length - MAX_PAYLOAD_PREVIEW_CHARS} more characters truncated)`;
}

/** Exports captured macro steps via native desktop dialog or browser Blob download. */
async function exportMacroDocument(
  steps: readonly MacroRecorderStep[],
  filterLabel: string,
): Promise<boolean> {
  const jsonText = serializeMacroDocument(steps);
  if (isDesktop()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const targetPath = await save({
      defaultPath: dialogDefaultPath("macro", "rpe-redux-macro.json"),
      filters: [{ name: filterLabel, extensions: ["json"] }],
    });
    if (typeof targetPath !== "string" || targetPath.length === 0) {
      return false;
    }
    rememberDialogFile("macro", targetPath);
    await writeExportBytes(targetPath, new TextEncoder().encode(jsonText));
    return true;
  }
  const blob = new Blob([jsonText], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "rpe-redux-macro.json";
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  return true;
}

/** The compact/list face of the recorder, which becomes the left column when expanded. */
function MacroRecorderList({
  recording,
  startedAt,
  steps,
  selectedId,
  language,
  editable,
  beatOffsetText,
  targetLineText,
  feedback,
  onBeatOffsetChange,
  onTargetLineChange,
  onSelect,
  onReplay,
  onConvertToScript,
  onImport,
  onExport,
  onClear,
}: {
  recording: boolean;
  startedAt: number | null;
  steps: readonly MacroRecorderStep[];
  selectedId: number | null;
  language: string;
  editable: boolean;
  beatOffsetText: string;
  targetLineText: string;
  feedback: RecorderFeedback | null;
  onBeatOffsetChange(value: string): void;
  onTargetLineChange(value: string): void;
  onSelect(id: number): void;
  onReplay(): void;
  onConvertToScript(): void;
  onImport(): void;
  onExport(): void;
  onClear(): void;
}) {
  const { t } = useTranslation();
  const hasReplayable = steps.some((step) => step.replayable && step.payload !== undefined);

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
            variant="solid"
            size="sm"
            disabled={recording || !hasReplayable || !editable}
            onClick={onReplay}
          >
            {t("editorPanels.macroRecorder.replay")}
          </Button>
          <Button
            variant="outlined"
            size="sm"
            disabled={recording || !hasReplayable}
            onClick={onConvertToScript}
          >
            {t("editorPanels.macroRecorder.convertToScript")}
          </Button>
          <Button variant="outlined" size="sm" disabled={recording} onClick={onImport}>
            {t("editorPanels.macroRecorder.import")}
          </Button>
          <Button
            variant="outlined"
            size="sm"
            disabled={steps.length === 0 || recording}
            onClick={onExport}
          >
            {t("editorPanels.macroRecorder.export")}
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={steps.length === 0 && !recording}
            onClick={onClear}
          >
            {t("editorPanels.macroRecorder.clear")}
          </Button>
        </div>
        <div className="macro-recorder-options">
          <label className="macro-recorder-option-field">
            <span>{t("editorPanels.macroRecorder.beatOffset")}</span>
            <Input
              type="number"
              step="any"
              placeholder="0"
              value={beatOffsetText}
              disabled={recording}
              onChange={(event) => onBeatOffsetChange(event.currentTarget.value)}
            />
          </label>
          <label className="macro-recorder-option-field">
            <span>{t("editorPanels.macroRecorder.targetLine")}</span>
            <Input
              type="number"
              min={0}
              step={1}
              placeholder={t("editorPanels.macroRecorder.targetLineAuto")}
              value={targetLineText}
              disabled={recording}
              onChange={(event) => onTargetLineChange(event.currentTarget.value)}
            />
          </label>
        </div>
        {feedback && (
          <InlineAlert className="macro-recorder-feedback" tone={feedback.tone}>
            {feedback.message}
          </InlineAlert>
        )}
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
              key={`${step.historyId}-${index}`}
              type="button"
              variant="plain"
              role="listitem"
              onClick={() => onSelect(step.historyId)}
            >
              <span className="macro-recorder-step-index">{index + 1}</span>
              <span className="macro-recorder-step-copy">
                <span className="macro-recorder-step-title-row">
                  <strong>{step.label}</strong>
                  <span
                    className={`macro-recorder-badge${step.replayable ? " is-replayable" : " is-audit"}`}
                  >
                    {step.replayable
                      ? t("editorPanels.macroRecorder.replayable")
                      : t("editorPanels.macroRecorder.auditOnly")}
                  </span>
                </span>
                <small>
                  {formatStepTime(step.at, language)} ·{" "}
                  {t("editorPanels.macroRecorder.affected", { count: step.affectedCount })}
                  {step.payload ? ` · ${step.payload.kind}` : ""}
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
        <div className="macro-recorder-detail-eyebrow">
          <small>{t("editorPanels.macroRecorder.step", { id: step.historyId })}</small>
          <span
            className={`macro-recorder-badge${step.replayable ? " is-replayable" : " is-audit"}`}
          >
            {step.replayable
              ? t("editorPanels.macroRecorder.replayable")
              : t("editorPanels.macroRecorder.auditOnly")}
          </span>
        </div>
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
        <div>
          <dt>{t("editorPanels.macroRecorder.payloadKind")}</dt>
          <dd>{step.payload?.kind ?? t("editorPanels.macroRecorder.auditOnly")}</dd>
        </div>
      </dl>
      {step.payload ? (
        <div className="macro-recorder-payload-block">
          <small>{t("editorPanels.macroRecorder.payloadLabel")}</small>
          <pre className="macro-recorder-payload">{formatPayloadPreview(step.payload)}</pre>
        </div>
      ) : (
        <p className="macro-recorder-detail-hint">
          {t("editorPanels.macroRecorder.auditOnlyHint")}
        </p>
      )}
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
  const [beatOffsetText, setBeatOffsetText] = useState("");
  const [targetLineText, setTargetLineText] = useState("");
  const [feedback, setFeedback] = useState<RecorderFeedback | null>(null);

  const documentKey =
    typeof session.chart.META?.id === "string" && session.chart.META.id.trim().length > 0
      ? session.chart.META.id.trim()
      : undefined;

  useEffect(() => {
    bindMacroRecorderSession(session, documentKey);
  }, [session, documentKey]);

  const selectedId = snapshot.steps.some((step) => step.historyId === selectedIdState)
    ? selectedIdState
    : (snapshot.steps.at(-1)?.historyId ?? null);
  const selectedStep = snapshot.steps.find((step) => step.historyId === selectedId);

  const handleReplay = () => {
    const parsed = parseReplayInputs(beatOffsetText, targetLineText);
    if (!parsed.ok) {
      setFeedback({
        tone: "danger",
        message: t(
          parsed.errorKey === "beatOffset"
            ? "editorPanels.macroRecorder.replayBeatOffsetInvalid"
            : "editorPanels.macroRecorder.replayTargetLineInvalid",
        ),
      });
      return;
    }
    const result = replayMacro(snapshot.steps, session, {
      beatOffset: parsed.beatOffset,
      targetLineIndex: parsed.targetLineIndex,
    });
    if (!result.ok) {
      setFeedback({
        tone: "danger",
        message: t("editorPanels.macroRecorder.replayFailed", {
          reason: result.reason ?? "",
        }),
      });
      return;
    }
    setFeedback({
      tone: result.skippedSteps > 0 ? "warning" : "success",
      message:
        result.skippedSteps > 0
          ? t("editorPanels.macroRecorder.replayDoneWithSkipped", {
              applied: result.appliedSteps,
              skipped: result.skippedSteps,
              affected: result.affectedCount,
            })
          : t("editorPanels.macroRecorder.replayDone", {
              applied: result.appliedSteps,
              affected: result.affectedCount,
            }),
    });
  };

  const handleConvertToScript = async () => {
    const parsed = parseReplayInputs(beatOffsetText, targetLineText);
    if (!parsed.ok) {
      setFeedback({
        tone: "danger",
        message: t(
          parsed.errorKey === "beatOffset"
            ? "editorPanels.macroRecorder.replayBeatOffsetInvalid"
            : "editorPanels.macroRecorder.replayTargetLineInvalid",
        ),
      });
      return;
    }
    const converted = macroStepsToDeclarativeScript(snapshot.steps, {
      beatOffset: parsed.beatOffset,
      targetLineIndex: parsed.targetLineIndex,
    });
    if (converted.steps.length === 0) {
      setFeedback({
        tone: "warning",
        message: t("editorPanels.macroRecorder.scriptExportEmpty"),
      });
      return;
    }
    const exported = await exportMacroToWorkbenchScript({
      name: t("editorPanels.macroRecorder.scriptName"),
      steps: converted.steps,
      openWorkbench: true,
    });
    if (!exported.ok) {
      setFeedback({
        tone: "danger",
        message: t("editorPanels.macroRecorder.scriptExportFailed", {
          reason: exported.reason ?? "",
        }),
      });
      return;
    }
    setFeedback({
      tone: converted.skipped.length > 0 ? "warning" : "success",
      message:
        converted.skipped.length > 0
          ? t("editorPanels.macroRecorder.scriptExportedWithSkipped", {
              converted: converted.convertedCount,
              skipped: converted.skipped.length,
            })
          : t("editorPanels.macroRecorder.scriptExported", {
              converted: converted.convertedCount,
            }),
    });
  };

  const handleImport = async () => {
    try {
      const files = await pickFiles({ accept: ".json,application/json" });
      const file = files?.[0];
      if (!file) {
        return;
      }
      const rawText = await file.text();
      const parsed = parseMacroDocument(rawText);
      if (!parsed.ok) {
        setFeedback({
          tone: "danger",
          message: t("editorPanels.macroRecorder.importFailed", { reason: parsed.reason }),
        });
        return;
      }
      loadImportedMacroSteps(parsed.steps);
      const replayable = parsed.steps.filter((step) => step.replayable).length;
      setFeedback({
        tone: parsed.version === 1 ? "warning" : "success",
        message:
          parsed.version === 1
            ? t("editorPanels.macroRecorder.importLegacyDone", { count: parsed.steps.length })
            : t("editorPanels.macroRecorder.importDone", {
                count: parsed.steps.length,
                replayable,
              }),
      });
    } catch (error) {
      setFeedback({
        tone: "danger",
        message: t("editorPanels.macroRecorder.importFailed", {
          reason: error instanceof Error ? error.message : String(error),
        }),
      });
    }
  };

  const handleExport = async () => {
    try {
      const exported = await exportMacroDocument(snapshot.steps, t("system.files.fileFilter"));
      if (exported) {
        setFeedback({
          tone: "success",
          message: t("editorPanels.macroRecorder.exportDone", { count: snapshot.steps.length }),
        });
      }
    } catch (error) {
      setFeedback({
        tone: "danger",
        message: t("editorPanels.macroRecorder.exportFailed", {
          reason: error instanceof Error ? error.message : String(error),
        }),
      });
    }
  };

  const handleClear = () => {
    clearMacroRecording();
    setFeedback(null);
  };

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
            editable={session.editable}
            beatOffsetText={beatOffsetText}
            targetLineText={targetLineText}
            feedback={feedback}
            onBeatOffsetChange={setBeatOffsetText}
            onTargetLineChange={setTargetLineText}
            onSelect={setSelectedId}
            onReplay={handleReplay}
            onConvertToScript={() => void handleConvertToScript()}
            onImport={() => void handleImport()}
            onExport={() => void handleExport()}
            onClear={handleClear}
          />
        }
        bottom={<MacroRecorderDetails step={selectedStep} language={language} />}
        topLabel={t("editorPanels.macroRecorder.steps")}
        bottomLabel={t("editorPanels.macroRecorder.details")}
      />
    </div>
  );
}
