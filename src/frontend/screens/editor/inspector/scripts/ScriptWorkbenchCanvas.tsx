/**
 * Renders the script workbench canvas, screen-space editor overlay, viewport
 * controls, and action rails.
 *
 * The parent owns compiler, selection, drag, and editor state. This component
 * owns only the surface composition, keeping visual changes independent from
 * the interaction model.
 */

import { createPortal } from "react-dom";
import { useEffect, useMemo, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
  WheelEvent as ReactWheelEvent,
} from "react";

import type { FormattedScriptDiagnostic } from "../../../../../core/scripts/compiler/diagnosticMessages.ts";
import type { EntityTargetCandidate } from "../../../../../core/scripts/compiler/entityTargets.ts";
import {
  parameterKeys,
  type ExtensionParameter,
  type ExtensionParameterSchema,
} from "../../../../../core/scripts/parameters.ts";
import type { ExtensionText } from "../../../../../core/scripts/i18n.ts";
import type {
  ExtensionScriptStep,
  StepScopeBinding,
  StepValueType,
} from "../../../../../core/scripts/steps.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Modal } from "../../../../../design/components/modal/Modal.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

import type { EmbeddedEditorPosition, InsertionTarget } from "./scriptEditorModel.ts";
import type {
  BlockLayout,
  EntityTargetCandidatesByEntity,
  ExpressionPath,
  StepPath,
  StepValidationFeedback,
} from "./scriptEditorTypes.ts";
import { NodePalette, StepList } from "./scriptFlowBlocks.tsx";
import { ScriptDragGhost, SummaryGroup } from "./scriptFlowNodes.tsx";
import { StepEditorSurface } from "./scriptNodeEditors.tsx";
import { ScriptActionLibrary } from "./ScriptActionLibrary.tsx";
import { ScriptParameterPopover } from "./ScriptParameterPopover.tsx";
import {
  addScriptParameter,
  countScriptParameterReferences,
  createScriptParameter,
  nextScriptParameterName,
  removeScriptParameter,
  updateScriptParameter,
} from "./scriptParameterModel.ts";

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
  readonly dragGhostHeight: number | null;
  readonly editorKey: string;
  readonly currentStep?: ExtensionScriptStep;
  readonly activeBindings: readonly StepScopeBinding[];
  readonly variableNames: readonly string[];
  readonly variableTypes: ReadonlyMap<string, StepValueType>;
  readonly targetCandidates: readonly EntityTargetCandidate[];
  readonly targetCandidatesByEntity?: EntityTargetCandidatesByEntity;
  readonly parameterNames?: readonly string[];
  readonly parameters?: ExtensionParameterSchema;
  readonly resolveParameterText?: (text: ExtensionText) => string;
  readonly onChangeParameters?: (next: ExtensionParameterSchema | undefined) => void;
  readonly onRenameParameter?: (
    oldName: string,
    newName: string,
    nextSchema: ExtensionParameterSchema,
  ) => void;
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
  readonly editorPosition: EmbeddedEditorPosition | null;
  readonly editorDragging: boolean;
  readonly editorClosing: boolean;
  readonly actionHost?: HTMLElement | null;
  readonly paletteOpen: boolean;
  readonly activeTargets: readonly InsertionTarget[];
  readonly selectedTarget: InsertionTarget;
  readonly macroRecording?: boolean;
  readonly editorContainerRef?: RefObject<HTMLDivElement | null>;
  readonly flowViewportRef: RefObject<HTMLDivElement | null>;
  readonly flowSurfaceRef: RefObject<HTMLDivElement | null>;
  readonly unsavedPromptOpen?: boolean;
  onKeepEditing?(): void;
  onDiscardEdits?(): void;
  onZoomIn?(): void;
  onZoomOut?(): void;
  onZoomFit?(): void;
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
  onStartMacroRecording?(): void;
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
  dragGhostHeight,
  editorKey,
  currentStep,
  activeBindings,
  variableNames,
  variableTypes,
  targetCandidates,
  targetCandidatesByEntity,
  parameterNames,
  parameters,
  resolveParameterText,
  onChangeParameters,
  onRenameParameter,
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
  editorPosition,
  editorDragging,
  editorClosing,
  actionHost,
  paletteOpen,
  activeTargets,
  selectedTarget,
  macroRecording = false,
  editorContainerRef,
  flowViewportRef,
  flowSurfaceRef,
  unsavedPromptOpen = false,
  onKeepEditing,
  onDiscardEdits,
  onZoomIn,
  onZoomOut,
  onZoomFit,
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
  onStartMacroRecording,
  onEditorKeyDown,
}: ScriptWorkbenchCanvasProps) {
  const { t, tRaw } = useTranslation();
  const [activeParameter, setActiveParameter] = useState<{
    readonly index: number;
    readonly name: string;
    readonly anchor: HTMLElement;
    readonly autoFocus: boolean;
  } | null>(null);
  const [pendingParameterFocus, setPendingParameterFocus] = useState<{
    readonly name: string;
    readonly autoFocus: boolean;
  } | null>(null);
  const parameterEntries = useMemo(
    () =>
      parameters
        ? parameterKeys(parameters).map((name) => [name, parameters.parameters[name]] as const)
        : [],
    [parameters],
  );
  const editableParameters = !readOnly && onChangeParameters !== undefined;
  const referenceCounts = useMemo(() => countScriptParameterReferences(steps), [steps]);
  const zoomPercent = Math.round(canvasTransform.scale * 100);

  useEffect(() => {
    if (!pendingParameterFocus) {
      return;
    }
    const node = flowSurfaceRef.current?.querySelector<HTMLElement>(
      `[data-script-parameter-node="${pendingParameterFocus.name}"]`,
    );
    if (!node) {
      return;
    }
    setActiveParameter({
      index: parameterEntries.findIndex(([name]) => name === pendingParameterFocus.name),
      name: pendingParameterFocus.name,
      anchor: node,
      autoFocus: pendingParameterFocus.autoFocus,
    });
    setPendingParameterFocus(null);
  }, [flowSurfaceRef, parameterEntries, pendingParameterFocus]);

  const createParameter = (): void => {
    if (!editableParameters || !onChangeParameters) {
      return;
    }
    const name = nextScriptParameterName(parameters);
    setActiveParameter(null);
    onChangeParameters(addScriptParameter(parameters, name, createScriptParameter("number")));
    setPendingParameterFocus({ name, autoFocus: true });
  };

  const editParameter = (name: string, next: ExtensionParameter): void => {
    if (!editableParameters || !onChangeParameters || !parameters) {
      return;
    }
    onChangeParameters(updateScriptParameter(parameters, name, next));
  };

  const renameParameter = (
    oldName: string,
    newName: string,
    nextSchema: ExtensionParameterSchema,
  ): void => {
    if (!editableParameters) {
      return;
    }
    if (onRenameParameter) {
      onRenameParameter(oldName, newName, nextSchema);
    } else {
      onChangeParameters?.(nextSchema);
    }
    setActiveParameter((current) =>
      current && current.name === oldName ? { ...current, name: newName } : current,
    );
  };

  const removeParameter = (name: string): void => {
    if (!editableParameters || !onChangeParameters || !parameters) {
      return;
    }
    setActiveParameter(null);
    onChangeParameters(removeScriptParameter(parameters, name));
  };

  const activeEntry = activeParameter
    ? parameterEntries.find(([name]) => name === activeParameter.name)
    : undefined;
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
        className="redux-script-flow-scroll"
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
          {parameterEntries.length > 0 && (
            <div
              className="redux-script-parameter-flow"
              role="group"
              aria-label={t("workspace.scripts.studio.parameters.title" as never)}
            >
              {parameterEntries.map(([name, parameter], index) => (
                <div
                  key={index}
                  className="redux-script-parameter-flow-row"
                  data-script-parameter-root={name}
                >
                  <Button
                    type="button"
                    variant="plain"
                    className={`redux-script-flow-node redux-script-parameter-node${activeParameter?.name === name ? " is-selected" : ""}`}
                    aria-haspopup="dialog"
                    aria-expanded={activeParameter?.name === name}
                    data-script-parameter-node={name}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (activeParameter?.name === name) {
                        setActiveParameter(null);
                        return;
                      }
                      setActiveParameter({
                        index,
                        name,
                        anchor: event.currentTarget,
                        autoFocus: false,
                      });
                    }}
                  >
                    <SummaryGroup>
                      <span>{tRaw("workspace.scripts.studio.node.defineParameter")}</span>{" "}
                      <code className="redux-script-code-label" translate="no">
                        {name} ·{" "}
                        {tRaw(`workspace.scripts.studio.parameters.kind.${parameter.kind}`)}
                      </code>
                    </SummaryGroup>
                  </Button>
                </div>
              ))}
            </div>
          )}
          <StepList
            steps={steps}
            readOnly={readOnly}
            selectedPath={existingPath}
            layout={layout}
            onEdit={onEdit}
          />
          {connectorPath && (
            <svg className="redux-script-connector-layer" aria-hidden="true" focusable="false">
              <path d={connectorPath} />
            </svg>
          )}
          {dragGhostStep && draggingId && dragGhostWidth !== null && (
            <ScriptDragGhost
              step={dragGhostStep}
              width={dragGhostWidth}
              height={dragGhostHeight ?? 0}
              sourceElement={dragGhostSource}
              dragCount={draggingCount}
            />
          )}
          {layout.dropPreview && (
            <div
              className="redux-script-drop-line"
              data-script-drop-line="true"
              aria-hidden="true"
              style={{
                transform: `translate3d(${layout.dropPreview.left}px, ${layout.dropPreview.top}px, 0)`,
                width: `${layout.dropPreview.width}px`,
              }}
            />
          )}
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
          </div>
        </div>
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
        {!readOnly &&
          actionHost &&
          createPortal(
            <ScriptActionLibrary
              busy={false}
              choose={onChooseNode}
              startDrag={onStartPaletteDrag}
              onCreateParameter={editableParameters ? createParameter : undefined}
              targets={activeTargets}
              selectedTarget={selectedTarget}
              onTargetChange={onInsertionTargetChange}
            />,
            actionHost,
          )}
        {(!actionHost || readOnly || paletteOpen) && (
          <div className="redux-script-add-anchor">
            {!readOnly && paletteOpen ? (
              <NodePalette
                targets={activeTargets}
                selectedTarget={selectedTarget}
                onTargetChange={onInsertionTargetChange}
                onChoose={onChooseNode}
                onStartDrag={onStartPaletteDrag}
                onCreateParameter={
                  editableParameters
                    ? () => {
                        createParameter();
                        onTogglePalette();
                      }
                    : undefined
                }
              />
            ) : null}
            {(!actionHost || readOnly) && (
              <IconButton
                icon="plus"
                size="small"
                variant="solid"
                label={t("workspace.scripts.studio.addNode" as never)}
                disabled={readOnly}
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
          disabled={readOnly || (!existingPath && layout.selectedIds.size === 0)}
          onClick={onDeleteSelection}
        />
      </div>
      {activeParameter && activeEntry && parameters && (
        <ScriptParameterPopover
          key={activeParameter.index}
          name={activeParameter.name}
          parameter={activeEntry[1]}
          schema={parameters}
          readOnly={!editableParameters}
          usageCount={referenceCounts.get(activeParameter.name) ?? 0}
          resolveParameterText={resolveParameterText}
          anchor={activeParameter.anchor}
          autoFocusName={activeParameter.autoFocus}
          onChangeParameter={(next) => editParameter(activeParameter.name, next)}
          onRenameParameter={renameParameter}
          onRemoveParameter={() => removeParameter(activeParameter.name)}
          onClose={() => setActiveParameter(null)}
        />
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
