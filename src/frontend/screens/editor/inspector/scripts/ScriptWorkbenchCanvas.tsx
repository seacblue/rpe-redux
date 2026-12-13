/**
 * Renders the script workbench canvas, screen-space editor overlay, viewport
 * controls, and action rails.
 *
 * The parent owns compiler, selection, drag, and editor state. This component
 * owns only the surface composition, keeping visual changes independent from
 * the interaction model.
 */

import { createPortal } from "react-dom";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
  WheelEvent as ReactWheelEvent,
} from "react";

import type { FormattedScriptDiagnostic } from "../../../../../core/extensions/compiler/diagnosticMessages.ts";
import type { EntityTargetCandidate } from "../../../../../core/extensions/compiler/entityTargets.ts";
import type {
  ExtensionScriptStep,
  StepScopeBinding,
  StepValueType,
} from "../../../../../core/extensions/steps.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Modal } from "../../../../../design/components/modal/Modal.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

import type { EmbeddedEditorPosition, InsertionTarget } from "./scriptEditorModel.ts";
import type {
  BlockLayout,
  DragGhostPosition,
  DropTarget,
  EntityTargetCandidatesByEntity,
  ExpressionPath,
  StepPath,
  StepValidationFeedback,
} from "./scriptEditorTypes.ts";
import { NodePalette, StepList } from "./scriptFlowBlocks.tsx";
import { ScriptDragGhost } from "./scriptFlowNodes.tsx";
import { StepEditorSurface } from "./scriptNodeEditors.tsx";
import { ScriptActionLibrary } from "./ScriptActionLibrary.tsx";

type CanvasTransform = { readonly x: number; readonly y: number; readonly scale: number };

/** Input props for the script workbench canvas presentation layer. */
export type ScriptWorkbenchCanvasProps = {
  readonly steps: readonly ExtensionScriptStep[];
  readonly readOnly: boolean;
  readonly existingPath: StepPath | null;
  readonly layout: BlockLayout;
  readonly canvasTransform: CanvasTransform;
  readonly draggingId: string | null;
  readonly draggingCount?: number;
  readonly dropTarget: DropTarget | null;
  readonly dragGhostHeight: number | null;
  readonly editorKey: string;
  readonly currentStep?: ExtensionScriptStep;
  readonly activeBindings: readonly StepScopeBinding[];
  readonly variableNames: readonly string[];
  readonly variableTypes: ReadonlyMap<string, StepValueType>;
  readonly targetCandidates: readonly EntityTargetCandidate[];
  readonly targetCandidatesByEntity?: EntityTargetCandidatesByEntity;
  readonly parameterNames?: readonly string[];
  readonly stepDiagnostics?: readonly FormattedScriptDiagnostic[];
  readonly validateStepDetails?: (step: ExtensionScriptStep) => StepValidationFeedback;
  readonly activeExpressionPart?: ExpressionPath;
  readonly onEditorDirtyChange?: (dirty: boolean) => void;
  readonly viewportBounds?: { readonly width: number; readonly height: number };
  readonly validObjectIds?: ReadonlySet<ChartObjectId>;
  readonly connectorPath: string | null;
  readonly dragGhostStep: ExtensionScriptStep | null;
  readonly dragGhostWidth: number | null;
  readonly dragGhostSource: HTMLElement | null;
  readonly dragGhostPosition: DragGhostPosition | null;
  readonly editorPosition: EmbeddedEditorPosition | null;
  readonly editorDragging: boolean;
  readonly editorClosing: boolean;
  readonly actionHost?: HTMLElement | null;
  readonly paletteOpen: boolean;
  readonly activeTargets: readonly InsertionTarget[];
  readonly selectedTarget: InsertionTarget;
  readonly editorContainerRef?: RefObject<HTMLDivElement | null>;
  readonly flowViewportRef: RefObject<HTMLDivElement | null>;
  readonly flowSurfaceRef: RefObject<HTMLDivElement | null>;
  readonly unsavedPromptOpen?: boolean;
  onKeepEditing?(): void;
  onDiscardEdits?(): void;
  onZoomIn?(): void;
  onZoomOut?(): void;
  onZoomFit?(): void;
  onZoomReset?(): void;
  onCanvasPointerDown(event: ReactPointerEvent<HTMLDivElement>): void;
  onCanvasPointerMove(event: ReactPointerEvent<HTMLDivElement>): void;
  onCanvasPointerUp(event: ReactPointerEvent<HTMLDivElement>): void;
  onCanvasWheel?(event: ReactWheelEvent<HTMLDivElement>): void;
  onEdit(path: StepPath, expressionPath?: ExpressionPath): void;
  onExpressionFocus(path: ExpressionPath): void;
  onPositionChange(position: EmbeddedEditorPosition): void;
  onDraggingChange(dragging: boolean): void;
  onCloseEditor(): void;
  onEditorCloseAnimationEnd(): void;
  onApplyEditor(step: ExtensionScriptStep): void;
  validateEditorStep(step: ExtensionScriptStep): boolean;
  onInsertionTargetChange(target: InsertionTarget): void;
  onChooseNode(step: ExtensionScriptStep): void;
  onStartPaletteDrag(step: ExtensionScriptStep, event: ReactPointerEvent<HTMLElement>): void;
  onTogglePalette(): void;
  onDeleteSelection(): void;
  onEditorKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void;
};

