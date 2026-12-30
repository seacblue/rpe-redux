/** Render the canvas zoom controls and floating action palette controls. */
import type { PointerEvent as ReactPointerEvent } from "react";

import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { InsertionTarget } from "./scriptEditorModel.ts";
import type { StepPath } from "./scriptEditorTypes.ts";
import { NodePalette } from "./scriptFlowBlocks.tsx";

/** The action rail stays shallow: it delegates all editing to parent callbacks. */
export function ScriptCanvasActionRail({
  zoomPercent,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  readOnly,
  macroRecording,
  onStartMacroRecording,
  onChooseNode,
  onStartPaletteDrag,
  onCreateParameter,
  onCreateProcedure,
  activeTargets,
  selectedTarget,
  onInsertionTargetChange,
  paletteOpen,
  onTogglePalette,
  currentStepOpen,
  existingPath,
  selectedIds,
  onDeleteSelection,
}: {
  zoomPercent: number;
  onZoomIn?(): void;
  onZoomOut?(): void;
  onZoomFit?(): void;
  readOnly: boolean;
  macroRecording: boolean;
  onStartMacroRecording?(): void;
  onChooseNode(step: ExtensionScriptStep): void;
  onStartPaletteDrag(step: ExtensionScriptStep, event: ReactPointerEvent<HTMLElement>): void;
  onCreateParameter?: () => void;
  onCreateProcedure?(): void;
  activeTargets: readonly InsertionTarget[];
  selectedTarget: InsertionTarget;
  onInsertionTargetChange(target: InsertionTarget): void;
  paletteOpen: boolean;
  onTogglePalette(): void;
  currentStepOpen: boolean;
  existingPath: StepPath | null;
  selectedIds: ReadonlySet<string>;
  onDeleteSelection(): void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div
        className="redux-script-canvas-controls"
        role="toolbar"
        aria-label={t("workspace.scripts.studio.canvas.controls" as never)}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <IconButton
          icon="minus"
          size="small"
          variant="plain"
          label={t("workspace.scripts.studio.zoom.out" as never)}
          onClick={onZoomOut}
        />
        <span
          className="redux-script-canvas-zoom-readout"
          aria-label={t("workspace.scripts.studio.zoom.percent" as never, {
            percent: zoomPercent,
          })}
        >
          {zoomPercent}%
        </span>
        <IconButton
          icon="plus"
          size="small"
          variant="plain"
          label={t("workspace.scripts.studio.zoom.in" as never)}
          onClick={onZoomIn}
        />
        <IconButton
          icon="maximize"
          size="small"
          variant="plain"
          label={t("workspace.scripts.studio.zoom.fit" as never)}
          onClick={onZoomFit}
        />
      </div>
      <div className="redux-script-flow-actions">
        {!readOnly && (
          <IconButton
            icon="clapperboard"
            size="small"
            variant={macroRecording ? "danger" : "solid"}
            label={t("editorPanels.macroRecorder.record" as never)}
            className={`redux-script-flow-record${macroRecording ? " is-recording" : ""}`}
            onClick={onStartMacroRecording}
          />
        )}
        <div className="redux-script-add-anchor">
          {!readOnly && paletteOpen ? (
            <NodePalette
              targets={activeTargets}
              selectedTarget={selectedTarget}
              onTargetChange={onInsertionTargetChange}
              onChoose={onChooseNode}
              onStartDrag={onStartPaletteDrag}
              onCreateProcedure={onCreateProcedure}
              onCreateParameter={onCreateParameter}
            />
          ) : null}
          <IconButton
            icon="plus"
            size="small"
            variant="solid"
            label={t("workspace.scripts.studio.addNode" as never)}
            disabled={readOnly}
            className={`redux-script-flow-add${paletteOpen ? " is-active" : ""}${currentStepOpen ? " is-editor-open" : ""}`}
            onClick={onTogglePalette}
          />
        </div>
        <IconButton
          icon="trash"
          size="small"
          variant="danger"
          label={t("workspace.scripts.studio.deleteNode" as never)}
          className="redux-script-flow-delete"
          disabled={readOnly || (!existingPath && selectedIds.size === 0)}
          onClick={onDeleteSelection}
        />
      </div>
    </>
  );
}
