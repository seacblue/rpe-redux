/**
 * Renders the script workbench canvas, screen-space editor overlay, viewport
 * controls, and action rails.
 *
 * The parent owns compiler, selection, drag, and editor state. This component
 * owns only the surface composition, keeping visual changes independent from
 * the interaction model.
 */

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { useTranslation } from "../../../../../i18n/react.ts";

import type { EmbeddedEditorPosition, InsertionTarget } from "./scriptEditorModel.ts";
import type {
  BlockLayout,
  EntityTargetCandidatesByEntity,
  ExpressionPath,
  StepPath,
  StepValidationFeedback,
} from "./scriptEditorTypes.ts";
import {
  flowGroupOffset,
  loadFlowGroupOffsets,
  saveFlowGroupOffsets,
  type FlowGroupOffsets,
} from "./scriptCanvasLayout.ts";
import { placeFlowGroup } from "./scriptFlowLayout.ts";
import { splitRootFlows } from "./scriptProcedures.ts";
import { StepEditorSurface } from "./scriptNodeEditors.tsx";
import { ScriptCanvasActionRail } from "./ScriptCanvasActionRail.tsx";
import { ScriptUnsavedPrompt } from "./ScriptUnsavedPrompt.tsx";
import { ScriptParameterNodes } from "./ScriptParameterNodes.tsx";
import { ScriptFlowGroups } from "./ScriptFlowGroups.tsx";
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

/** Pixels the pointer must travel after capture before a group starts moving. */
const GROUP_DRAG_START_THRESHOLD = 6;

/** Input props for the script workbench canvas presentation layer. */
export type ScriptWorkbenchCanvasProps = {
  readonly scriptId?: string;
  readonly steps: readonly ExtensionScriptStep[];
  readonly readOnly: boolean;
  readonly existingPath: StepPath | null;
  readonly layout: BlockLayout;
  readonly canvasTransform: CanvasTransform;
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
  onCreateProcedure?(): void;
  onEditorKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void;
};