/** Render the canvas, screen-space step editor, viewport controls, and action rail. */
export function ScriptWorkbenchCanvas({
  steps,
  readOnly,
  existingPath,
  layout,
  canvasTransform,
  draggingId,
  draggingCount = 1,
  dropTarget,
  dragGhostHeight,
  editorKey,
  currentStep,
  activeBindings,
  variableNames,
  variableTypes,
  targetCandidates,
  targetCandidatesByEntity,
  parameterNames,
  stepDiagnostics,
  validateStepDetails,
  activeExpressionPart,
  onEditorDirtyChange,
  viewportBounds,
  validObjectIds,
  connectorPath,
  dragGhostStep,
  dragGhostWidth,
  dragGhostSource,
  dragGhostPosition,
  editorPosition,
  editorDragging,
  editorClosing,
  actionHost,
  paletteOpen,
  activeTargets,
  selectedTarget,
  editorContainerRef,
  flowViewportRef,
  flowSurfaceRef,
  unsavedPromptOpen = false,
  onKeepEditing,
  onDiscardEdits,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  onZoomReset,
  onCanvasPointerDown,
  onCanvasPointerMove,
  onCanvasPointerUp,
  onEdit,
  onExpressionFocus,
  onPositionChange,
  onDraggingChange,
  onCloseEditor,
  onEditorCloseAnimationEnd,
  onApplyEditor,
  validateEditorStep,
  onInsertionTargetChange,
  onChooseNode,
  onStartPaletteDrag,
  onTogglePalette,
  onDeleteSelection,
  onEditorKeyDown,
}: ScriptWorkbenchCanvasProps) {
  const { t } = useTranslation();
  const zoomPercent = Math.round(canvasTransform.scale * 100);

  return (
    <div
      ref={editorContainerRef}
      className="redux-script-native-editor"
      data-redux-local-shortcuts="true"
      tabIndex={0}
      aria-label={t("workspace.scripts.studio.editor.ariaLabel" as never)}
      onKeyDown={onEditorKeyDown}
    >
      <div
        className={`redux-script-flow-scroll${draggingId && !dropTarget ? " is-drag-over-outside" : ""}`}
        ref={flowViewportRef}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={onCanvasPointerUp}
        onPointerCancel={onCanvasPointerUp}
      >
        <div
          className="redux-script-flow-canvas-surface"
          ref={flowSurfaceRef}
          style={{
            transform: `translate(${canvasTransform.x}px, ${canvasTransform.y}px) scale(${canvasTransform.scale})`,
          }}
        >
          <StepList
            steps={steps}
            readOnly={readOnly}
            selectedPath={existingPath}
            layout={layout}
            onEdit={onEdit}
          />
          {connectorPath && (
            <svg className="redux-script-connector-layer" aria-hidden="true" focusable="false">
              <path d={connectorPath} pathLength={1} />
            </svg>
          )}
          {dragGhostStep && draggingId && dragGhostWidth !== null && (
            <ScriptDragGhost
              step={dragGhostStep}
              width={dragGhostWidth}
              height={dragGhostHeight ?? 0}
              sourceElement={dragGhostSource}
              position={dragGhostPosition}
              dragCount={draggingCount}
            />
          )}
          {draggingId && dropTarget && dragGhostPosition && (
            <div
              className={`redux-script-drag-intent ${(dropTarget.pathPrefix?.length ?? 0) > 0 ? "is-nested" : "is-same-level"}`}
              data-script-drag-intent={
                (dropTarget.pathPrefix?.length ?? 0) > 0 ? "nested" : "same-level"
              }
              style={{
                left: dragGhostPosition.x,
                top: dragGhostPosition.y,
              }}
              role="status"
            >
              <span className="redux-script-drag-intent-line" aria-hidden="true" />
            </div>
          )}
        </div>
        <div className="redux-script-flow-editor-layer">
          {currentStep && editorPosition && (
            <StepEditorSurface
              key={editorKey}
              step={currentStep}
              isNew={false}
              readOnly={readOnly}
              bindings={activeBindings}
              variables={variableNames}
              variableTypes={variableTypes}
              targetCandidates={targetCandidates}
              targetCandidatesByEntity={targetCandidatesByEntity}
              parameterNames={parameterNames}
              stepDiagnostics={stepDiagnostics}
              validateStepDetails={validateStepDetails}
              activeExpressionPart={activeExpressionPart}
              onDirtyChange={onEditorDirtyChange}
              viewportBounds={viewportBounds}
              validObjectIds={validObjectIds}
              position={editorPosition}
              positionReady={editorPosition !== null}
              isDragging={editorDragging}
              isClosing={editorClosing}
              canvasScale={1}
              onPositionChange={onPositionChange}
              onDraggingChange={onDraggingChange}
              onExpressionFocus={onExpressionFocus}
              onClose={onCloseEditor}
              onCloseAnimationEnd={onEditorCloseAnimationEnd}
              onApply={onApplyEditor}
              validateStep={validateEditorStep}
              connected={true}
            />
          )}
        </div>
        {draggingId && !dropTarget && (
          <div className="redux-script-drag-outside-hint" role="status">
            {t("workspace.scripts.studio.drag.outsideHint" as never)}
          </div>
        )}
        {readOnly && (
          <div className="redux-script-readonly-banner">
            {t("workspace.scripts.studio.canvas.readOnlyBanner" as never)}
          </div>
        )}
      </div>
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
        <Button
          type="button"
          size="sm"
          variant="plain"
          className="redux-script-canvas-zoom-readout"
          aria-label={t("workspace.scripts.studio.zoom.reset" as never)}
          data-tip-title={t("workspace.scripts.studio.zoom.reset" as never)}
          onClick={onZoomReset}
        >
          {t("workspace.scripts.studio.zoom.percent" as never, { percent: zoomPercent })}
        </Button>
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
      {!readOnly && (
        <div className="redux-script-flow-actions">
          {actionHost &&
            createPortal(
              <ScriptActionLibrary
                busy={false}
                choose={onChooseNode}
                startDrag={onStartPaletteDrag}
                targets={activeTargets}
                selectedTarget={selectedTarget}
                onTargetChange={onInsertionTargetChange}
              />,
              actionHost,
            )}
          {(!actionHost || paletteOpen) && (
            <div className="redux-script-add-anchor">
              {paletteOpen ? (
                <NodePalette
                  targets={activeTargets}
                  selectedTarget={selectedTarget}
                  onTargetChange={onInsertionTargetChange}
                  onChoose={onChooseNode}
                  onStartDrag={onStartPaletteDrag}
                />
              ) : null}
              {!actionHost && (
                <IconButton
                  icon="plus"
                  size="small"
                  variant="solid"
                  label={t("workspace.scripts.studio.addNode" as never)}
                  className={`redux-script-flow-add${paletteOpen ? " is-active" : ""}${currentStep ? " is-editor-open" : ""}`}
                  onClick={onTogglePalette}
                />
              )}
            </div>
          )}
          <IconButton
            icon="trash"
            size="small"
            variant="danger"
            label={t("workspace.scripts.studio.deleteNode" as never)}
            className="redux-script-flow-delete"
            disabled={!existingPath && layout.selectedIds.size === 0}
            onClick={onDeleteSelection}
          />
        </div>
      )}
      <Modal
        open={unsavedPromptOpen}
        role="alertdialog"
        label={t("workspace.scripts.studio.unsaved.title" as never)}
        description={t("workspace.scripts.studio.unsaved.body" as never)}
        onClose={() => onKeepEditing?.()}
        actions={
          <>
            <Button type="button" variant="outlined" onClick={() => onKeepEditing?.()}>
              {t("workspace.scripts.studio.unsaved.keep" as never)}
            </Button>
            <Button type="button" variant="danger" onClick={() => onDiscardEdits?.()}>
              {t("workspace.scripts.studio.unsaved.discard" as never)}
            </Button>
          </>
        }
      />
    </div>
  );
}
