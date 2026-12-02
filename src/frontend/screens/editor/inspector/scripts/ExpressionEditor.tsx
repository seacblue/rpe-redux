/** Composes the selectable expression preview and one focused inspector for a draft value. */

import { createPortal } from "react-dom";
import {
  createContext,
  useEffect,
  useLayoutEffect,
  useCallback,
  useContext,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { expressionToSource } from "../../../../../core/extensions/scriptBlocks.ts";
import {
  inferStepValueType,
  stepValueTypeMatches,
  type StepScopeBinding,
  type StepValueType,
} from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { ExpressionInspector } from "./ExpressionInspector.tsx";
import { ExpressionReferences } from "./ExpressionReferences.tsx";
import { ExpressionTree } from "./ExpressionTree.tsx";
import { expressionConnectorPath, placeExpressionPopup } from "./expressionPopupPlacement.ts";
import {
  expressionValueAtPath,
  expressionValueKind,
  formatExpressionText,
  firstSelectableExpressionPath,
  hasEmptyExpression,
  isEmptyExpression,
  moveExpressionValue,
  updateExpressionValueAtPath,
  type ExpressionDraftValue,
  type ExpressionPath,
} from "./scriptExpressionEditorModel.ts";
import { parseEditableScriptFormula } from "./scriptFormula.ts";

type Variable = "line" | "note" | "event";
type BindingInfo = StepScopeBinding;
export type ExpressionEditorMode = "value" | "target" | "predicate";
type FxLayout = {
  readonly surface: HTMLElement;
  readonly unit: number;
  readonly placement: ReturnType<typeof placeExpressionPopup>;
};

/** Lets the primary step editor close every secondary expression surface first. */
export const ExpressionEditorOwnerContext = createContext<{
  registerClose(close: () => void): () => void;
  activate(close: () => void): void;
} | null>(null);

/** Render one expression field with a single selection model and inspector. */
export function ExpressionEditor({
  value,
  variable,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  readOnly,
  validObjectIds,
  expressionPath = [],
  onChange,
  onFocus,
  mode = "value",
  floating,
  advanced = false,
}: {
  value: ExpressionDraftValue;
  variable: Variable;
  bindings?: readonly BindingInfo[];
  variables?: readonly string[];
  variableTypes?: ReadonlyMap<string, StepValueType>;
  readOnly: boolean;
  allowRemove?: boolean;
  validObjectIds?: ReadonlySet<ChartObjectId>;
  expressionPath?: ExpressionPath;
  onChange(value: ExpressionDraftValue): void;
  onFocus?: (path: ExpressionPath) => void;
  mode?: ExpressionEditorMode;
  /** Keep the raw expression popup hidden in the schema-driven script editor. */
  advanced?: boolean;
  /** Open with a separate draft and apply it back to the field on confirmation. */
  floating?: {
    readonly label: string;
    readonly result: "boolean" | "array";
    readonly showPreview?: boolean;
  };
}) {
  const { t } = useTranslation();
  const owner = useContext(ExpressionEditorOwnerContext);
  const memberJoinLabel = t("workspace.scripts.studio.expression.memberJoin" as never);
  const propertySuffixLabel = t("workspace.scripts.studio.expression.propertySuffix" as never);
  const textLabels = {
    variable,
    memberJoin: memberJoinLabel,
    propertySuffix: propertySuffixLabel,
    methodCount: t("workspace.scripts.studio.expression.method.count" as never),
    methodAggregate: t("workspace.scripts.studio.expression.method.aggregate" as never),
  } as const;
  const expandableKinds = new Set([
    "unary",
    "member",
    "index",
    "binary",
    "conditional",
    "method",
    "beatOffset",
    "array",
  ]);
  const [selectedPath, setSelectedPath] = useState<ExpressionPath>(() =>
    expandableKinds.has(expressionValueKind(value)) ? [] : firstSelectableExpressionPath(value),
  );
  const [fxOpen, setFxOpen] = useState(false);
  const [fxDraft, setFxDraft] = useState(value);
  const fxValue = floating ? fxDraft : value;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const fxWindowRef = useRef<HTMLDivElement>(null);
  const fxDragRef = useRef<{
    readonly pointerId: number;
    readonly startX: number;
    readonly startY: number;
    readonly originLeft: number;
    readonly originTop: number;
  } | null>(null);
  const [fxLayout, setFxLayout] = useState<FxLayout | null>(null);
  const [fxDraggedPosition, setFxDraggedPosition] = useState<{
    readonly left: number;
    readonly top: number;
  } | null>(null);
  const formattedText = floating
    ? isEmptyExpression(fxValue)
      ? ""
      : expressionToSource(fxValue)
    : formatExpressionText(value, textLabels);
  const [textEdit, setTextEdit] = useState<{
    value: ExpressionDraftValue;
    text: string;
  } | null>(null);
  const textDraft = textEdit?.value === fxValue ? textEdit.text : formattedText;
  const effectivePath =
    expressionValueAtPath(fxValue, selectedPath) === undefined ? [] : selectedPath;
  const selectedValue = expressionValueAtPath(fxValue, effectivePath) ?? fxValue;
  const textInvalid =
    textDraft !== formattedText &&
    parseEditableScriptFormula(
      textDraft,
      floating ? "" : memberJoinLabel,
      floating ? "" : propertySuffixLabel,
    ) === null;
  const changeFxValue = floating ? setFxDraft : onChange;
  const selectPath = (path: ExpressionPath) => {
    setSelectedPath(path);
    onFocus?.([...expressionPath, ...path]);
  };
  const updateSelected = (next: ExpressionDraftValue) => {
    setTextEdit(null);
    changeFxValue(updateExpressionValueAtPath(fxValue, effectivePath, () => next));
  };
  const insertReference = (next: ExpressionDraftValue) => {
    setTextEdit(null);
    const path = effectivePath.at(-1) === "memberName" ? effectivePath.slice(0, -1) : effectivePath;
    changeFxValue(updateExpressionValueAtPath(fxValue, path, () => next));
    selectPath(path);
  };
  const moveSelected = (from: ExpressionPath, to: ExpressionPath) => {
    if (readOnly) {
      return;
    }
    const next = moveExpressionValue(fxValue, from, to);
    if (next !== fxValue) {
      setTextEdit(null);
      setSelectedPath(to);
      onFocus?.([...expressionPath, ...to]);
      changeFxValue(next);
    }
  };
  useLayoutEffect(() => {
    if (!fxOpen) {
      return;
    }
    const composer = composerRef.current;
    const card = composer?.closest<HTMLElement>("[data-editor-card='true']");
    const surface = card?.closest<HTMLElement>(".redux-script-flow-canvas-surface");
    const viewport = surface?.parentElement;
    if (!card || !surface || !viewport) {
      return;
    }
    let initialPlacement: ReturnType<typeof placeExpressionPopup> | undefined;
    const origin = { x: card.offsetLeft, y: card.offsetTop };
    const measure = () => {
      const surfaceRect = surface.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      const scale = surfaceRect.width / surface.offsetWidth || 1;
      const unit = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const toCanvasBounds = (rect: DOMRect) => ({
        x: (rect.left - surfaceRect.left) / scale,
        y: (rect.top - surfaceRect.top) / scale,
        width: rect.width / scale,
        height: rect.height / scale,
      });
      const x = card.offsetLeft - origin.x;
      const y = card.offsetTop - origin.y;
      const base = (initialPlacement ??= placeExpressionPopup(
        { ...origin, width: card.offsetWidth, height: card.offsetHeight },
        toCanvasBounds(viewportRect),
        unit,
        Array.from(surface.querySelectorAll(".redux-script-step-surface"), (step) =>
          toCanvasBounds(step.getBoundingClientRect()),
        ),
      ));
      setFxLayout({
        surface,
        unit,
        placement: {
          ...base,
          x: base.x + x,
          y: base.y + y,
          from: base.from && { x: base.from.x + x, y: base.from.y + y },
        },
      });
    };
    measure();
    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(card, { attributes: true, attributeFilter: ["style"] });
    return () => {
      mutationObserver.disconnect();
    };
  }, [fxOpen]);
  const placement = fxLayout?.placement;
  const fxLeft = fxDraggedPosition?.left ?? placement?.x ?? 0;
  const fxTop = fxDraggedPosition?.top ?? placement?.y ?? 0;
  const beginFxDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || target.closest("button, input, select, textarea, a") || !fxLayout) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    fxDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: fxLeft,
      originTop: fxTop,
    };
  };
  const moveFxDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = fxDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !fxLayout) {
      return;
    }
    const surface = fxLayout.surface;
    const scale = surface.getBoundingClientRect().width / surface.offsetWidth || 1;
    setFxDraggedPosition({
      left: drag.originLeft + (event.clientX - drag.startX) / scale,
      top: drag.originTop + (event.clientY - drag.startY) / scale,
    });
  };
  const endFxDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (fxDragRef.current?.pointerId === event.pointerId) {
      fxDragRef.current = null;
    }
  };
  const fxVisible = fxOpen && fxLayout !== null;
  const fxType =
    floating && fxVisible
      ? inferStepValueType(
          fxDraft,
          variableTypes,
          new Map(bindings.map(({ name, object }) => [name, object])),
        )
      : null;
  const typeMismatch =
    floating !== undefined &&
    fxType !== null &&
    !(fxType.kind === "primitive" && fxType.name === "value") &&
    !stepValueTypeMatches(
      fxType,
      floating.result === "array" ? { kind: "array" } : { kind: "primitive", name: "boolean" },
    );
  useEffect(() => {
    if (fxVisible) {
      fxWindowRef.current?.focus({ preventScroll: true });
    }
  }, [fxVisible]);
  const closeFx = useCallback(() => {
    setFxOpen(false);
    setFxLayout(null);
    setFxDraggedPosition(null);
    fxDragRef.current = null;
    triggerRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!owner || !fxOpen) {
      return;
    }
    return owner.registerClose(closeFx);
  }, [closeFx, fxOpen, owner]);
  const toggleFx = () => {
    if (fxOpen) {
      closeFx();
      return;
    }
    owner?.activate(closeFx);
    if (floating) {
      setFxDraft(value);
      setSelectedPath([]);
      setTextEdit(null);
    }
    setFxOpen(true);
  };
  const formulaInput = (
    <Input
      className="reduxScriptExpressionInput"
      value={textDraft}
      disabled={readOnly}
      aria-label={t("workspace.scripts.studio.expression.textInput")}
      aria-invalid={textInvalid}
      onChange={(event) => {
        const nextText = event.currentTarget.value;
        const nextValue = parseEditableScriptFormula(
          nextText,
          floating ? "" : memberJoinLabel,
          floating ? "" : propertySuffixLabel,
        );
        setTextEdit({ value: nextValue ?? fxValue, text: nextText });
        if (nextValue !== null) {
          changeFxValue(nextValue);
        }
      }}
    />
  );
  const connectorPath =
    fxLayout && placement ? expressionConnectorPath(placement, fxLeft, fxTop, fxLayout.unit) : null;
  const fxWindow =
    fxOpen && fxLayout && placement
      ? createPortal(
          <>
            {connectorPath && (
              <svg
                className="reduxScriptExpressionFxConnector"
                aria-hidden="true"
                focusable="false"
              >
                <path d={connectorPath} />
              </svg>
            )}
            <div
              ref={fxWindowRef}
              className="reduxScriptExpressionFxWindow"
              role="dialog"
              tabIndex={-1}
              aria-label={t("workspace.scripts.studio.expression.fxTitle" as never)}
              data-control-popup-boundary="escape"
              data-control-popup-stack="above-sidebar"
              onPointerDown={(event) => event.stopPropagation()}
              onPointerMove={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.defaultPrevented) {
                  event.preventDefault();
                  event.stopPropagation();
                  closeFx();
                }
              }}
              style={{
                left: fxLeft,
                top: fxTop,
                width: placement.width,
                maxHeight: placement.maxHeight,
              }}
            >
              <div
                className="reduxScriptExpressionFxHeader"
                onPointerDown={beginFxDrag}
                onPointerMove={moveFxDrag}
                onPointerUp={endFxDrag}
                onPointerCancel={endFxDrag}
              >
                <strong>{t("workspace.scripts.studio.expression.fxTitle" as never)}</strong>
                <IconButton
                  icon="close"
                  size="small"
                  variant="plain"
                  label={t("workspace.scripts.studio.expression.fxClose" as never)}
                  onClick={closeFx}
                />
              </div>
              <div className="reduxScriptExpressionFxBody">
                {floating && formulaInput}
                <ExpressionTree
                  value={fxValue}
                  selectedPath={effectivePath}
                  variable={variable}
                  onSelect={selectPath}
                  onMove={moveSelected}
                />
                <ExpressionInspector
                  value={selectedValue}
                  variable={variable}
                  bindings={bindings}
                  variables={variables}
                  variableTypes={variableTypes}
                  readOnly={readOnly}
                  validObjectIds={validObjectIds}
                  mode={mode}
                  onChange={updateSelected}
                />
                {floating && !readOnly && (
                  <ExpressionReferences
                    bindings={bindings}
                    variables={variables}
                    onChoose={insertReference}
                  />
                )}
                {textInvalid ? (
                  <small className="redux-script-expression-error" role="status">
                    {t("workspace.scripts.studio.expression.invalidValue")}
                  </small>
                ) : (
                  typeMismatch && (
                    <small className="redux-script-expression-error" role="status">
                      {t(
                        floating?.result === "array"
                          ? "workspace.scripts.studio.expression.forEachSourceInvalid"
                          : "workspace.scripts.studio.expression.conditionInvalid",
                      )}
                    </small>
                  )
                )}
              </div>
              {floating && (
                <div className="reduxScriptExpressionFxFooter">
                  <Button variant="outlined" size="sm" onClick={closeFx}>
                    {t("workspace.scripts.studio.editor.cancel")}
                  </Button>
                  <Button
                    variant="solid"
                    size="sm"
                    disabled={
                      readOnly || textInvalid || typeMismatch || hasEmptyExpression(fxDraft)
                    }
                    onClick={() => {
                      onChange(fxDraft);
                      closeFx();
                    }}
                  >
                    {t("workspace.scripts.studio.editor.apply")}
                  </Button>
                </div>
              )}
            </div>
          </>,
          fxLayout.surface,
        )
      : null;
  return (
    <div
      ref={composerRef}
      className={floating ? "reduxScriptExpressionField" : "redux-script-expression-composer"}
    >
      <div className={floating ? "reduxScriptExpressionFieldRow" : "reduxScriptExpressionInputRow"}>
        {floating ? (
          floating.showPreview && (
            <span title={expressionToSource(value)}>{formatExpressionText(value, textLabels)}</span>
          )
        ) : (
          <ExpressionTree
            value={value}
            selectedPath={selectedPath}
            variable={variable}
            onSelect={selectPath}
            onMove={moveSelected}
          />
        )}
        {advanced && (
          <IconButton
            ref={triggerRef}
            className="reduxScriptExpressionFxButton"
            icon="bezier"
            label={floating?.label ?? t("workspace.scripts.studio.expression.fx")}
            size="small"
            variant="plain"
            active={fxOpen}
            aria-expanded={fxOpen}
            aria-haspopup="dialog"
            aria-label={floating?.label ?? t("workspace.scripts.studio.expression.fx")}
            onClick={toggleFx}
          />
        )}
      </div>
      {fxWindow}
    </div>
  );
}
