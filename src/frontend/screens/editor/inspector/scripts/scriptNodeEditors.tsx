/* eslint-disable max-lines -- embedded step editor panels and operation title map share one module. */
/**
 * The per-step editor panels the flow graph embeds.
 *
 * Every editor here edits one step of one kind and reports the whole step back;
 * none of them owns canvas, drag, or selection state, which stays with the flow
 * graph that mounts them.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { type ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import type { EntityTargetCandidate } from "../../../../../core/extensions/compiler/entityTargets.ts";

import type {
  AssignStep,
  ExtensionScriptStep,
  StepAssignmentValue,
  StepAssignableExpression,
  StepValueType,
} from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { ColorField } from "../../../../../design/components/input/ColorField.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  ExpressionEditor as ExpressionComposer,
  ExpressionEditorOwnerContext,
} from "./ExpressionEditor.tsx";
import { hasEmptyExpression } from "./scriptExpressionEditorModel.ts";
import { type EmbeddedEditorPosition } from "./scriptEditorModel.ts";

import type { BindingInfo, ExpressionPath } from "./scriptEditorTypes.ts";
import {
  isRecord,
  assignmentTarget,
  assignmentVariable,
  assignmentFieldObject,
  hasInvalidFieldReference,
} from "./scriptEditorOperations.tsx";
import { AssignmentTargetEditor } from "./AssignmentTargetEditor.tsx";
import { colorHex } from "./scriptFlowNodes.tsx";
import { ConditionEditor, NoticeEditor } from "./scriptNodeEditorFields.tsx";
import { isObjectOperation, ObjectOperationEditor } from "./scriptObjectOperationEditor.tsx";

/** Resolve a business-facing editor title for chart mutation steps. */
function editorTitleKey(step: ExtensionScriptStep, isNew: boolean): string {
  if (isNew) {
    return "workspace.scripts.studio.editor.addTitle";
  }
  if (step.op === "assign") {
    return (
      {
        notes: "workspace.scripts.studio.node.assignNote",
        events: "workspace.scripts.studio.node.assignEvent",
        lines: "workspace.scripts.studio.node.assignLine",
        metadata: "workspace.scripts.studio.node.editMetadata",
      } as const
    )[assignmentFieldObject(step)];
  }
  if (step.op === "update" || step.op === "delete") {
    const action = step.op === "update" ? "update" : "delete";
    const object = step.object === "notes" ? "Note" : step.object === "events" ? "Event" : "Line";
    return `workspace.scripts.studio.node.${action}${object}`;
  }
  if (step.op === "create") {
    const object = step.object === "notes" ? "Note" : step.object === "events" ? "Event" : "Line";
    return `workspace.scripts.studio.node.create${object}`;
  }
  if (step.op === "move") {
    return step.object === "notes"
      ? "workspace.scripts.studio.node.moveNote"
      : "workspace.scripts.studio.node.moveEvent";
  }
  if (step.op === "clone") {
    return step.object === "notes"
      ? "workspace.scripts.studio.node.cloneNote"
      : "workspace.scripts.studio.node.cloneEvent";
  }
  const titleByOperation = {
    notice: "workspace.scripts.studio.node.notice",
    if: "workspace.scripts.studio.node.if",
    repeat: "workspace.scripts.studio.node.repeat",
    forEach: "workspace.scripts.studio.node.forEach",
    define: "workspace.scripts.studio.node.defineVariable",
    set: "workspace.scripts.studio.node.setVariable",
    for: "workspace.scripts.studio.node.for",
    while: "workspace.scripts.studio.node.while",
    setSelection: "workspace.scripts.studio.node.selectObjects",
    switchLine: "workspace.scripts.studio.node.switchLine",
    setBpm: "workspace.scripts.studio.node.setBpm",
    timing: "workspace.scripts.studio.node.setBpm",
    lineGroup: "workspace.scripts.studio.node.lineGroup",
    marker: "workspace.scripts.studio.node.marker",
    shaderEvent: "workspace.scripts.studio.node.shaderEvent",
    effect: "workspace.scripts.studio.node.effect",
  } as const;
  return titleByOperation[step.op];
}
export function AssignmentEditor({
  step,
  readOnly,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  validObjectIds,
  onExpressionFocus,
  onChange,
}: {
  step: AssignStep;
  readOnly: boolean;
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: AssignStep): void;
}) {
  const { t } = useTranslation();
  const target = assignmentTarget(step);
  const variable = assignmentVariable(step);
  const targetDraft = (target ?? { kind: "empty" }) as unknown as StepAssignmentValue;
  const isColorTarget = target?.kind === "member" && target.name === "color";
  return (
    <div className="redux-script-assignment-editor">
      <div className="redux-script-form-field">
        <span className="redux-script-form-label">
          {t("workspace.scripts.studio.assign.target" as never)}
        </span>
        {target.kind === "member" ? (
          <AssignmentTargetEditor
            step={step}
            bindings={bindings}
            readOnly={readOnly}
            onChange={onChange}
          />
        ) : target ? (
          <ExpressionComposer
            value={targetDraft}
            variable={variable}
            mode="target"
            bindings={bindings}
            variables={variables}
            variableTypes={variableTypes}
            validObjectIds={validObjectIds}
            readOnly={readOnly}
            allowRemove
            expressionPath={["target"]}
            onChange={(value) =>
              onChange({ ...step, target: value as unknown as StepAssignableExpression })
            }
            onFocus={onExpressionFocus}
          />
        ) : null}
      </div>
      <div className="redux-script-form-field">
        <span className="redux-script-form-label">
          {t("workspace.scripts.studio.assign.value" as never)}
        </span>
        {isColorTarget ? (
          <ColorField
            value={colorHex(step.value) ?? "#FFFFFF"}
            disabled={readOnly}
            allowAlpha
            tipDescription={t("workspace.scripts.studio.expression.color" as never)}
            onChange={(value) => onChange({ ...step, value: value.toUpperCase() })}
          />
        ) : (
          <ExpressionComposer
            value={step.value}
            variable={variable}
            mode="value"
            bindings={bindings}
            variables={variables}
            variableTypes={variableTypes}
            validObjectIds={validObjectIds}
            readOnly={readOnly}
            compact
            advanced
            onChange={(value) => onChange({ ...step, value })}
            expressionPath={["value"]}
            onFocus={onExpressionFocus}
          />
        )}
      </div>
    </div>
  );
}
/** Edit a named variable declaration or update without exposing JavaScript. */
export function VariableEditor({
  step,
  bindings,
  variables,
  variableTypes = new Map(),
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "define" | "set" }>;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "define" | "set" }>): void;
}) {
  const { t } = useTranslation();
  return (
    <div className="redux-script-node-field-group">
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.variable.name" as never)}</span>
        <Input
          value={step.name}
          translate="no"
          spellCheck={false}
          onChange={(event) => onChange({ ...step, name: event.currentTarget.value })}
        />
      </label>
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.editor.value" as never)}</span>
        <ExpressionComposer
          value={step.value}
          variable="note"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          readOnly={false}
          allowRemove
          onChange={(value) => onChange({ ...step, value })}
          expressionPath={["value"]}
          onFocus={onExpressionFocus}
        />
      </label>
    </div>
  );
}
/** Edit the bounds and body-independent settings of a numeric for loop. */
export function ForEditor({
  step,
  bindings,
  variables,
  variableTypes = new Map(),
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "for" }>;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "for" }>): void;
}) {
  const { t } = useTranslation();
  const update = (key: "from" | "to" | "step", value: StepAssignmentValue) =>
    onChange({ ...step, [key]: value });
  return (
    <div className="redux-script-node-field-group">
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.for.variable" as never)}</span>
        <Input
          value={step.variable}
          translate="no"
          spellCheck={false}
          onChange={(event) => onChange({ ...step, variable: event.currentTarget.value })}
        />
      </label>
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.for.from" as never)}</span>
        <ExpressionComposer
          value={step.from}
          variable="note"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          readOnly={false}
          allowRemove
          onChange={(value) => update("from", value)}
          expressionPath={["from"]}
          onFocus={onExpressionFocus}
        />
      </label>
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.for.to" as never)}</span>
        <ExpressionComposer
          value={step.to}
          variable="note"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          readOnly={false}
          allowRemove
          onChange={(value) => update("to", value)}
          expressionPath={["to"]}
          onFocus={onExpressionFocus}
        />
      </label>
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.for.step" as never)}</span>
        <ExpressionComposer
          value={step.step ?? 1}
          variable="note"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          readOnly={false}
          allowRemove
          onChange={(value) => update("step", value)}
          expressionPath={["step"]}
          onFocus={onExpressionFocus}
        />
      </label>
    </div>
  );
}
/** Edit the condition and finite safety limit of a while loop. */
export function WhileEditor({
  step,
  bindings,
  variables,
  variableTypes = new Map(),
  onExpressionFocus,
  onChange,
}: {
  step: Extract<ExtensionScriptStep, { op: "while" }>;
  bindings: readonly BindingInfo[];
  variables: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  onExpressionFocus?: (path: ExpressionPath) => void;
  onChange(step: Extract<ExtensionScriptStep, { op: "while" }>): void;
}) {
  const { t } = useTranslation();
  return (
    <div className="redux-script-node-field-group">
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.while.condition" as never)}</span>
        <ExpressionComposer
          value={step.condition}
          variable="note"
          bindings={bindings}
          variables={variables}
          variableTypes={variableTypes}
          readOnly={false}
          allowRemove
          onChange={(condition) => onChange({ ...step, condition })}
          expressionPath={["condition"]}
          onFocus={onExpressionFocus}
        />
      </label>
      <label className="redux-script-node-field">
        <span>{t("workspace.scripts.studio.while.limit" as never)}</span>
        <input
          type="number"
          min={1}
          max={64}
          value={step.maxIterations ?? 64}
          onChange={(event) =>
            onChange({
              ...step,
              maxIterations: Math.max(1, Math.min(64, Number(event.currentTarget.value) || 1)),
            })
          }
        />
      </label>
    </div>
  );
}
const commonCollections = (["selection", "chart"] as const).flatMap((scope) =>
  (["lines", "notes", "events"] as const).map((entity) => ({
    scope,
    entity,
    key: `${scope}.${entity}`,
  })),
);
/** Match plain context members without collapsing filtered or extension-backed expressions. */
function commonCollectionKey(source: StepAssignmentValue): string {
  if (!isRecord(source) || source.kind !== "member" || source.extension !== undefined) {
    return "";
  }
  const receiver = source.receiver;
  if (!isRecord(receiver)) {
    return "";
  }
  return (
    commonCollections.find(
      ({ scope, entity }) =>
        source.name === entity &&
        (receiver.kind === "identifier"
          ? receiver.name === scope
          : receiver.kind === scope && Object.keys(receiver).length === 1),
    )?.key ?? ""
  );
}
/** Render and edit the selected step's canvas card. */
export function StepEditorSurface({
  step,
  isNew,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  targetCandidates = [],
  validObjectIds,
  position,
  positionReady,
  isDragging,
  isClosing = false,
  canvasScale,
  onPositionChange,
  onDraggingChange,
  onExpressionFocus,
  onClose,
  onCloseAnimationEnd,
  onApply,
  validateStep,
  connected = !isNew,
}: {
  step: ExtensionScriptStep;
  isNew: boolean;
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  position: EmbeddedEditorPosition;
  positionReady: boolean;
  isDragging: boolean;
  isClosing?: boolean;
  targetCandidates?: readonly EntityTargetCandidate[];
  canvasScale: number;
  onPositionChange(position: EmbeddedEditorPosition): void;
  onDraggingChange(dragging: boolean): void;
  onExpressionFocus(path: ExpressionPath): void;
  onClose(): void;
  onCloseAnimationEnd?(): void;
  onApply(step: ExtensionScriptStep): void;
  validateStep?(step: ExtensionScriptStep): boolean;
  connected?: boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() =>
    step.op === "if" && step.when !== undefined ? { ...step, when: undefined } : step,
  );
  const [activeSurface, setActiveSurface] = useState<"primary" | "secondary">("primary");
  const [isEntered, setIsEntered] = useState(false);
  const expressionCloseHandlers = useRef(new Set<() => void>());
  const activeExpressionClose = useRef<(() => void) | null>(null);
  const registerExpressionClose = useCallback((close: () => void) => {
    expressionCloseHandlers.current.add(close);
    return () => {
      expressionCloseHandlers.current.delete(close);
      if (activeExpressionClose.current === close) {
        activeExpressionClose.current = null;
      }
    };
  }, []);
  const activateExpression = useCallback((close: () => void) => {
    const previous = activeExpressionClose.current;
    if (previous && previous !== close) {
      previous();
    }
    activeExpressionClose.current = close;
  }, []);
  const closeEditor = () => {
    for (const close of expressionCloseHandlers.current) {
      close();
    }
    onClose();
  };
  const panelGesture = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    dragging: boolean;
    currentX: number;
    currentY: number;
    scale: number;
    frame: number | null;
  } | null>(null);
  const loopCollection = draft.op === "forEach" ? commonCollectionKey(draft.source) : "";
  useEffect(() => {
    if (!positionReady) {
      return;
    }
    const frame = window.requestAnimationFrame(() => setIsEntered(true));
    return () => window.cancelAnimationFrame(frame);
  }, [positionReady]);
  useEffect(() => {
    if (!isClosing) {
      return;
    }
    for (const close of expressionCloseHandlers.current) {
      close();
    }
  }, [isClosing]);
  const beginPanelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || target.closest("button, input, select, textarea, a")) {
      return;
    }
    const surface = event.currentTarget.closest<HTMLElement>(".redux-script-flow-canvas-surface");
    const renderedScale =
      surface && surface.offsetWidth > 0
        ? surface.getBoundingClientRect().width / surface.offsetWidth
        : canvasScale;
    const safeScale = Number.isFinite(renderedScale) && renderedScale > 0 ? renderedScale : 1;
    const panel = event.currentTarget.closest<HTMLElement>("[data-editor-card='true']");
    const surfaceRect = surface?.getBoundingClientRect();
    const panelRect = panel?.getBoundingClientRect();
    const originX =
      surfaceRect && panelRect ? (panelRect.left - surfaceRect.left) / safeScale : position.x;
    const originY =
      surfaceRect && panelRect ? (panelRect.top - surfaceRect.top) / safeScale : position.y;
    onDraggingChange(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    panelGesture.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX,
      originY,
      dragging: false,
      currentX: originX,
      currentY: originY,
      scale: safeScale,
      frame: null,
    };
  };
  const movePanelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = panelGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.dragging && Math.hypot(dx, dy) < 4) {
      return;
    }
    if (!gesture.dragging) {
      gesture.dragging = true;
    }
    gesture.currentX = gesture.originX + dx / gesture.scale;
    gesture.currentY = gesture.originY + dy / gesture.scale;
    if (gesture.frame === null) {
      gesture.frame = window.requestAnimationFrame(() => {
        const current = panelGesture.current;
        if (!current || current !== gesture) {
          return;
        }
        current.frame = null;
        onPositionChange({
          x: current.currentX,
          y: current.currentY,
          detached: true,
        });
      });
    }
  };
  const endPanelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = panelGesture.current;
    if (gesture?.pointerId !== event.pointerId) {
      return;
    }
    if (gesture.frame !== null) {
      window.cancelAnimationFrame(gesture.frame);
      gesture.frame = null;
    }
    if (gesture.dragging) {
      onPositionChange({
        x: gesture.currentX,
        y: gesture.currentY,
        detached: true,
      });
    }
    onDraggingChange(false);
    panelGesture.current = null;
  };
  const cancelPanelDrag = (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation();
    const gesture = panelGesture.current;
    if (gesture?.frame !== null && gesture?.frame !== undefined) {
      window.cancelAnimationFrame(gesture.frame);
    }
    if (gesture) {
      onDraggingChange(false);
    }
    panelGesture.current = null;
  };
  const invalidReference = hasInvalidFieldReference(draft, validObjectIds);
  // The compiler projection is authoritative for the draft.
  const draftCompilerInvalid = validateStep !== undefined && !validateStep(draft);
  const draftScopeInvalid = false;
  const draftHasEmptyExpression = hasEmptyExpression(draft);
  const headerTitle = t(editorTitleKey(draft, isNew) as never);
  return (
    <section
      className={`redux-script-floating-window redux-script-editor-card${connected ? " is-connected" : ""}${activeSurface === "primary" ? " is-active-surface" : ""}${isEntered ? " is-entered" : ""}${isDragging ? " is-dragging" : ""}${isClosing ? " is-closing" : ""}`}
      data-editor-card="true"
      data-control-popup-boundary="escape"
      data-control-popup-stack="above-sidebar"
      style={{
        left: position.x,
        top: position.y,
      }}
      aria-label={t("workspace.scripts.studio.editor.ariaLabel" as never)}
      onPointerDown={(event) => {
        setActiveSurface("primary");
        event.stopPropagation();
      }}
      onFocusCapture={() => setActiveSurface("primary")}
      onPointerMove={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
      onPointerCancel={cancelPanelDrag}
      onAnimationEnd={(event) => {
        if (event.animationName === "redux-script-floating-window-exit") {
          onCloseAnimationEnd?.();
        }
      }}
      onWheelCapture={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          closeEditor();
        }
      }}
    >
      <ExpressionEditorOwnerContext.Provider
        value={{
          registerClose: registerExpressionClose,
          activate: activateExpression,
          activeSurface,
          setActiveSurface,
        }}
      >
        <div
          className="redux-script-editor-card-header"
          onPointerDown={beginPanelDrag}
          onPointerMove={movePanelDrag}
          onPointerUp={endPanelDrag}
          onPointerCancel={endPanelDrag}
        >
          <strong>{headerTitle}</strong>
          <IconButton
            icon="close"
            size="small"
            variant="plain"
            label={t("workspace.scripts.studio.editor.cancel" as never)}
            onClick={closeEditor}
          />
        </div>
        <div className="redux-script-editor-card-body">
          <div className="redux-script-editor-card-content">
            {draft.op === "assign" && (
              <AssignmentEditor
                step={draft}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                validObjectIds={validObjectIds}
                readOnly={false}
                onChange={setDraft}
                onExpressionFocus={onExpressionFocus}
              />
            )}
            {draft.op === "notice" && <NoticeEditor step={draft} onChange={setDraft} />}
            {draft.op === "if" && (
              <div className="redux-script-action-form">
                <ConditionEditor
                  condition={draft.condition}
                  readOnly={false}
                  onChange={(condition) => setDraft({ ...draft, condition, when: undefined })}
                />
              </div>
            )}
            {draft.op === "repeat" && (
              <label className="redux-script-node-field">
                <span>{t("workspace.scripts.studio.repeatCount" as never)}</span>
                <input
                  type="number"
                  min={0}
                  max={64}
                  value={typeof draft.count === "number" ? draft.count : 1}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      count: Math.max(0, Math.min(64, Number(event.currentTarget.value) || 0)),
                    })
                  }
                />
              </label>
            )}
            {draft.op === "forEach" && (
              <div className="redux-script-for-each-editor">
                <label className="redux-script-form-field redux-script-for-each-binding-editor">
                  <span className="redux-script-form-label">
                    {t("workspace.scripts.studio.forEachBinding" as never)}
                  </span>
                  <Input
                    className="redux-script-for-each-binding-input"
                    value={draft.binding}
                    translate="no"
                    spellCheck={false}
                    inputMode="text"
                    data-expression-role="binding"
                    data-expression-value-type="string"
                    aria-label={t("workspace.scripts.studio.forEachBinding" as never)}
                    onChange={(event) => setDraft({ ...draft, binding: event.currentTarget.value })}
                  />
                </label>
                <div className="redux-script-form-field redux-script-for-each-source">
                  <span className="redux-script-form-label">
                    {t("workspace.scripts.studio.forEachInCollection" as never)}
                  </span>
                  <div className="redux-script-for-each-source-controls">
                    <Select
                      value={loopCollection}
                      aria-label={t("workspace.scripts.studio.forEachInCollection")}
                      onChange={(event) => {
                        const option = commonCollections.find(
                          ({ key }) => key === event.currentTarget.value,
                        );
                        if (option) {
                          setDraft({
                            ...draft,
                            source: {
                              kind: "member",
                              receiver: { kind: option.scope },
                              name: option.entity,
                            },
                          });
                        }
                      }}
                    >
                      {loopCollection === "" && (
                        <option value="">
                          {t("workspace.scripts.studio.expression.customCollection")}
                        </option>
                      )}
                      {commonCollections.map(({ key, scope, entity }) => (
                        <option key={key} value={key}>
                          {t(`workspace.scripts.studio.condition.source.${scope}`)} ·{" "}
                          {t(`workspace.scripts.studio.entity.${entity}`)}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              </div>
            )}
            {(draft.op === "define" || draft.op === "set") && (
              <VariableEditor
                step={draft}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                onExpressionFocus={onExpressionFocus}
                onChange={setDraft}
              />
            )}
            {draft.op === "for" && (
              <ForEditor
                step={draft}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                onExpressionFocus={onExpressionFocus}
                onChange={setDraft}
              />
            )}
            {draft.op === "while" && (
              <WhileEditor
                step={draft}
                bindings={bindings}
                variables={variables}
                variableTypes={variableTypes}
                onExpressionFocus={onExpressionFocus}
                onChange={setDraft}
              />
            )}
            {isObjectOperation(draft) && (
              <ObjectOperationEditor
                step={draft}
                targetCandidates={targetCandidates}
                readOnly={false}
                onChange={setDraft}
              />
            )}
          </div>
        </div>
        <div className="redux-script-editor-card-footer">
          <Button variant="outlined" size="md" onClick={closeEditor}>
            {t("workspace.scripts.studio.editor.cancel" as never)}
          </Button>
          <Button
            variant="solid"
            size="md"
            disabled={
              invalidReference ||
              draftScopeInvalid ||
              draftCompilerInvalid ||
              draftHasEmptyExpression
            }
            onClick={() => onApply(draft)}
          >
            {t(
              (isNew
                ? "workspace.scripts.studio.editor.add"
                : "workspace.scripts.studio.editor.apply") as never,
            )}
          </Button>
        </div>
      </ExpressionEditorOwnerContext.Provider>
    </section>
  );
}
