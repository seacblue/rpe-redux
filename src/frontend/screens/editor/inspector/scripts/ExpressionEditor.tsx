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
import type { StepScopeBinding, StepValueType } from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { ExpressionInspector } from "./ExpressionInspector.tsx";
import { ExpressionTree } from "./ExpressionTree.tsx";
import { expressionConnectorPath, placeExpressionPopup } from "./expressionPopupPlacement.ts";
import { ScriptEquationEditorPopup } from "./ScriptEquationEditorModal.tsx";
import {
  expressionValueAtPath,
  expressionValueKind,
  formatExpressionText,
  firstSelectableExpressionPath,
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
  activeSurface: "primary" | "secondary";
  setActiveSurface(surface: "primary" | "secondary"): void;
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
  compact = false,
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
  /** Render a plain text field and defer structural editing to the FX popup. */
  compact?: boolean;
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
  const fxDragFrameRef = useRef<number | null>(null);
  const fxDragPendingPositionRef = useRef<{ left: number; top: number } | null>(null);
  const fxDragScaleRef = useRef(1);
  const fxConnectorPathRef = useRef<SVGPathElement>(null);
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
  const formulaText =
    textEdit?.value === fxValue
      ? textEdit.text
      : isEmptyExpression(fxValue)
        ? ""
        : expressionToSource(fxValue);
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
      const base = (initialPlacement ??= placeExpressionPopup(
        toCanvasBounds(card.getBoundingClientRect()),
        toCanvasBounds(viewportRect),
        unit,
        Array.from(surface.querySelectorAll<HTMLElement>(".redux-script-step-surface"), (step) =>
          toCanvasBounds(step.getBoundingClientRect()),
        ),
      ));
      setFxLayout({
        surface,
        unit,
        placement: {
          ...base,
          from: (() => {
            const currentCard = toCanvasBounds(card.getBoundingClientRect());
            if (base.side === "left") {
              return { x: currentCard.x, y: currentCard.y + currentCard.height / 2 };
            }
            if (base.side === "below") {
              return {
                x: currentCard.x + currentCard.width / 2,
                y: currentCard.y + currentCard.height,
              };
            }
            if (base.side === "above") {
              return { x: currentCard.x + currentCard.width / 2, y: currentCard.y };
            }
            return {
              x: currentCard.x + currentCard.width,
              y: currentCard.y + currentCard.height / 2,
            };
          })(),
        },
      });
    };
    measure();
    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(card, { attributes: true, attributeFilter: ["style"] });
    return () => mutationObserver.disconnect();
  }, [fxOpen]);
  const placement = fxLayout?.placement;
  const fxVisible = fxOpen && fxLayout !== null;
  const fxLeft = fxDraggedPosition?.left ?? placement?.x ?? 0;
  const fxTop = fxDraggedPosition?.top ?? placement?.y ?? 0;
  const applyFxVisualPosition = (next: { left: number; top: number }) => {
    if (fxWindowRef.current) {
      fxWindowRef.current.style.left = `${next.left}px`;
      fxWindowRef.current.style.top = `${next.top}px`;
    }
    if (fxConnectorPathRef.current && fxLayout?.placement) {
      const nextPath = expressionConnectorPath(
        fxLayout.placement,
        next.left,
        next.top,
        fxLayout.unit,
      );
      if (nextPath) {
        fxConnectorPathRef.current.setAttribute("d", nextPath);
      }
    }
  };
  const beginFxDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || target.closest("button, input, select, textarea, a") || !fxLayout) {
      return;
    }
    const surface = fxLayout.surface;
    const surfaceRect = surface.getBoundingClientRect();
    fxDragScaleRef.current = surface.offsetWidth > 0 ? surfaceRect.width / surface.offsetWidth : 1;
    const popupRect = fxWindowRef.current?.getBoundingClientRect();
    const originLeft = popupRect
      ? (popupRect.left - surfaceRect.left) / fxDragScaleRef.current
      : fxLeft;
    const originTop = popupRect
      ? (popupRect.top - surfaceRect.top) / fxDragScaleRef.current
      : fxTop;
    event.currentTarget.setPointerCapture(event.pointerId);
    fxDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft,
      originTop,
    };
  };
  const flushFxDrag = () => {
    fxDragFrameRef.current = null;
    const next = fxDragPendingPositionRef.current;
    fxDragPendingPositionRef.current = null;
    if (next) {
      applyFxVisualPosition(next);
    }
  };
  const moveFxDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = fxDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !fxLayout) {
      return;
    }
    fxDragPendingPositionRef.current = {
      left: drag.originLeft + (event.clientX - drag.startX) / fxDragScaleRef.current,
      top: drag.originTop + (event.clientY - drag.startY) / fxDragScaleRef.current,
    };
    if (fxDragFrameRef.current === null) {
      fxDragFrameRef.current = window.requestAnimationFrame(flushFxDrag);
    }
  };
  const endFxDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (fxDragRef.current?.pointerId === event.pointerId) {
      if (fxDragFrameRef.current !== null) {
        window.cancelAnimationFrame(fxDragFrameRef.current);
        fxDragFrameRef.current = null;
      }
      const pending = fxDragPendingPositionRef.current;
      fxDragPendingPositionRef.current = null;
      if (pending) {
        applyFxVisualPosition(pending);
        setFxDraggedPosition(pending);
      }
      fxDragRef.current = null;
    }
  };
  const inlineInspector =
    !floating && !compact ? (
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
    ) : null;
  const closeFx = useCallback(() => {
    if (fxDragFrameRef.current !== null) {
      window.cancelAnimationFrame(fxDragFrameRef.current);
      fxDragFrameRef.current = null;
    }
    fxDragPendingPositionRef.current = null;
    setFxOpen(false);
    setFxLayout(null);
    setFxDraggedPosition(null);
    fxDragRef.current = null;
    owner?.setActiveSurface("primary");
    triggerRef.current?.focus({ preventScroll: true });
  }, [owner]);
  useEffect(() => {
    if (fxVisible) {
      fxWindowRef.current?.focus({ preventScroll: true });
    }
  }, [fxVisible]);
  useLayoutEffect(() => {
    if (!fxVisible || !fxLayout || !placement) {
      return;
    }
    let frame = 0;
    let framesRemaining = 8;
    const syncFxConnector = () => {
      const surface = fxLayout.surface;
      const popup = fxWindowRef.current;
      const path = fxConnectorPathRef.current;
      const card = composerRef.current?.closest<HTMLElement>("[data-editor-card='true']");
      const header = popup?.querySelector<HTMLElement>(".reduxScriptExpressionFxHeader");
      if (!popup || !path || !card || !header) {
        return;
      }
      const surfaceRect = surface.getBoundingClientRect();
      const renderedScale = surface.offsetWidth > 0 ? surfaceRect.width / surface.offsetWidth : 1;
      const cardRect = card.getBoundingClientRect();
      const popupRect = popup.getBoundingClientRect();
      const headerRect = header.getBoundingClientRect();
      const source =
        placement.side === "left"
          ? { x: cardRect.left, y: cardRect.top + cardRect.height / 2 }
          : placement.side === "below"
            ? { x: cardRect.left + cardRect.width / 2, y: cardRect.bottom }
            : placement.side === "above"
              ? { x: cardRect.left + cardRect.width / 2, y: cardRect.top }
              : { x: cardRect.right, y: cardRect.top + cardRect.height / 2 };
      const target =
        placement.side === "left"
          ? { x: popupRect.right, y: headerRect.top + headerRect.height / 2 }
          : placement.side === "below"
            ? { x: popupRect.left + popupRect.width / 2, y: popupRect.top }
            : placement.side === "above"
              ? { x: popupRect.left + popupRect.width / 2, y: popupRect.bottom }
              : { x: popupRect.left, y: headerRect.top + headerRect.height / 2 };
      const from = {
        x: (source.x - surfaceRect.left) / renderedScale,
        y: (source.y - surfaceRect.top) / renderedScale,
      };
      const end = {
        x: (target.x - surfaceRect.left) / renderedScale,
        y: (target.y - surfaceRect.top) / renderedScale,
      };
      const nextPath = expressionConnectorPath(
        {
          ...placement,
          from,
          to: { x: end.x - fxLeft, y: end.y - fxTop },
        },
        fxLeft,
        fxTop,
        fxLayout.unit,
      );
      if (nextPath) {
        path.setAttribute("d", nextPath);
      }
      framesRemaining -= 1;
      if (framesRemaining > 0) {
        frame = window.requestAnimationFrame(syncFxConnector);
      }
    };
    const popup = fxWindowRef.current;
    const card = composerRef.current?.closest<HTMLElement>("[data-editor-card='true']");
    const refreshAfterAnimation = (event: AnimationEvent) => {
      if (event.animationName !== "redux-script-floating-window-enter") {
        return;
      }
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(syncFxConnector);
    };
    popup?.addEventListener("animationend", refreshAfterAnimation);
    popup?.addEventListener("animationcancel", refreshAfterAnimation);
    card?.addEventListener("animationend", refreshAfterAnimation);
    card?.addEventListener("animationcancel", refreshAfterAnimation);
    frame = window.requestAnimationFrame(syncFxConnector);
    return () => {
      popup?.removeEventListener("animationend", refreshAfterAnimation);
      popup?.removeEventListener("animationcancel", refreshAfterAnimation);
      card?.removeEventListener("animationend", refreshAfterAnimation);
      card?.removeEventListener("animationcancel", refreshAfterAnimation);
      window.cancelAnimationFrame(frame);
    };
  }, [fxVisible, fxLayout, placement, fxLeft, fxTop]);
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
    owner?.setActiveSurface("secondary");
    if (floating) {
      setFxDraft(value);
      setSelectedPath([]);
      setTextEdit(null);
    }
    setFxOpen(true);
  };
  const updateFormulaText = (nextText: string) => {
    const nextValue = parseEditableScriptFormula(
      nextText,
      floating ? "" : memberJoinLabel,
      floating ? "" : propertySuffixLabel,
    );
    setTextEdit({ value: nextValue ?? fxValue, text: nextText });
    if (nextValue !== null) {
      changeFxValue(nextValue);
    }
  };
  const compactInput = (
    <Input
      className="reduxScriptExpressionInput"
      value={textDraft}
      disabled={readOnly}
      aria-label={t("workspace.scripts.studio.expression.textInput")}
      aria-invalid={textInvalid}
      onChange={(event) => updateFormulaText(event.currentTarget.value)}
    />
  );
  const connectorPath =
    fxLayout && placement ? expressionConnectorPath(placement, fxLeft, fxTop, fxLayout.unit) : null;
  const fxWindow =
    fxVisible && fxLayout && placement
      ? createPortal(
          <>
            {connectorPath && (
              <svg
                className="reduxScriptExpressionFxConnector"
                aria-hidden="true"
                focusable="false"
              >
                <path ref={fxConnectorPathRef} d={connectorPath} />
              </svg>
            )}
            <ScriptEquationEditorPopup
              value={formulaText}
              variables={variables}
              bindings={bindings}
              readOnly={readOnly}
              onChange={updateFormulaText}
              onClose={closeFx}
              onActivate={() => owner?.setActiveSurface("secondary")}
              isActive={owner?.activeSurface === "secondary"}
              style={{
                left: fxLeft,
                top: fxTop,
                width: placement.width,
                maxHeight: placement.maxHeight,
                height: placement.maxHeight,
              }}
              windowRef={fxWindowRef}
              onHeaderPointerDown={beginFxDrag}
              onHeaderPointerMove={moveFxDrag}
              onHeaderPointerUp={endFxDrag}
              onHeaderPointerCancel={endFxDrag}
            />
          </>,
          fxLayout.surface,
        )
      : null;
  return (
    <div
      ref={composerRef}
      className={
        floating
          ? "reduxScriptExpressionField"
          : `redux-script-expression-composer${compact ? " is-compact" : ""}`
      }
    >
      <div className={floating ? "reduxScriptExpressionFieldRow" : "reduxScriptExpressionInputRow"}>
        {floating ? (
          floating.showPreview && (
            <span title={expressionToSource(value)}>{formatExpressionText(value, textLabels)}</span>
          )
        ) : compact ? (
          compactInput
        ) : (
          <ExpressionTree
            value={value}
            selectedPath={selectedPath}
            variable={variable}
            onSelect={selectPath}
            onMove={moveSelected}
          />
        )}
        {!floating && !compact && inlineInspector}
        {advanced && (
          <Button
            ref={triggerRef}
            className={`reduxScriptExpressionFxButton${fxOpen ? " active" : ""}`}
            size="sm"
            density="compact"
            variant="plain"
            aria-expanded={fxOpen}
            aria-haspopup="dialog"
            aria-label={floating?.label ?? t("workspace.scripts.studio.expression.fx")}
            onClick={toggleFx}
          >
            <Icon name="fx" size={14} />
          </Button>
        )}
      </div>
      {fxWindow}
    </div>
  );
}
