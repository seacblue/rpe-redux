/**
 * Inspector control surface for curve trajectory generation.
 *
 * Keeps a single top mode bar (`Draw | Equation`) and one compact target row
 * below it that accepts explicit `0`, `#0`, `#1-3`, or `#all` expressions. An
 * empty expression retains the resolver's existing current-target fallback.
 * Native
 * noise targets write 2D `moveXEvents`/`moveYEvents` only and show a single
 * read-only visibility note whenever the range falls outside a target area's
 * lifetime or active intervals.
 */
/* eslint-disable max-lines -- target selection, range/sampling controls, live diagnostics, and commit validation share one panel. */
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../../../../design/components/button/Button.tsx";
import { EasingField } from "../../../../design/components/easing/EasingField.tsx";
import { FieldRow } from "../../../../design/components/field/FieldRow.tsx";
import { FieldReset } from "../../../../design/components/field/FieldReset.tsx";
import { Input } from "../../../../design/components/input/Input.tsx";
import { Segmented } from "../../../../design/components/segmented/Segmented.tsx";
import { SectionHeading } from "../../../../design/components/section/Section.tsx";
import { Slider } from "../../../../design/components/slider/Slider.tsx";
import { reportValidationIssues } from "../../../../design/patterns/validationFeedback.ts";
import {
  useEditorRuntime,
  useEditorRuntimeValue,
} from "../workspace/runtime/composition/EditorRuntime.tsx";
import { BeatField } from "../inspector/beat/BeatField.tsx";
import { t, type MessageKey } from "../../../../i18n/index.ts";
import { beatValue, nudgeBeat } from "../../../../core/global/chart/timing/beat.ts";
import { formatNoiseAreaLabel } from "../../../../core/global/chart/noise/blockAreaTracks.ts";
import {
  resolveCurveTarget,
  type ResolvedCurveTarget,
} from "../../../../core/edit/events/curveTarget.ts";
import { inspectNoiseCurveVisibility } from "../../../../core/edit/noise/noiseCurveCommit.ts";
import {
  resolveBlockAreaIndex,
  selectedBlockAreaId,
} from "../../../../core/edit/noise/blockAreaSelection.ts";
import {
  editorLine,
  editorMultiLineActive,
  editorMultiLineMode,
  editorMultiLineNoiseIndices,
} from "../../../../core/edit/state/publishedValues.ts";
import { errorMessage } from "../../../../core/utils/errors.ts";
import { EquationEditor } from "./EquationEditor.tsx";
import { EquationEditorModal } from "./EquationEditorModal.tsx";
import {
  generateCurveEvents,
  generateNoiseCurveEvents,
  isValidPathTRange,
  previewNoiseCurvePlan,
} from "./generation.ts";
import {
  curveActiveComponents,
  curveActiveTarget,
  curvePreviewState,
  cancelCurveGestures,
  flushCurveDraft,
  updateCurveEquation,
  updateCurvePreview,
  CURVE_PREVIEW_RESET_DEFAULTS,
  type CurveEditMode,
} from "./store.ts";
import { FooterActions, FooterBar } from "../../../../design/components/footer/FooterBar.tsx";

const MODE_OPTIONS = [
  { value: "draw", label: "editorPanels.curvePreview.mode.draw" },
  { value: "equation", label: "editorPanels.curvePreview.mode.equation" },
] as const;

/** Format one localized message for an invalid explicit curve target. */
function targetInvalidMessage(target: Extract<ResolvedCurveTarget, { kind: "invalid" }>): string {
  switch (target.reason) {
    case "mixed":
      return t("editorPanels.curvePreview.target.mixed");
    case "missingNoise":
      return t("editorPanels.curvePreview.target.noNoise");
    case "outOfRange":
      return t("editorPanels.curvePreview.target.outOfRange");
    case "multiLineUnsupported":
      return t("editorPanels.curvePreview.target.multiLineUnsupported");
    case "unselectedNoise":
      return t("editorPanels.curvePreview.target.unselectedNoise");
    default:
      return t("editorPanels.curvePreview.target.invalid");
  }
}

