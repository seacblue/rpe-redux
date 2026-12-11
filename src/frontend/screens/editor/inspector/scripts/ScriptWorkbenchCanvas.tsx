/**
 * Renders the script workbench canvas and its presentation-level controls.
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

import type {
  ExtensionScriptStep,
  StepScopeBinding,
  StepValueType,
} from "../../../../../core/extensions/steps.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import type { EntityTargetCandidate } from "../../../../../core/extensions/compiler/entityTargets.ts";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

import { type EmbeddedEditorPosition, type InsertionTarget } from "./scriptEditorModel.ts";
import type {
  BlockLayout,
  DragGhostPosition,
  DropTarget,
  ExpressionPath,
  StepPath,
} from "./scriptEditorTypes.ts";
import { NodePalette, StepList } from "./scriptFlowBlocks.tsx";
import { ScriptDragGhost } from "./scriptFlowNodes.tsx";
import { StepEditorSurface } from "./scriptNodeEditors.tsx";
import { ScriptActionLibrary } from "./ScriptActionLibrary.tsx";

type CanvasTransform = { readonly x: number; readonly y: number; readonly scale: number };

export type ScriptWorkbenchCanvasProps = {
  readonly steps: readonly ExtensionScriptStep[];
  readonly readOnly: boolean;
  readonly existingPath: StepPath | null;
  readonly layout: BlockLayout;
  readonly canvasTransform: CanvasTransform;
  readonly draggingId: string | null;
  readonly dropTarget: DropTarget | null;
  readonly dragGhostHeight: number | null;
  readonly editorKey: string;
  readonly currentStep?: ExtensionScriptStep;
  readonly activeBindings: readonly StepScopeBinding[];
  readonly variableNames: readonly string[];
  readonly variableTypes: ReadonlyMap<string, StepValueType>;
  readonly targetCandidates: readonly EntityTargetCandidate[];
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
  readonly flowViewportRef: RefObject<HTMLDivElement | null>;
  readonly flowSurfaceRef: RefObject<HTMLDivElement | null>;
  onCanvasPointerDown(event: ReactPointerEvent<HTMLDivElement>): void;
  onCanvasPointerMove(event: ReactPointerEvent<HTMLDivElement>): void;
  onCanvasPointerUp(event: ReactPointerEvent<HTMLDivElement>): void;
  onCanvasWheel(event: ReactWheelEvent<HTMLDivElement>): void;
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

/** Render the canvas, the embedded editor, and the add/delete action rail. */
export function ScriptWorkbenchCanvas({
  steps,
  readOnly,
  existingPath,
  layout,
  canvasTransform,
  draggingId,
  dropTarget,
  dragGhostHeight,
  editorKey,
  currentStep,
  activeBindings,
  variableNames,
  variableTypes,
  targetCandidates,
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
  flowViewportRef,
  flowSurfaceRef,
  onCanvasPointerDown,
  onCanvasPointerMove,
  onCanvasPointerUp,
  onCanvasWheel,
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

  return (
    <div
      className="redux-script-native-editor"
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
        onWheel={onCanvasWheel}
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
          {currentStep && editorPosition && (
            <StepEditorSurface
              key={editorKey}
              step={currentStep}
              isNew={false}
              bindings={activeBindings}
              variables={variableNames}
              variableTypes={variableTypes}
              targetCandidates={targetCandidates}
              validObjectIds={validObjectIds}
              position={
                editorPosition ?? {
                  x: 16,
                  y: 16,
                  detached: false,
                }
              }
              positionReady={editorPosition !== null}
              isDragging={editorDragging}
              isClosing={editorClosing}
              canvasScale={canvasTransform.scale}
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
          {dragGhostStep && draggingId && dragGhostWidth !== null && (
            <ScriptDragGhost
              step={dragGhostStep}
              width={dragGhostWidth}
              height={dragGhostHeight ?? 0}
              sourceElement={dragGhostSource}
              position={dragGhostPosition}
            />
          )}
          {draggingId && dropTarget && dragGhostPosition && (
            <div
              className={`redux-script-drag-intent ${dropTarget.pathPrefix.length > 0 ? "is-nested" : "is-same-level"}`}
              data-script-drag-intent={dropTarget.pathPrefix.length > 0 ? "nested" : "same-level"}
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
      </div>
      {!readOnly && (
        <div className="redux-script-flow-actions">
          {actionHost &&
            createPortal(
              <ScriptActionLibrary
                busy={false}
                choose={onChooseNode}
                startDrag={onStartPaletteDrag}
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
    </div>
  );
}