/** Render the canvas, screen-space step editor, viewport controls, and action rail. */
export function ScriptWorkbenchCanvas({
  scriptId = "draft",
  steps,
  readOnly,
  existingPath,
  layout,
  canvasTransform,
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
  onCreateProcedure,
  onEditorKeyDown,
}: ScriptWorkbenchCanvasProps) {
  const { t } = useTranslation();
  const connectorMaskId = `redux-script-connector-mask-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [activeParameter, setActiveParameter] = useState<{
    readonly index: number;
    readonly name: string;
    readonly anchor: HTMLElement;
    readonly autoFocus: boolean;
  } | null>(null);
  const [pressedParameterName, setPressedParameterName] = useState<string | null>(null);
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
  const [flowGroupOffsets, setFlowGroupOffsets] = useState<FlowGroupOffsets>(() =>
    loadFlowGroupOffsets(scriptId),
  );
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [pressedGroupId, setPressedGroupId] = useState<string | null>(null);
  const [draggingGroupId, setDraggingGroupId] = useState<string | null>(null);
  useEffect(() => {
    saveFlowGroupOffsets(scriptId, flowGroupOffsets);
  }, [flowGroupOffsets, scriptId]);
  const groupDragRef = useRef<{
    readonly groupId: string;
    readonly pointerId: number;
    readonly startX: number;
    readonly startY: number;
    readonly originX: number;
    readonly originY: number;
    readonly capture: HTMLElement;
    dragging: boolean;
  } | null>(null);
  const groupStyle = (groupId: string) => {
    const offset = flowGroupOffset(flowGroupOffsets, groupId);
    return { transform: `translate(${offset.x}px, ${offset.y}px)` };
  };
  const beginGroupPointerDrag = (groupId: string, event: ReactPointerEvent<HTMLElement>) => {
    if (
      readOnly ||
      event.button !== 0 ||
      (event.target as HTMLElement).closest("input,button,select,textarea")
    ) {
      return;
    }
    event.stopPropagation();
    setSelectedGroupId(groupId);
    setPressedGroupId(groupId);
    setDraggingGroupId(null);
    const offset = flowGroupOffset(flowGroupOffsets, groupId);
    groupDragRef.current = {
      groupId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
      capture: event.currentTarget,
      dragging: false,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const moveGroupPointerDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const gesture = groupDragRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    event.stopPropagation();
    const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY);
    if (!gesture.dragging && distance < GROUP_DRAG_START_THRESHOLD) {
      return;
    }
    if (!gesture.dragging) {
      gesture.dragging = true;
      setPressedGroupId(gesture.groupId);
      setDraggingGroupId(gesture.groupId);
    }
    const scale = canvasTransform.scale || 1;
    const x = Math.round((gesture.originX + (event.clientX - gesture.startX) / scale) * 10) / 10;
    const y = Math.round((gesture.originY + (event.clientY - gesture.startY) / scale) * 10) / 10;
    setFlowGroupOffsets((current) => ({
      ...current,
      [gesture.groupId]: { x, y },
    }));
  };
  const endGroupPointerDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const gesture = groupDragRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    event.stopPropagation();
    groupDragRef.current = null;
    setPressedGroupId(null);
    setDraggingGroupId(null);
    if (gesture.capture.hasPointerCapture?.(gesture.pointerId)) {
      gesture.capture.releasePointerCapture(gesture.pointerId);
    }
  };
  const flowGroupLayout: BlockLayout = {
    ...layout,
    onBlockPointerDown: (stepId, event) => {
      setSelectedGroupId(null);
      layout.onBlockPointerDown(stepId, event);
    },
    onGroupPointerDown: beginGroupPointerDrag,
    onGroupPointerMove: moveGroupPointerDrag,
    onGroupPointerUp: endGroupPointerDrag,
    onGroupPointerCancel: endGroupPointerDrag,
  };
  const { main: mainSteps, procedures: procedureEntries } = splitRootFlows(steps);
  const procedureIdsKey = procedureEntries.map((entry) => entry.step.id).join("|");
  const knownProcedureIdsRef = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const ids = procedureIdsKey ? procedureIdsKey.split("|") : [];
    const known = knownProcedureIdsRef.current;
    const fresh = known
      ? ids.filter((id) => !known.has(id))
      : ids.filter((id) => flowGroupOffsets[id] === undefined);
    if (fresh.length === 0) {
      knownProcedureIdsRef.current = new Set(ids);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const surface = flowSurfaceRef.current;
      if (!surface) {
        return;
      }
      const surfaceRect = surface.getBoundingClientRect();
      const scale = canvasTransform.scale || 1;
      const groups = [...surface.querySelectorAll<HTMLElement>("[data-script-flow-group]")];
      const freshSet = new Set(fresh);
      const localRect = (group: HTMLElement) => {
        const rect = group.getBoundingClientRect();
        return {
          left: (rect.left - surfaceRect.left) / scale,
          top: (rect.top - surfaceRect.top) / scale,
          width: rect.width / scale,
          height: rect.height / scale,
        };
      };
      const existingGroups = groups.filter(
        (group) => !freshSet.has(group.dataset.scriptFlowGroup ?? ""),
      );
      const obstacles = existingGroups.map(localRect);
      const procedureRects = existingGroups
        .filter((group) => group.dataset.scriptFlowGroup !== "main")
        .map(localRect);
      const next: Record<string, { x: number; y: number }> = {};
      for (const group of groups) {
        const id = group.dataset.scriptFlowGroup ?? "";
        if (!freshSet.has(id)) {
          continue;
        }
        const natural = localRect(group);
        const placement = placeFlowGroup({
          width: natural.width,
          height: natural.height,
          obstacles,
          procedures: procedureRects,
          gap: 64,
        });
        const placed = {
          left: placement.left,
          top: placement.top,
          width: natural.width,
          height: natural.height,
        };
        next[id] = {
          x: Math.round((placed.left - natural.left) * 10) / 10,
          y: Math.round((placed.top - natural.top) * 10) / 10,
        };
        obstacles.push(placed);
        procedureRects.push(placed);
      }
      knownProcedureIdsRef.current = new Set(ids);
      setFlowGroupOffsets((current) => ({ ...current, ...next }));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [procedureIdsKey, canvasTransform.scale, flowGroupOffsets, flowSurfaceRef]);
  const [gotoLinks, setGotoLinks] = useState<
    readonly { readonly key: string; readonly d: string }[]
  >([]);
  const gotoLinksKeyRef = useRef("");
  useLayoutEffect(() => {
    const surface = flowSurfaceRef.current;
    if (!surface) {
      setGotoLinks([]);
      gotoLinksKeyRef.current = "";
      return;
    }
    const measure = () => {
      const surfaceRect = surface.getBoundingClientRect();
      const scale = canvasTransform.scale || 1;
      const anchors = [...surface.querySelectorAll<HTMLElement>("[data-script-procedure-anchor]")];
      const laneCounts = new Map<string, number>();
      const links = [...surface.querySelectorAll<HTMLElement>("[data-script-goto-target]")].flatMap(
        (node, index) => {
          const target = node.dataset.scriptGotoTarget ?? "";
          const anchor = anchors.find(
            (candidate) => candidate.dataset.scriptProcedureAnchor === target,
          );
          if (!target || !anchor) {
            return [];
          }
          const sourceRect = node.getBoundingClientRect();
          const targetRect = anchor.getBoundingClientRect();
          const toLocalX = (x: number) => (x - surfaceRect.left) / scale;
          const toLocalY = (y: number) => (y - surfaceRect.top) / scale;
          const startX = toLocalX(sourceRect.right);
          const startY = toLocalY(sourceRect.top + sourceRect.height / 2);
          const targetX = toLocalX(targetRect.right);
          const targetY = toLocalY(targetRect.top + targetRect.height / 2);
          const lane = laneCounts.get(target) ?? 0;
          laneCounts.set(target, lane + 1);
          const channelX = Math.max(startX, targetX) + 20 + (lane % 5) * 7;
          const radius = 8;
          const direction = channelX >= startX ? 1 : -1;
          const d = [
            `M ${startX} ${startY}`,
            `H ${channelX - direction * radius}`,
            `Q ${channelX} ${startY} ${channelX} ${startY + radius}`,
            `V ${targetY - radius}`,
            `Q ${channelX} ${targetY} ${channelX - radius} ${targetY}`,
            `H ${targetX}`,
          ].join(" ");
          return [{ key: `${index}:${target}:${d}`, d }];
        },
      );
      const key = links.map((link) => link.key).join("|");
      if (key !== gotoLinksKeyRef.current) {
        gotoLinksKeyRef.current = key;
        setGotoLinks(links);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [
    steps,
    canvasTransform.scale,
    canvasTransform.x,
    canvasTransform.y,
    layout.collapsedScopeIds,
    layout.collapsedBranchIds,
    flowGroupOffsets,
    flowSurfaceRef,
  ]);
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
          <ScriptParameterNodes
            entries={parameterEntries}
            activeName={activeParameter?.name}
            pressedName={pressedParameterName}
            onClearGroupSelection={() => setSelectedGroupId(null)}
            onPress={setPressedParameterName}
            onActivate={(name, index, anchor) =>
              setActiveParameter({ index, name, anchor, autoFocus: false })
            }
            onClose={() => setActiveParameter(null)}
          />
          <ScriptFlowGroups
            mainSteps={mainSteps}
            procedureEntries={procedureEntries}
            mainFlowLabel={t("workspace.scripts.studio.procedure.main" as never)}
            readOnly={readOnly}
            selectedPath={existingPath}
            layout={flowGroupLayout}
            onEdit={onEdit}
            groupStyle={groupStyle}
            selectedGroupId={selectedGroupId}
            pressedGroupId={pressedGroupId}
            draggingGroupId={draggingGroupId}
            onGroupPointerDown={beginGroupPointerDrag}
            onGroupPointerMove={moveGroupPointerDrag}
            onGroupPointerUp={endGroupPointerDrag}
            onGroupPointerCancel={endGroupPointerDrag}
          />
          {layout.dropPreview && (
            <div
              className="redux-script-drop-line"
              data-script-drop-line="true"
              aria-hidden="true"
              style={{
                left: layout.dropPreview.left,
                top: layout.dropPreview.top,
                width: layout.dropPreview.width,
              }}
            />
          )}
          {gotoLinks.length > 0 && (
            <svg
              className="redux-script-goto-links"
              data-script-goto-links="true"
              aria-hidden="true"
              focusable="false"
            >
              <defs>
                <marker
                  id="redux-script-goto-arrow"
                  markerWidth="8"
                  markerHeight="8"
                  refX="8"
                  refY="4"
                  orientation="auto"
                  markerUnits="userSpaceOnUse"
                >
                  <path d="M 0 0 L 8 4 L 0 8 Z" className="redux-script-goto-arrowhead" />
                </marker>
              </defs>
              {gotoLinks.map((link) => (
                <path
                  key={link.key}
                  d={link.d}
                  className="redux-script-goto-link"
                  markerEnd="url(#redux-script-goto-arrow)"
                />
              ))}
            </svg>
          )}
          {connectorPath && (
            <svg
              key={`connector-${editorKey}`}
              className={`redux-script-connector-layer${editorClosing ? " is-closing" : ""}`}
              aria-hidden="true"
              focusable="false"
            >
              <defs>
                <mask
                  id={connectorMaskId}
                  className="redux-script-connector-mask"
                  maskUnits="userSpaceOnUse"
                  maskContentUnits="userSpaceOnUse"
                  x="0"
                  y="0"
                  width="100%"
                  height="100%"
                >
                  <path
                    className="redux-script-connector-mask-path"
                    d={connectorPath}
                    pathLength={1}
                  />
                </mask>
              </defs>
              <path d={connectorPath} mask={`url(#${connectorMaskId})`} />
            </svg>
          )}
          <div className="redux-script-flow-editor-layer">
            {currentStep && editorPosition && (
              <StepEditorSurface
                key={`${editorKey}:${
                  currentStep.op === "notice"
                    ? typeof currentStep.message === "string"
                      ? "notice-literal"
                      : "notice-localized"
                    : "current-step"
                }`}
                step={currentStep}
                isNew={false}
                readOnly={readOnly}
                bindings={activeBindings}
                variables={variableNames}
                variableTypes={variableTypes}
                targetCandidates={targetCandidates}
                targetCandidatesByEntity={targetCandidatesByEntity}
                parameterNames={parameterNames}
                procedureChoices={layout.procedureChoices}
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
      <ScriptCanvasActionRail
        zoomPercent={zoomPercent}
        onZoomIn={onZoomIn}
        onZoomOut={onZoomOut}
        onZoomFit={onZoomFit}
        readOnly={readOnly}
        macroRecording={macroRecording}
        onStartMacroRecording={onStartMacroRecording}
        actionHost={actionHost}
        onChooseNode={onChooseNode}
        onStartPaletteDrag={onStartPaletteDrag}
        onCreateParameter={
          editableParameters
            ? () => {
                createParameter();
                onTogglePalette();
              }
            : undefined
        }
        onCreateProcedure={
          onCreateProcedure
            ? () => {
                onCreateProcedure();
                onTogglePalette();
              }
            : undefined
        }
        activeTargets={activeTargets}
        selectedTarget={selectedTarget}
        onInsertionTargetChange={onInsertionTargetChange}
        paletteOpen={paletteOpen}
        onTogglePalette={onTogglePalette}
        currentStepOpen={currentStep !== undefined}
        existingPath={existingPath}
        selectedIds={layout.selectedIds}
        onDeleteSelection={onDeleteSelection}
      />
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
      <ScriptUnsavedPrompt
        open={unsavedPromptOpen}
        onKeepEditing={onKeepEditing}
        onDiscardEdits={onDiscardEdits}
      />
    </div>
  );
}