/** Inspector panel for curve generation: mode, target, range, sampling, preview, and commit. */
export function CurveEventsInspector() {
  const runtime = useEditorRuntime();
  const activePane = useEditorRuntimeValue((current) => current.ui.activeInspector, "");
  const active = activePane === "curve-preview";
  const [equationEditorAxis, setEquationEditorAxis] = useState<"x" | "y" | null>(null);
  const session = runtime?.session;
  const state = useSyncExternalStore(
    curvePreviewState.subscribe,
    curvePreviewState.get,
    curvePreviewState.get,
  );
  const publishedLine = useSyncExternalStore(editorLine.subscribe, editorLine.get, editorLine.get);
  useSyncExternalStore(
    editorMultiLineMode.subscribe,
    editorMultiLineMode.get,
    editorMultiLineMode.get,
  );
  useSyncExternalStore(
    editorMultiLineActive.subscribe,
    editorMultiLineActive.get,
    editorMultiLineActive.get,
  );
  const multiLineNoiseIndices = useSyncExternalStore(
    editorMultiLineNoiseIndices.subscribe,
    editorMultiLineNoiseIndices.get,
    editorMultiLineNoiseIndices.get,
  );
  const activeNoiseKey = useSyncExternalStore(
    selectedBlockAreaId.subscribe,
    selectedBlockAreaId.get,
    selectedBlockAreaId.get,
  );
  const inspector = useRef<HTMLDivElement>(null);
  const division = runtime?.timeline.viewport.division ?? 4;
  const activeComponents = curveActiveComponents(state);
  const activeComponent = curveActiveTarget(state);
  const connectionWarning =
    activeComponents.length > 1
      ? t("editorPanels.curvePreview.connectionWarning", {
          count: activeComponents.length,
        })
      : activeComponents.length === 0
        ? t("editorPanels.curvePreview.authoring.noPath")
        : "";
  const equationInvalid = state.editMode === "equation" && state.equationInvalid;
  const cutDensityValue = Number(state.cutDensity);
  const fitToleranceValue = Number(state.fitPrecision);
  const pathTStartValue = state.editMode === "draw" ? Number(state.pathTStart) : 0;
  const pathTEndValue = state.editMode === "draw" ? Number(state.pathTEnd) : 1;
  const pathTRangeValid = isValidPathTRange(pathTStartValue, pathTEndValue);
  const chart = session?.chart;
  const contentRevision = session?.contentRevision ?? 0;
  const chartSnapshot = useMemo(
    () => (chart ? { chart, revision: contentRevision } : null),
    [chart, contentRevision],
  );
  const parsedLine = Number(publishedLine);
  const activeLineIndex =
    Number.isInteger(parsedLine) && parsedLine >= 0 ? parsedLine : (session?.lineIndex ?? 0);
  const selectedNoiseIndex = useMemo(() => {
    if (!chartSnapshot) {
      return null;
    }
    const resolved = resolveBlockAreaIndex(chartSnapshot.chart, activeNoiseKey);
    return resolved >= 0 ? resolved : null;
  }, [activeNoiseKey, chartSnapshot]);

  // `session.noiseMode` already accounts for multi-line enabled state and the
  // active noise-area selection; the subscriptions above repaint when it changes.
  const effectiveNoiseMode = session?.noiseMode ?? "none";

  const resolvedTarget = useMemo<ResolvedCurveTarget | null>(() => {
    if (!chartSnapshot) {
      return null;
    }
    return resolveCurveTarget({
      chart: chartSnapshot.chart,
      expression: state.targetExpression,
      activeLineIndex,
      noiseMode: effectiveNoiseMode,
      selectedNoiseIndex,
      multiLineNoiseIndices,
    });
  }, [
    activeLineIndex,
    chartSnapshot,
    effectiveNoiseMode,
    multiLineNoiseIndices,
    selectedNoiseIndex,
    state.targetExpression,
  ]);

  const isNoiseTarget = resolvedTarget?.kind === "noise";
  const targetInvalid = resolvedTarget?.kind === "invalid";
  const targetExplicitInvalid = targetInvalid && resolvedTarget.source === "explicit";
  const targetError = targetInvalid ? targetInvalidMessage(resolvedTarget) : "";

  const noiseVisibility = useMemo(() => {
    if (!chartSnapshot || resolvedTarget?.kind !== "noise") {
      return null;
    }
    return inspectNoiseCurveVisibility(
      chartSnapshot.chart,
      resolvedTarget.areaIndices,
      state.startBeat,
      state.endBeat,
    );
  }, [chartSnapshot, resolvedTarget, state.endBeat, state.startBeat]);

  const noiseDryRun = useMemo(() => {
    if (
      !chartSnapshot ||
      resolvedTarget?.kind !== "noise" ||
      !activeComponent ||
      activeComponents.length !== 1 ||
      equationInvalid ||
      !Number.isInteger(cutDensityValue) ||
      cutDensityValue < 1 ||
      cutDensityValue > 16 ||
      (state.fitEnabled && (!Number.isFinite(fitToleranceValue) || fitToleranceValue <= 0)) ||
      !pathTRangeValid
    ) {
      return null;
    }
    return previewNoiseCurvePlan(chartSnapshot.chart, {
      component: activeComponent,
      targets: resolvedTarget.areaIndices,
      startBeat: state.startBeat,
      endBeat: state.endBeat,
      cutStepBeats: 1 / (cutDensityValue * division),
      tEasing: state.tEasing,
      tStart: pathTStartValue,
      tEnd: pathTEndValue,
      fit: state.fitEnabled,
      fitTolerance: fitToleranceValue,
    });
  }, [
    activeComponent,
    activeComponents.length,
    chartSnapshot,
    cutDensityValue,
    division,
    equationInvalid,
    fitToleranceValue,
    resolvedTarget,
    state.endBeat,
    state.fitEnabled,
    state.startBeat,
    state.tEasing,
    pathTRangeValid,
    pathTEndValue,
    pathTStartValue,
  ]);

  // Read-only diagnostics shown below the range fields; warnings never hide each other.
  const noiseRangeNotices = useMemo(() => {
    const notices: string[] = [];
    if (!noiseVisibility) {
      return notices;
    }
    if (noiseDryRun?.ok && noiseDryRun.softEventWarning) {
      notices.push(
        t("editorPanels.curvePreview.noise.softEventWarning", {
          count: noiseDryRun.totalEvents,
          areas: noiseDryRun.targetIndices.length,
        }),
      );
    }
    if (noiseVisibility.outsideLifetimeAreas.length > 0) {
      notices.push(
        t("editorPanels.curvePreview.noise.visibilityOutsideLifetime", {
          count: noiseVisibility.outsideLifetimeAreas.length,
        }),
      );
    }
    if (noiseVisibility.inactiveSpanAreas.length > 0) {
      notices.push(
        t("editorPanels.curvePreview.noise.visibilityInactive", {
          count: noiseVisibility.inactiveSpanAreas.length,
        }),
      );
    }
    return notices;
  }, [noiseDryRun, noiseVisibility]);

  const targetSummary = useMemo(() => {
    if (!chartSnapshot || !resolvedTarget) {
      return "";
    }
    if (resolvedTarget.kind === "invalid") {
      return targetError;
    }
    if (resolvedTarget.kind === "noise") {
      if (resolvedTarget.areaIndices.length === 1) {
        const idx = resolvedTarget.areaIndices[0];
        const label = formatNoiseAreaLabel(chartSnapshot.chart.blockAreaList?.[idx], idx, {
          fallbackName: t("editorPanels.noiseArea.groupTitle"),
        });
        return t("editorPanels.curvePreview.target.noiseSingleSummary", { label });
      }
      return t("editorPanels.curvePreview.target.noiseSummary", {
        count: resolvedTarget.areaIndices.length,
      });
    }
    return "";
  }, [chartSnapshot, resolvedTarget, targetError]);

  const generateIncomplete =
    activeComponents.length !== 1 ||
    equationInvalid ||
    targetInvalid ||
    (noiseDryRun !== null && !noiseDryRun.ok) ||
    beatValue(state.startBeat) < 0 ||
    !(beatValue(state.endBeat) > beatValue(state.startBeat)) ||
    !Number.isInteger(cutDensityValue) ||
    cutDensityValue < 1 ||
    cutDensityValue > 16 ||
    (state.fitEnabled && (!Number.isFinite(fitToleranceValue) || fitToleranceValue <= 0)) ||
    !pathTRangeValid ||
    !activeComponent;

  const controlsFor = (...selectors: string[]): HTMLElement[] =>
    selectors.flatMap((selector) =>
      Array.from(inspector.current?.querySelectorAll<HTMLElement>(selector) ?? []),
    );

  /** Reports one authoring problem beside the generate button. */
  const reportGenerateIssue = (
    anchor: HTMLElement | null,
    message: string,
    controls: readonly HTMLElement[] = [],
  ): true => {
    reportValidationIssues(
      anchor,
      controls.length > 0
        ? controls.map((control) => ({ control, message }))
        : [{ control: anchor, message }],
    );
    return true;
  };

  /** Switch authoring modes after cancelling any gesture owned by the old mode. */
  const setMode = (mode: CurveEditMode) => {
    if (mode === state.editMode) {
      return;
    }
    cancelCurveGestures();
    updateCurvePreview({
      editMode: mode,
      status: "",
    });
    flushCurveDraft();
  };

  /** Patch an equation field and resample its draft path. */
  const updateEquation = (patch: Partial<Omit<typeof state.equation, "component">>) => {
    updateCurveEquation(patch);
  };

  /** Validate target, range, and settings, then commit the active path as events. */
  const generate = (anchor: HTMLElement | null) => {
    if (!session || !resolvedTarget) {
      return;
    }
    if (resolvedTarget.kind === "invalid") {
      reportGenerateIssue(
        anchor,
        targetInvalidMessage(resolvedTarget),
        controlsFor(".curve-target"),
      );
      return;
    }
    if (activeComponents.length !== 1) {
      reportGenerateIssue(anchor, connectionWarning);
      return;
    }
    if (equationInvalid) {
      reportGenerateIssue(
        anchor,
        t("editorPanels.curvePreview.equationInvalid"),
        controlsFor("textarea.curve-equation-x", "textarea.curve-equation-y"),
      );
      return;
    }
    const start = beatValue(state.startBeat);
    const end = beatValue(state.endBeat);
    if (start < 0 || !(end > start)) {
      reportGenerateIssue(
        anchor,
        t("editorPanels.curvePreview.authoring.error.range"),
        controlsFor(
          '[data-inspector-field="curveStartBeat"] input',
          '[data-inspector-field="curveEndBeat"] input',
        ),
      );
      return;
    }
    if (!pathTRangeValid) {
      reportGenerateIssue(
        anchor,
        t("editorPanels.curvePreview.tRangeInvalid"),
        controlsFor(".curve-path-t-start", ".curve-path-t-end"),
      );
      return;
    }
    const cutDensity = Number(state.cutDensity);
    if (!Number.isInteger(cutDensity) || cutDensity < 1 || cutDensity > 16) {
      reportGenerateIssue(
        anchor,
        t("editorPanels.curvePreview.cutInvalid"),
        controlsFor(".curve-cut-density"),
      );
      return;
    }
    const fitTolerance = Number(state.fitPrecision);
    if (state.fitEnabled && (!Number.isFinite(fitTolerance) || fitTolerance <= 0)) {
      reportGenerateIssue(
        anchor,
        t("editorPanels.curvePreview.fitInvalid"),
        controlsFor(".curve-fit-precision"),
      );
      return;
    }
    const component = curveActiveTarget(state);
    if (!component) {
      reportGenerateIssue(
        anchor,
        t(
          activeComponents.length
            ? "editorPanels.curvePreview.authoring.multiPath"
            : "editorPanels.curvePreview.authoring.noPath",
        ),
      );
      return;
    }
    try {
      if (resolvedTarget.kind === "noise") {
        const result = generateNoiseCurveEvents(session, {
          component,
          targets: resolvedTarget.areaIndices,
          startBeat: state.startBeat,
          endBeat: state.endBeat,
          cutStepBeats: 1 / (cutDensity * division),
          tEasing: state.tEasing,
          tStart: pathTStartValue,
          tEnd: pathTEndValue,
          fit: state.fitEnabled,
          fitTolerance,
          label: t("editorPanels.curvePreview.noise.commitGenerate"),
        });
        updateCurvePreview({
          status: t("editorPanels.curvePreview.noise.generated", {
            count: result.count,
            areas: result.areaCount,
          }),
        });
        return;
      }
      const result = generateCurveEvents(session, {
        component,
        startBeat: state.startBeat,
        endBeat: state.endBeat,
        layer: session.eventLayer,
        lineIndex: resolvedTarget.lineIndex,
        cutStepBeats: 1 / (cutDensity * division),
        tEasing: state.tEasing,
        tStart: pathTStartValue,
        tEnd: pathTEndValue,
        fit: state.fitEnabled,
        fitTolerance,
        replace: true,
      });
      updateCurvePreview({
        status: t("editorPanels.curvePreview.authoring.generated", { count: result.count }),
      });
    } catch (error) {
      const message = errorMessage(error);
      const keys: Record<string, MessageKey> = {
        "curve.range.invalid": "editorPanels.curvePreview.authoring.error.range",
        "curve.range.negative": "editorPanels.curvePreview.authoring.error.range",
        "curve.range.occupied": "editorPanels.curvePreview.authoring.error.occupied",
        "curve.range.unsplittable": "editorPanels.curvePreview.authoring.error.unsplittable",
        "curve.range.tooPrecise": "editorPanels.curvePreview.authoring.error.beatPrecision",
        "curve.layer.invalid": "editorPanels.curvePreview.authoring.error.layer",
        "curve.line.missing": "editorPanels.curvePreview.authoring.error.line",
        "curve.readonly": "editorPanels.curvePreview.authoring.error.readonly",
        "curve.path.empty": "editorPanels.curvePreview.authoring.noPath",
        "curve.cut.invalid": "editorPanels.curvePreview.cutInvalid",
        "curve.cut.tooFine": "editorPanels.curvePreview.cutTooFine",
        "curve.fit.invalid": "editorPanels.curvePreview.fitInvalid",
        "curve.tRange.invalid": "editorPanels.curvePreview.tRangeInvalid",
        "curve.noise.empty": "editorPanels.curvePreview.authoring.error.noiseMissing",
        "curve.noise.missing": "editorPanels.curvePreview.authoring.error.noiseMissing",
        "curve.noise.tooManyEvents": "editorPanels.curvePreview.authoring.error.noiseTooManyEvents",
        "curve.locked": "editorPanels.curvePreview.authoring.error.locked",
        "curve.values.invalid": "editorPanels.curvePreview.authoring.error.valuesInvalid",
      };
      const localized = keys[message] ? t(keys[message]) : message;
      const controls =
        message === "curve.range.invalid" ||
        message === "curve.range.negative" ||
        message === "curve.range.unsplittable"
          ? controlsFor(
              '[data-inspector-field="curveStartBeat"] input',
              '[data-inspector-field="curveEndBeat"] input',
            )
          : message === "curve.cut.invalid" ||
              message === "curve.cut.tooFine" ||
              message === "curve.range.tooPrecise" ||
              message === "curve.noise.tooManyEvents"
            ? controlsFor(".curve-cut-density")
            : message === "curve.fit.invalid"
              ? controlsFor(".curve-fit-precision")
              : message === "curve.tRange.invalid"
                ? controlsFor(".curve-path-t-start", ".curve-path-t-end")
                : message === "curve.noise.empty" || message === "curve.noise.missing"
                  ? controlsFor(".curve-target")
                  : [];
      reportGenerateIssue(anchor, localized, controls);
    }
  };

  return (
    <>
      <div
        ref={inspector}
        className="curve-inspector"
        data-mode={state.editMode}
        data-target-kind={resolvedTarget?.kind ?? "line"}
        data-cut-density={state.cutDensity}
        data-division={division}
      >
        <Segmented
          className="is-block curve-mode-toggle"
          ariaLabel={t("editorPanels.curvePreview.editMode")}
          value={state.editMode}
          options={MODE_OPTIONS.map((option) => ({
            value: option.value,
            label: t(option.label as MessageKey),
          }))}
          onChange={setMode}
        />
        <p className="hint curve-status" role="status" aria-live="polite">
          {state.status}
        </p>
        <section className="curve-inspector-section">
          <FieldRow
            layout="inline"
            density="compact"
            label={t("editorPanels.curvePreview.target.label")}
            control={(id) => (
              <Input
                id={id}
                className="curve-target"
                type="text"
                value={state.targetExpression}
                aria-invalid={targetExplicitInvalid || undefined}
                onChange={(event) =>
                  updateCurvePreview({ targetExpression: event.currentTarget.value })
                }
              />
            )}
          />
          {targetSummary ? (
            <p className={`hint curve-target-note${targetExplicitInvalid ? " is-invalid" : ""}`}>
              {targetSummary}
            </p>
          ) : null}
        </section>
        <section className="curve-inspector-section">
          <SectionHeading as="strong" className="curve-section-head">
            {t("editorPanels.curvePreview.range")}
          </SectionHeading>
          <FieldRow
            layout="inline"
            density="compact"
            label={t("editorPanels.curvePreview.authoring.start")}
            control={(id) => (
              <BeatField
                id={id}
                className="curve-start-beat"
                value={state.startBeat}
                dataField="curveStartBeat"
                onCommit={(beat) => {
                  updateCurvePreview({ startBeat: beat });
                  return true;
                }}
                onNudge={(beat, direction) => nudgeBeat(beat, direction, division)}
              />
            )}
          />
          <FieldRow
            layout="inline"
            density="compact"
            label={t("editorPanels.curvePreview.authoring.end")}
            control={(id) => (
              <BeatField
                id={id}
                className="curve-end-beat"
                value={state.endBeat}
                dataField="curveEndBeat"
                onCommit={(beat) => {
                  updateCurvePreview({ endBeat: beat });
                  return true;
                }}
                onNudge={(beat, direction) => nudgeBeat(beat, direction, division)}
              />
            )}
          />
          {noiseRangeNotices.map((notice, index) => (
            <p key={`${index}:${notice}`} className="hint curve-noise-notice" role="note">
              {notice}
            </p>
          ))}
        </section>
        {state.editMode === "draw" ? (
          <section className="curve-inspector-section">
            <SectionHeading as="strong" className="curve-section-head">
              {t("editorPanels.curvePreview.section.canvas")}
            </SectionHeading>
            <FieldRow
              layout="inline"
              density="compact"
              label={t("editorPanels.curvePreview.draw.tStart")}
              control={(id) => (
                <Input
                  id={id}
                  className="curve-path-t-start"
                  type="number"
                  min="0"
                  max="1"
                  step="0.01"
                  value={state.pathTStart}
                  aria-invalid={!pathTRangeValid || undefined}
                  onChange={(event) =>
                    updateCurvePreview({ pathTStart: event.currentTarget.value })
                  }
                />
              )}
            />
            <FieldRow
              layout="inline"
              density="compact"
              label={t("editorPanels.curvePreview.draw.tEnd")}
              control={(id) => (
                <Input
                  id={id}
                  className="curve-path-t-end"
                  type="number"
                  min="0"
                  max="1"
                  step="0.01"
                  value={state.pathTEnd}
                  aria-invalid={!pathTRangeValid || undefined}
                  onChange={(event) => updateCurvePreview({ pathTEnd: event.currentTarget.value })}
                />
              )}
            />
            <FieldRow
              layout="inline"
              density="compact"
              label={t("editorPanels.curvePreview.gridEnabled")}
              idPrefix="curve-grid-enabled"
              reset={
                <FieldReset
                  field="show-grid"
                  label={t("editorPanels.curvePreview.gridEnabled")}
                  dirty={state.gridEnabled !== CURVE_PREVIEW_RESET_DEFAULTS.gridEnabled}
                  onReset={() =>
                    updateCurvePreview({ gridEnabled: CURVE_PREVIEW_RESET_DEFAULTS.gridEnabled })
                  }
                />
              }
              control={(id) => (
                <Input
                  id={id}
                  className="curve-grid-enabled"
                  type="checkbox"
                  checked={state.gridEnabled}
                  onChange={(event) =>
                    updateCurvePreview({ gridEnabled: event.currentTarget.checked })
                  }
                />
              )}
            />
            <FieldRow
              layout="inline"
              density="compact"
              label={t("editorPanels.curvePreview.gridDistance")}
              reset={
                <FieldReset
                  field="grid-distance"
                  label={t("editorPanels.curvePreview.gridDistance")}
                  dirty={state.gridDistance !== CURVE_PREVIEW_RESET_DEFAULTS.gridDistance}
                  onReset={() =>
                    updateCurvePreview({ gridDistance: CURVE_PREVIEW_RESET_DEFAULTS.gridDistance })
                  }
                  disabled={!state.gridEnabled}
                />
              }
              control={(id) => (
                <Slider
                  id={id}
                  className="curve-grid-distance"
                  min="10"
                  max="200"
                  step="5"
                  disabled={!state.gridEnabled}
                  value={state.gridDistance}
                  onChange={(event) =>
                    updateCurvePreview({ gridDistance: event.currentTarget.value })
                  }
                />
              )}
            />
          </section>
        ) : (
          <section className="curve-inspector-section">
            <SectionHeading as="strong" className="curve-section-head">
              {t("editorPanels.curvePreview.section.equation")}
            </SectionHeading>
            <FieldRow
              layout="inline"
              density="compact"
              label={t("editorPanels.curvePreview.equation.xLabel")}
              control={(id) => (
                <EquationEditor
                  inputId={id}
                  className="curve-equation-x"
                  ariaLabel={t("editorPanels.curvePreview.equation.xLabel")}
                  invalid={equationInvalid}
                  placeholder={t("editorPanels.curvePreview.equation.xPlaceholder")}
                  value={state.equation.xExpression}
                  onChange={(value) => updateEquation({ xExpression: value })}
                  onOpenEditor={() => setEquationEditorAxis("x")}
                  actionLabel={t("editorPanels.curvePreview.equationModal.open")}
                />
              )}
            />
            <FieldRow
              layout="inline"
              density="compact"
              label={t("editorPanels.curvePreview.equation.yLabel")}
              control={(id) => (
                <EquationEditor
                  inputId={id}
                  className="curve-equation-y"
                  ariaLabel={t("editorPanels.curvePreview.equation.yLabel")}
                  invalid={equationInvalid}
                  placeholder={t("editorPanels.curvePreview.equation.yPlaceholder")}
                  value={state.equation.yExpression}
                  onChange={(value) => updateEquation({ yExpression: value })}
                  onOpenEditor={() => setEquationEditorAxis("y")}
                  actionLabel={t("editorPanels.curvePreview.equationModal.open")}
                />
              )}
            />
            <FieldRow
              layout="inline"
              density="compact"
              label={t("editorPanels.curvePreview.equation.tStart")}
              control={(id) => (
                <Input
                  id={id}
                  type="number"
                  step="0.1"
                  value={state.equation.parameterStart}
                  onChange={(event) =>
                    updateEquation({ parameterStart: event.currentTarget.value })
                  }
                />
              )}
            />
            <FieldRow
              layout="inline"
              density="compact"
              label={t("editorPanels.curvePreview.equation.tEnd")}
              control={(id) => (
                <Input
                  id={id}
                  type="number"
                  step="0.1"
                  value={state.equation.parameterEnd}
                  onChange={(event) => updateEquation({ parameterEnd: event.currentTarget.value })}
                />
              )}
            />
          </section>
        )}
        <section className="curve-inspector-section">
          <SectionHeading as="strong" className="curve-section-head">
            {t("editorPanels.curvePreview.section.sampling")}
          </SectionHeading>
          <FieldRow
            layout="inline"
            density="compact"
            label={t("editorPanels.curvePreview.cutDensity")}
            reset={
              <FieldReset
                field="cut-density"
                label={t("editorPanels.curvePreview.cutDensity")}
                dirty={state.cutDensity !== CURVE_PREVIEW_RESET_DEFAULTS.cutDensity}
                onReset={() =>
                  updateCurvePreview({ cutDensity: CURVE_PREVIEW_RESET_DEFAULTS.cutDensity })
                }
              />
            }
            control={(id) => (
              <Input
                id={id}
                className="curve-cut-density"
                type="number"
                min="1"
                max="16"
                step="1"
                value={state.cutDensity}
                onChange={(event) => updateCurvePreview({ cutDensity: event.currentTarget.value })}
              />
            )}
          />
          <EasingField
            label={t("editorPanels.curvePreview.tEasing")}
            value={state.tEasing}
            onChange={(tEasing) => updateCurvePreview({ tEasing })}
          />
          <FieldRow
            layout="inline"
            density="compact"
            label={t("editorPanels.curvePreview.fitEnabled")}
            reset={
              <FieldReset
                field="fit"
                label={t("editorPanels.curvePreview.fitEnabled")}
                dirty={state.fitEnabled !== CURVE_PREVIEW_RESET_DEFAULTS.fitEnabled}
                onReset={() =>
                  updateCurvePreview({ fitEnabled: CURVE_PREVIEW_RESET_DEFAULTS.fitEnabled })
                }
              />
            }
            control={(id) => (
              <Input
                id={id}
                className="curve-fit-enabled"
                type="checkbox"
                checked={state.fitEnabled}
                onChange={(event) =>
                  updateCurvePreview({ fitEnabled: event.currentTarget.checked })
                }
              />
            )}
          />
          <FieldRow
            layout="inline"
            density="compact"
            label={t("editorPanels.curvePreview.fitPrecision")}
            reset={
              <FieldReset
                field="fit-precision"
                label={t("editorPanels.curvePreview.fitPrecision")}
                dirty={state.fitPrecision !== CURVE_PREVIEW_RESET_DEFAULTS.fitPrecision}
                onReset={() =>
                  updateCurvePreview({ fitPrecision: CURVE_PREVIEW_RESET_DEFAULTS.fitPrecision })
                }
                disabled={!state.fitEnabled}
              />
            }
            control={(id) => (
              <Input
                id={id}
                className="curve-fit-precision"
                type="number"
                min="0.01"
                step="0.1"
                disabled={!state.fitEnabled}
                value={state.fitPrecision}
                onChange={(event) =>
                  updateCurvePreview({ fitPrecision: event.currentTarget.value })
                }
              />
            )}
          />
        </section>
        <section className="curve-inspector-section">
          <SectionHeading as="strong" className="curve-section-head">
            {t("editorPanels.curvePreview.section.preview")}
          </SectionHeading>
          <FieldRow
            layout="inline"
            density="compact"
            label={
              isNoiseTarget
                ? t("editorPanels.curvePreview.previewNoiseOnly")
                : t("editorPanels.curvePreview.previewLineOnly")
            }
            reset={
              <FieldReset
                field="preview-line-only"
                label={
                  isNoiseTarget
                    ? t("editorPanels.curvePreview.previewNoiseOnly")
                    : t("editorPanels.curvePreview.previewLineOnly")
                }
                dirty={state.previewLineOnly !== CURVE_PREVIEW_RESET_DEFAULTS.previewLineOnly}
                onReset={() =>
                  updateCurvePreview({
                    previewLineOnly: CURVE_PREVIEW_RESET_DEFAULTS.previewLineOnly,
                  })
                }
              />
            }
            control={(id) => (
              <Input
                id={id}
                className="curve-preview-line-only"
                type="checkbox"
                checked={state.previewLineOnly}
                onChange={(event) =>
                  updateCurvePreview({ previewLineOnly: event.currentTarget.checked })
                }
              />
            )}
          />
          <FieldRow
            layout="inline"
            density="compact"
            label={t("editorPanels.curvePreview.loopEnabled")}
            idPrefix="curve-loop-enabled"
            reset={
              <FieldReset
                field="loop-ab"
                label={t("editorPanels.curvePreview.loopEnabled")}
                dirty={state.loopEnabled !== CURVE_PREVIEW_RESET_DEFAULTS.loopEnabled}
                onReset={() =>
                  updateCurvePreview({ loopEnabled: CURVE_PREVIEW_RESET_DEFAULTS.loopEnabled })
                }
              />
            }
            control={(id, describedBy) => (
              <Input
                id={id}
                className="curve-loop-enabled"
                type="checkbox"
                aria-describedby={describedBy}
                checked={state.loopEnabled}
                onChange={(event) =>
                  updateCurvePreview({ loopEnabled: event.currentTarget.checked })
                }
              />
            )}
          />
        </section>
        <FooterBar className="curve-actions">
          <FooterActions>
            <Button
              type="button"
              variant="solid"
              className="curve-generate"
              title={targetError || connectionWarning || undefined}
              disabled={!session}
              data-validation-state={generateIncomplete ? "incomplete" : undefined}
              onClick={(event) => generate(event.currentTarget)}
            >
              {t("editorPanels.curvePreview.generateCurve")}
            </Button>
          </FooterActions>
        </FooterBar>
      </div>
      {active && equationEditorAxis ? (
        <EquationEditorModal
          open
          axis={equationEditorAxis}
          targetKind={isNoiseTarget ? "noise" : "line"}
          value={
            equationEditorAxis === "x" ? state.equation.xExpression : state.equation.yExpression
          }
          onChange={(value) =>
            updateEquation(
              equationEditorAxis === "x" ? { xExpression: value } : { yExpression: value },
            )
          }
          onClose={() => setEquationEditorAxis(null)}
        />
      ) : null}
    </>
  );
}
