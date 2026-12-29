/**
 * Frame for the curve-note pane: the start/end capture buttons, the preview
 * toggle, and the shared curve form.
 *
 * Capture mode and field values come from runtime state; the panel never
 * computes the curve or builds events.
 */
import { Button } from "../../../../../design/components/button/Button.tsx";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { beatValue, compareBeats } from "../../../../../core/global/chart/timing/beat.ts";
import { curveNoteValidationIssue } from "../../../../../core/global/chart/editing/curveNotes.ts";
import { curveActions } from "./actions.ts";
import { CurveFieldsView } from "./CurveFieldsView.tsx";
import {
  useEditorRuntime,
  useEditorRuntimeValue,
} from "../../workspace/runtime/composition/EditorRuntime.tsx";
import type { CurveFieldSnapshot, CurvePickMode } from "./model.ts";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";

/** Renders the curve-note pane controls and the shared form. */
export function CurvePanel() {
  const runtime = useEditorRuntime();
  const curvePickMode = useEditorRuntimeValue(
    (runtime) => runtime.ui.curve.pickMode,
    null as CurvePickMode,
  );
  const curveFields = useEditorRuntimeValue(
    (runtime) => runtime.ui.curve.fields,
    null as CurveFieldSnapshot | null,
  );
  const division = runtime?.timeline.viewport.division ?? 4;
  const { t } = useTranslation();
  const draft = curveFields?.values;
  const orderedDraft =
    draft && compareBeats(draft.startTime, draft.endTime) > 0
      ? {
          ...draft,
          startTime: draft.endTime,
          endTime: draft.startTime,
          startX: draft.endX,
          endX: draft.startX,
        }
      : draft;
  const submitIncomplete =
    !orderedDraft ||
    curveNoteValidationIssue({
      ...orderedDraft,
      division,
    }) !== null;
  /** Reports why the current curve draft cannot be generated. */
  const submit = (anchor: HTMLElement) => {
    const message = curveActions.generateCurve();
    if (!message) {
      return;
    }
    const scope = anchor.closest<HTMLElement>(".inspector-pane") ?? document;
    const control = (field: string) =>
      scope.querySelector<HTMLElement>(
        `[data-control="${field}"] :is(input, select, textarea, button)`,
      );
    const values = curveFields?.values;
    const [tooManyPrefix, tooManySuffix] = t("model.curveNotes.tooManyNotes", {
      count: "__COUNT__",
    }).split("__COUNT__");
    let target: HTMLElement | null = null;
    if (message === t("model.curveNotes.invalidRange")) {
      target = control(values && beatValue(values.startTime) < 0 ? "startTime" : "endTime");
    } else if (message === t("model.curveNotes.invalidOptions")) {
      target =
        values && (!Number.isFinite(values.density) || values.density <= 0 || values.density > 1000)
          ? control("density")
          : values && !Number.isFinite(values.endX)
            ? control("endX")
            : control("startX");
    } else if (message === t("model.curveNotes.invalidType")) {
      target =
        values &&
        (!Number.isInteger(values.easingType) || values.easingType < 1 || values.easingType > 29)
          ? scope.querySelector<HTMLElement>(".easing-field-id")
          : control("type");
    } else if (message.startsWith(tooManyPrefix ?? "") && message.endsWith(tooManySuffix ?? "")) {
      target = control("density");
    } else if (message === t("editor.app.curve.nothingToGenerate")) {
      target = control("startTime");
    }
    reportValidationIssues(anchor, [{ control: target, message }]);
  };
  return (
    <>
      {/* Both picks are ordinary secondary actions: the explicit edge keeps the
          buttons distinct from the panel background in every state. */}
      <div className="curve-pick-actions">
        <Button
          variant="outlined"
          onClick={() => curveActions.captureCurveStart()}
          aria-pressed={curvePickMode === "start"}
        >
          {t("chrome.inspector.curveStart")}
        </Button>
        <Button
          variant="outlined"
          onClick={() => curveActions.captureCurveEnd()}
          aria-pressed={curvePickMode === "end"}
        >
          {t("chrome.inspector.curveEnd")}
        </Button>
      </div>
      {curveFields && <CurveFieldsView {...curveFields} />}
      <FooterBar className="curve-actions">
        <FooterActions>
          <Button
            variant="solid"
            data-validation-state={submitIncomplete ? "incomplete" : undefined}
            onClick={(event) => submit(event.currentTarget)}
          >
            {t("chrome.inspector.curveGenerate")}
          </Button>
        </FooterActions>
      </FooterBar>
    </>
  );
}
