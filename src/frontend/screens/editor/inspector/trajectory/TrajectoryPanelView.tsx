/**
 * The trajectory pane's layout: start and end beats, segment count, preview
 * canvas, apply/edit actions, and the presets section.
 *
 * Options arrive already parsed and changes leave as callbacks, so the view owns
 * no chart edit and no event construction.
 */
import type { RefCallback } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FieldRows } from "../../../../../design/components/field/FieldRows.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { t } from "../../../../../i18n/index.ts";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
import type { Beat } from "../../../../../core/global/chart/timing/beat.ts";
import type { TrajectorySplitSettings } from "../../../../../core/global/chart/trajectory/trajectorySimplify.ts";
import { TrajectoryFieldsView } from "./TrajectoryFieldsView.tsx";
import {
  TrajectoryPresetsView,
  type TrajectoryPresetsViewProps,
} from "./TrajectoryPresetsView.tsx";
import type { TrajectoryOptionBag } from "./trajectoryPanelControls.ts";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";

/** Props the trajectory pane model supplies to its view. */
export interface TrajectoryPanelViewProps {
  startTime: Beat;
  endTime: Beat;
  options: TrajectoryOptionBag;
  segments: number;
  splitSettings: TrajectorySplitSettings;
  replace?: boolean;
  enabled: boolean;
  animate: boolean;
  editing: boolean;
  status: string;
  statusError: boolean;
  applyDisabled: boolean;
  previewCanvasRef: RefCallback<HTMLCanvasElement>;
  statusRef: RefCallback<HTMLParagraphElement>;
  fieldsRevision: number;
  optionsRevision: number;
  onFieldsChange(values: Record<string, unknown>): void;
  onEnabledChange(value: boolean): void;
  onAnimateChange(value: boolean): void;
  onApply(): string | null;
  onSplit(): void;
  presets: TrajectoryPresetsViewProps;
}

/** Renders the trajectory form, preview canvas, presets, and footer actions. */
export function TrajectoryPanelView({
  startTime,
  endTime,
  options,
  segments,
  splitSettings,
  replace,
  enabled,
  animate,
  editing,
  status,
  applyDisabled,
  previewCanvasRef,
  statusRef,
  fieldsRevision,
  optionsRevision,
  onFieldsChange,
  onEnabledChange,
  onAnimateChange,
  onApply,
  onSplit,
  presets,
}: TrajectoryPanelViewProps) {
  /** Report the current trajectory form problem beside the apply action. */
  const submit = (anchor: HTMLElement) => {
    const message = applyDisabled ? status : onApply();
    if (!message) {
      return;
    }
    const container = anchor.closest(".trajectory-panel") ?? anchor.closest(".inspector-body");
    const matching = (selector: string) =>
      Array.from(container?.querySelectorAll<HTMLElement>(selector) ?? []);
    const controls =
      message === t("editor.commands.trajectoryCommands.error.occupiedRange")
        ? [
            ...matching('[data-inspector-field="startTime"] input'),
            ...matching('[data-inspector-field="endTime"] input'),
            ...matching('input[data-key="replace"]'),
          ]
        : message === t("editor.commands.trajectoryCommands.error.trajectoryRange")
          ? [
              ...matching('[data-inspector-field="startTime"] input'),
              ...matching('[data-inspector-field="endTime"] input'),
            ]
          : message === t("editor.commands.trajectoryCommands.error.segments")
            ? matching('input[data-key="segments"]')
            : [
                ...matching('[aria-invalid="true"]'),
                ...matching('input[data-key="parametersJson"]'),
              ];
    reportValidationIssues(
      anchor,
      controls.length > 0
        ? controls.map((control) => ({ control, message }))
        : [{ control: anchor, message }],
    );
  };
  return (
    <div className="trajectory-panel">
      <div className="trajectory-scroll">
        <TrajectoryFieldsView
          startTime={startTime}
          endTime={endTime}
          options={options}
          segments={segments}
          splitSettings={splitSettings}
          replace={replace}
          fieldsRevision={fieldsRevision}
          optionsRevision={optionsRevision}
          onChange={onFieldsChange}
        />
        <FieldRows>
          <FieldRow
            layout="inline"
            density="compact"
            label={t("editorPanels.trajectory.field.enabled")}
            control={(id) => (
              <Input
                id={id}
                data-key="enabled"
                type="checkbox"
                checked={enabled}
                onChange={(event) => onEnabledChange(event.currentTarget.checked)}
              />
            )}
          />
          <FieldRow
            layout="inline"
            density="compact"
            label={t("editorPanels.trajectory.field.animate")}
            control={(id) => (
              <Input
                id={id}
                data-key="animate"
                type="checkbox"
                checked={animate}
                onChange={(event) => onAnimateChange(event.currentTarget.checked)}
              />
            )}
          />
        </FieldRows>
        <canvas
          ref={previewCanvasRef}
          width={500}
          height={240}
          className="trajectory-preview"
          role="img"
          aria-label={t("editorPanels.trajectory.previewLabel")}
        />
        <p ref={statusRef} className="hint" role="status">
          {status}
        </p>
        <TrajectoryPresetsView {...presets} />
      </div>
      <FooterBar className="trajectory-footer">
        <FooterActions>
          <Button
            type="button"
            variant="outlined"
            data-tip-desc={t("editorPanels.trajectory.splitHint")}
            hidden={!editing}
            onClick={onSplit}
          >
            {t("editorPanels.trajectory.split")}
          </Button>
          <Button
            type="button"
            variant="solid"
            data-tip-desc={t("editorPanels.trajectory.applyHint")}
            data-validation-state={applyDisabled ? "incomplete" : undefined}
            onClick={(event) => submit(event.currentTarget)}
          >
            {editing
              ? t("editorPanels.trajectory.applyEdit")
              : t("editorPanels.trajectory.applyCreate")}
          </Button>
        </FooterActions>
      </FooterBar>
    </div>
  );
}
