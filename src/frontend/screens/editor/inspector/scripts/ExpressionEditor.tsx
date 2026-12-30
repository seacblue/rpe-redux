/**
 * Progressive Plan A expression editor: starts as an optional schema control with a
 * one-click `fx` toggle, and expands into a shared-AST bidirectional formula bar,
 * reference drawer, navigable AST preview tree, four-layer property sheet inspector,
 * local undo/redo stack, live syntax validity gate, and canvas-embedded FX popup.
 */
/* eslint-disable max-lines -- coordinates progressive dual-view editing, local undo history, and canvas popup placement for one expression slot. */

import { createPortal } from "react-dom";
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import type { FormattedScriptDiagnostic } from "../../../../../core/scripts/compiler/diagnosticMessages.ts";
import type { EntityTargetCandidate } from "../../../../../core/scripts/compiler/entityTargets.ts";
import type { StepScopeBinding, StepValueType } from "../../../../../core/scripts/steps.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
import { ExpressionInspector } from "./ExpressionInspector.tsx";
import { ExpressionReferences } from "./ExpressionReferences.tsx";
import { ExpressionTree } from "./ExpressionTree.tsx";
import {
  normalizePopupPosition,
  expressionConnectorPath,
  placeExpressionPopup,
  type ExpressionPopupPlacement,
} from "./expressionPopupPlacement.ts";
import { ScriptEquationEditorPopup } from "./ScriptEquationEditorModal.tsx";
import {
  argumentPathIndex,
  expressionValueAtPath,
  expressionValueKind,
  firstSelectableExpressionPath,
  formatExpressionFormula,
  formatExpressionText,
  isBeatValue,
  isEmptyExpression,
  itemPathIndex,
  parentExpressionPath,
  recomposeExpression,
  updateExpressionValueAtPath,
  type ExpressionDraftValue,
  type ExpressionPath,
  type ExpressionPathPart,
} from "./scriptExpressionEditorModel.ts";
import { parseEditableScriptFormulaWithError, type ExpectedFormulaType } from "./scriptFormula.ts";

type Variable = "line" | "note" | "event";
type BindingInfo = StepScopeBinding;
export type ExpressionEditorMode = "value" | "target" | "predicate";
export type ExpectedExpressionType = ExpectedFormulaType;

type FxLayout = {
  readonly portalHost: HTMLElement;
  readonly unit: number;
  /** Viewport pixels per unscaled host CSS pixel. */
  readonly scale: number;
  readonly viewport: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly placement: ExpressionPopupPlacement;
};

/** Map a portal host's local CSS pixels to viewport coordinates. */
function hostGeometryOf(host: HTMLElement): {
  readonly left: number;
  readonly top: number;
  readonly scale: number;
} {
  if (host === document.body) {
    return { left: 0, top: 0, scale: 1 };
  }
  const rect = host.getBoundingClientRect();
  const scale = host.offsetWidth > 0 && rect.width > 0 ? rect.width / host.offsetWidth : 1;
  return { left: rect.left, top: rect.top, scale };
}

const MAX_LOCAL_HISTORY = 50;

const EXPANDABLE_KINDS: ReadonlySet<string> = new Set([
  "unary",
  "member",
  "index",
  "binary",
  "conditional",
  "method",
  "beatOffset",
  "array",
]);

function isSimpleLiteralForSchema(
  value: ExpressionDraftValue,
  expectedType?: ExpectedExpressionType,
): boolean {
  if (typeof value === "number" && Number.isFinite(value)) {
    return true;
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (isBeatValue(value)) {
    return true;
  }
  if (
    expectedType === "array" &&
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "kind" in value &&
    value.kind === "numberList"
  ) {
    return true;
  }
  return false;
}

function defaultLiteralForExpectedType(
  expectedType?: ExpectedExpressionType,
): ExpressionDraftValue {
  switch (expectedType) {
    case "string":
      return "";
    case "boolean":
      return false;
    case "beat":
      return [0, 0, 1];
    case "color":
      return "#FFFFFF";
    case "array":
      return { kind: "numberList", items: [] };
    default:
      return 0;
  }
}

/** Lets the primary step editor close every secondary expression surface first. */
export const ExpressionEditorOwnerContext = createContext<{
  registerClose(close: () => void): () => void;
  activate(close: () => void): void;
  activeSurface: "primary" | "secondary";
  setActiveSurface(surface: "primary" | "secondary"): void;
} | null>(null);

/** Props for the progressive Plan A expression editor. */
export interface ExpressionEditorProps {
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
  /** Whether the pop-out `fx` equation trigger is shown. Defaults to `true` under Plan A. */
  advanced?: boolean;
  /** Render a compact inline formula input paired with the pop-out FX popup. */
  compact?: boolean;
  /** Choose whether compact input text uses friendly labels or the authored formula syntax. */
  compactTextMode?: "friendly" | "formula";
  /** Open with a separate draft and commit it back via an explicit Apply button. */
  floating?: {
    readonly label: string;
    readonly result: "boolean" | "array";
    readonly showPreview?: boolean;
  };
  /** Expected value type for Beat/array disambiguation and safe reset defaults. */
  expectedType?: ExpectedExpressionType;
  /** Declared script parameter names offered in references and parameter pickers. */
  parameterNames?: readonly string[];
  /** Portable semantic target candidates for CRUD target slots. */
  targetCandidates?: readonly EntityTargetCandidate[];
  /** Reports live syntax or inspector validation state so the parent card can gate Apply. */
  onValidityChange?: (valid: boolean, error?: string | null) => void;
  /** Localized compiler diagnostics belonging to this expression slot. */
  diagnostics?: readonly FormattedScriptDiagnostic[];
  /** Initial progressive mode when `schemaControl` is provided. */
  defaultMode?: "schema" | "expression";
  /** Simple schema-driven form control displayed before expanding into expression mode. */
  schemaControl?: ReactNode;
}

/** Render one progressive expression slot sharing a single canonical AST. */
export function ExpressionEditor({
  value,
  variable,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  readOnly,
  allowRemove = false,
  validObjectIds,
  expressionPath = [],
  onChange,
  onFocus,
  mode = "value",
  floating,
  compact = false,
  compactTextMode = "friendly",
  advanced = true,
  expectedType,
  parameterNames = [],
  targetCandidates = [],
  onValidityChange,
  diagnostics = [],
  defaultMode = "schema",
  schemaControl,
}: ExpressionEditorProps) {
  const { t, tRaw } = useTranslation();
  const owner = useContext(ExpressionEditorOwnerContext);
  const memberJoinLabel = t("workspace.scripts.studio.expression.memberJoin" as never);
  const propertySuffixLabel = t("workspace.scripts.studio.expression.propertySuffix" as never);
  const textLabels = useMemo(
    () =>
      ({
        variable,
        memberJoin: memberJoinLabel,
        propertySuffix: propertySuffixLabel,
        methodCount: t("workspace.scripts.studio.expression.method.count" as never),
        methodAggregate: t("workspace.scripts.studio.expression.method.aggregate" as never),
      }) as const,
    [memberJoinLabel, propertySuffixLabel, t, variable],
  );

  const [expressionExpanded, setExpressionExpanded] = useState<boolean>(
    () =>
      !schemaControl ||
      defaultMode === "expression" ||
      !isSimpleLiteralForSchema(value, expectedType),
  );
  const effectiveExpanded =
    expressionExpanded || !schemaControl || !isSimpleLiteralForSchema(value, expectedType);

  const [selectedPath, setSelectedPath] = useState<ExpressionPath>(() =>
    EXPANDABLE_KINDS.has(expressionValueKind(value)) ? [] : firstSelectableExpressionPath(value),
  );
  const [referencesOpen, setReferencesOpen] = useState(false);
  const [fxOpen, setFxOpen] = useState(false);
  const [fxDraft, setFxDraft] = useState<ExpressionDraftValue>(value);
  const fxValue = floating ? fxDraft : value;

  const [history, setHistory] = useState<{
    readonly undo: readonly ExpressionDraftValue[];
    readonly redo: readonly ExpressionDraftValue[];
  }>({ undo: [], redo: [] });
  const historyRef = useRef(history);
  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  const [inspectorError, setInspectorError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const applyButtonRef = useRef<HTMLButtonElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const fxWindowRef = useRef<HTMLDivElement>(null);
  const fxDragRef = useRef<{
    readonly pointerId: number;
    readonly startX: number;
    readonly startY: number;
    readonly originLeft: number;
    readonly originTop: number;
    readonly scale: number;
  } | null>(null);
  const fxDragFrameRef = useRef<number | null>(null);
  const fxDragPendingPositionRef = useRef<{ left: number; top: number } | null>(null);
  const fxConnectorPathRef = useRef<SVGPathElement>(null);
  const fxPositionLockRef = useRef<{ readonly left: number; readonly top: number } | null>(null);
  const fxWidthLockRef = useRef<number | null>(null);
  const [fxLayout, setFxLayout] = useState<FxLayout | null>(null);
  const [fxDraggedPosition, setFxDraggedPosition] = useState<{
    readonly left: number;
    readonly top: number;
  } | null>(null);

  const canonicalFormula = useMemo(
    () => (isEmptyExpression(fxValue) ? "" : formatExpressionFormula(fxValue, variable)),
    [fxValue, variable],
  );
  const formattedText = useMemo(
    () =>
      floating
        ? canonicalFormula
        : compact
          ? compactTextMode === "formula"
            ? canonicalFormula
            : formatExpressionText(value, textLabels)
          : canonicalFormula,
    [canonicalFormula, compact, compactTextMode, floating, textLabels, value],
  );

  const [textEdit, setTextEdit] = useState<{
    readonly value: ExpressionDraftValue;
    readonly text: string;
  } | null>(null);
  const textDraft = textEdit?.value === fxValue ? textEdit.text : formattedText;
  const formulaText = textEdit?.value === fxValue ? textEdit.text : canonicalFormula;

  const effectivePath = useMemo(
    () => (expressionValueAtPath(fxValue, selectedPath) === undefined ? [] : selectedPath),
    [fxValue, selectedPath],
  );
  const selectedValue = expressionValueAtPath(fxValue, effectivePath) ?? fxValue;

  const formulaParseOptions = useMemo(
    () => (expectedType ? { expectedType } : undefined),
    [expectedType],
  );

  const activeTextError = useMemo<string | null>(() => {
    if (textEdit === null || textEdit.value !== fxValue) {
      return null;
    }
    if (textEdit.text.trim() === "" && isEmptyExpression(fxValue)) {
      return null;
    }
    const useLocalizedJoin = compact && compactTextMode === "friendly" && !floating && !fxOpen;
    const parsed = parseEditableScriptFormulaWithError(
      textEdit.text,
      useLocalizedJoin ? memberJoinLabel : "",
      useLocalizedJoin ? propertySuffixLabel : "",
      formulaParseOptions,
    );
    if (parsed.ok) {
      return null;
    }
    return tRaw("workspace.scripts.studio.expression.formulaInvalid", {
      detail: parsed.error,
    });
  }, [
    compact,
    compactTextMode,
    floating,
    formulaParseOptions,
    fxOpen,
    fxValue,
    memberJoinLabel,
    propertySuffixLabel,
    tRaw,
    textEdit,
  ]);

  const combinedError = activeTextError ?? inspectorError;
  const onValidityChangeRef = useRef(onValidityChange);
  useEffect(() => {
    onValidityChangeRef.current = onValidityChange;
  }, [onValidityChange]);
  useEffect(() => {
    onValidityChangeRef.current?.(combinedError === null, combinedError);
  }, [combinedError]);

  const changeFxValue = useCallback(
    (next: ExpressionDraftValue, recordHistory = true) => {
      if (recordHistory) {
        const current = historyRef.current;
        const nextHistory = {
          undo: [...current.undo.slice(-(MAX_LOCAL_HISTORY - 1)), fxValue],
          redo: [],
        };
        historyRef.current = nextHistory;
        setHistory(nextHistory);
      }
      if (floating) {
        setFxDraft(next);
      } else {
        onChange(next);
      }
    },
    [floating, fxValue, onChange],
  );

  const handleUndo = useCallback(() => {
    if (readOnly) {
      return;
    }
    const current = historyRef.current;
    if (current.undo.length === 0) {
      return;
    }
    const previous = current.undo[current.undo.length - 1];
    const nextHistory = {
      undo: current.undo.slice(0, -1),
      redo: [...current.redo.slice(-(MAX_LOCAL_HISTORY - 1)), fxValue],
    };
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    setTextEdit(null);
    if (floating) {
      setFxDraft(previous);
    } else {
      onChange(previous);
    }
  }, [floating, fxValue, onChange, readOnly]);

  const handleRedo = useCallback(() => {
    if (readOnly) {
      return;
    }
    const current = historyRef.current;
    if (current.redo.length === 0) {
      return;
    }
    const next = current.redo[current.redo.length - 1];
    const nextHistory = {
      undo: [...current.undo.slice(-(MAX_LOCAL_HISTORY - 1)), fxValue],
      redo: current.redo.slice(0, -1),
    };
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    setTextEdit(null);
    if (floating) {
      setFxDraft(next);
    } else {
      onChange(next);
    }
  }, [floating, fxValue, onChange, readOnly]);

  const selectPath = useCallback(
    (path: ExpressionPath) => {
      setSelectedPath(path);
      onFocus?.([...expressionPath, ...path]);
    },
    [expressionPath, onFocus],
  );

  const updateSelected = useCallback(
    (next: ExpressionDraftValue) => {
      if (readOnly) {
        return;
      }
      setTextEdit(null);
      changeFxValue(updateExpressionValueAtPath(fxValue, effectivePath, () => next));
    },
    [changeFxValue, effectivePath, fxValue, readOnly],
  );

  const moveSelected = useCallback(
    (from: ExpressionPath, to: ExpressionPath) => {
      if (readOnly) {
        return;
      }
      const result = recomposeExpression(fxValue, from, to, "swap");
      if (result.ok) {
        setTextEdit(null);
        setSelectedPath(result.focusPath);
        onFocus?.([...expressionPath, ...result.focusPath]);
        changeFxValue(result.value);
      }
    },
    [changeFxValue, expressionPath, fxValue, onFocus, readOnly],
  );

  const updateFormulaText = useCallback(
    (nextText: string, localizedMode = false) => {
      if (readOnly) {
        return;
      }
      const parsed = parseEditableScriptFormulaWithError(
        nextText,
        localizedMode ? memberJoinLabel : "",
        localizedMode ? propertySuffixLabel : "",
        formulaParseOptions,
      );
      if (parsed.ok) {
        setTextEdit({ value: parsed.value, text: nextText });
        changeFxValue(parsed.value);
      } else {
        setTextEdit({ value: fxValue, text: nextText });
      }
    },
    [changeFxValue, formulaParseOptions, fxValue, memberJoinLabel, propertySuffixLabel, readOnly],
  );

  const insertReferenceSnippet = useCallback(
    (snippet: string, isFunction = false) => {
      if (readOnly) {
        return;
      }
      const current = formulaText.trim();
      let nextFormula: string;
      if (isFunction) {
        if (snippet === "addBeat") {
          nextFormula =
            current && current !== "0" ? `addBeat(${current}, 1, 4)` : "addBeat([0, 0, 1], 1, 4)";
        } else if (snippet === "clamp") {
          nextFormula = current ? `clamp(${current}, 0, 1)` : "clamp(0, 0, 1)";
        } else if (snippet === "lerp") {
          nextFormula = current ? `lerp(${current}, 1, 0.5)` : "lerp(0, 1, 0.5)";
        } else if (snippet === "random") {
          nextFormula = current ? `random(${current}, 0, 1)` : "random(0, 0, 1)";
        } else {
          nextFormula = current ? `${snippet}(${current})` : `${snippet}(0)`;
        }
      } else if (!current || current === "0" || current === "false" || current === '""') {
        nextFormula = snippet;
      } else if (/[+\-*/%<>=(,?:]\s*$/u.test(current)) {
        nextFormula = `${current} ${snippet}`;
      } else {
        nextFormula = `${current} + ${snippet}`;
      }
      updateFormulaText(nextFormula, false);
    },
    [formulaText, readOnly, updateFormulaText],
  );

  const resetExpression = useCallback(() => {
    if (readOnly) {
      return;
    }
    setTextEdit(null);
    setSelectedPath([]);
    changeFxValue(defaultLiteralForExpectedType(expectedType));
  }, [changeFxValue, expectedType, readOnly]);

  const handleInspectorValidity = useCallback((valid: boolean, error?: string | null) => {
    setInspectorError(valid ? null : (error ?? null));
  }, []);

  /** Mount the FX popup inside the editor layer so it pans and zooms with the canvas. */
  useLayoutEffect(() => {
    if (!fxOpen) {
      return;
    }
    const composer = composerRef.current;
    const card = composer?.closest<HTMLElement>("[data-editor-card='true']") ?? composer;
    const editorLayer = card?.closest<HTMLElement>(".redux-script-flow-editor-layer") ?? null;
    const flowScroll = card?.closest<HTMLElement>(".redux-script-flow-scroll") ?? null;
    const surface =
      card?.closest<HTMLElement>(".redux-script-flow-canvas-surface") ??
      flowScroll?.querySelector<HTMLElement>(".redux-script-flow-canvas-surface") ??
      null;
    // Measure and place everything in the editor layer's local coordinate
    // system. The canvas transform then moves and scales the popup with the
    // graph, while drag deltas are converted back from viewport pixels.
    const portalHost = editorLayer ?? flowScroll ?? surface?.parentElement ?? document.body;
    if (!card || !portalHost) {
      return;
    }

    const measure = () => {
      const isDocumentBody = portalHost === document.body;
      const host = hostGeometryOf(portalHost);
      const unit = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const toHostBounds = (rect: {
        readonly left: number;
        readonly top: number;
        readonly width: number;
        readonly height: number;
      }) => ({
        x: (rect.left - host.left) / host.scale,
        y: (rect.top - host.top) / host.scale,
        width: rect.width / host.scale,
        height: rect.height / host.scale,
      });
      const viewportRect = isDocumentBody
        ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
        : (flowScroll?.getBoundingClientRect() ?? portalHost.getBoundingClientRect());
      const viewportBounds = toHostBounds(viewportRect);
      const cardBounds = toHostBounds(card.getBoundingClientRect());
      const stepBounds = surface
        ? Array.from(surface.querySelectorAll<HTMLElement>(".redux-script-step-surface"), (step) =>
            toHostBounds(step.getBoundingClientRect()),
          )
        : [];
      const placement = placeExpressionPopup(cardBounds, viewportBounds, unit, stepBounds);
      // A live drag owns the popup position. Canvas/style measurements may
      // continue while the primary editor animates, but must not re-place the
      // secondary window underneath the pointer.
      if (fxDragRef.current) {
        return;
      }
      // Keep the floating expression window's size and position stable for
      // its lifetime; moving the primary editor may only move the connector.
      const lockedWidth = fxWidthLockRef.current ?? placement.width;
      fxWidthLockRef.current = lockedWidth;
      if (!fxPositionLockRef.current) {
        const initialPosition = { left: placement.x, top: placement.y };
        fxPositionLockRef.current = initialPosition;
        setFxDraggedPosition(initialPosition);
      }
      const source = placement.from ?? {
        x: cardBounds.x + cardBounds.width / 2,
        y: cardBounds.y + cardBounds.height / 2,
      };
      const target = placement.to ?? {
        x: lockedWidth / 2,
        y: placement.maxHeight / 2,
      };
      const stablePlacement: ExpressionPopupPlacement = {
        ...placement,
        ...(placement.side ? {} : { side: "right" as const }),
        from: source,
        to: { x: lockedWidth / 2, y: target.y },
        width: lockedWidth,
      };
      setFxLayout({
        portalHost,
        unit,
        scale: host.scale,
        viewport: viewportBounds,
        placement: stablePlacement,
      });
    };

    measure();
    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(card, { attributes: true, attributeFilter: ["style"] });
    if (surface) {
      mutationObserver.observe(surface, { attributes: true, attributeFilter: ["style"] });
    }
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    resizeObserver?.observe(card);
    if (portalHost !== document.body) {
      resizeObserver?.observe(portalHost);
    }
    if (flowScroll && flowScroll !== portalHost) {
      resizeObserver?.observe(flowScroll);
    }
    window.addEventListener("resize", measure);
    return () => {
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [fxOpen]);

  const placement = fxLayout?.placement;
  const fxVisible = fxOpen && fxLayout !== null;
  const initialPosition = useMemo(() => {
    if (!fxLayout || !placement) {
      return { left: 0, top: 0 };
    }
    return normalizePopupPosition(
      fxDraggedPosition?.left ?? placement.x,
      fxDraggedPosition?.top ?? placement.y,
    );
  }, [fxDraggedPosition, fxLayout, placement]);
  const fxLeft = initialPosition.left;
  const fxTop = initialPosition.top;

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
    // Materialize the current position before the first pointer move so a
    // measurement-triggered render cannot fall back to the auto-placement.
    const locked = fxPositionLockRef.current;
    const origin = locked ? { left: locked.left, top: locked.top } : { left: fxLeft, top: fxTop };
    fxPositionLockRef.current = origin;
    setFxDraggedPosition(origin);
    event.currentTarget.setPointerCapture(event.pointerId);
    fxDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: origin.left,
      originTop: origin.top,
      scale: fxLayout.scale > 0 ? fxLayout.scale : 1,
    };
  };

  const flushFxDrag = () => {
    fxDragFrameRef.current = null;
    const next = fxDragPendingPositionRef.current;
    fxDragPendingPositionRef.current = null;
    if (next) {
      fxPositionLockRef.current = next;
      applyFxVisualPosition(next);
    }
  };

  const moveFxDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = fxDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !fxLayout || !placement) {
      return;
    }
    const scale = drag.scale > 0 ? drag.scale : 1;
    const next = normalizePopupPosition(
      drag.originLeft + (event.clientX - drag.startX) / scale,
      drag.originTop + (event.clientY - drag.startY) / scale,
    );
    fxDragPendingPositionRef.current = { left: next.left, top: next.top };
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
        fxPositionLockRef.current = pending;
        applyFxVisualPosition(pending);
      }
      const finalPosition = fxPositionLockRef.current;
      if (finalPosition) {
        setFxDraggedPosition(finalPosition);
      }
      fxDragRef.current = null;
    }
  };

  const closeFx = useCallback(() => {
    if (fxDragFrameRef.current !== null) {
      window.cancelAnimationFrame(fxDragFrameRef.current);
      fxDragFrameRef.current = null;
    }
    fxDragPendingPositionRef.current = null;
    setFxOpen(false);
    setFxLayout(null);
    setFxDraggedPosition(null);
    fxPositionLockRef.current = null;
    fxWidthLockRef.current = null;
    fxDragRef.current = null;
    owner?.setActiveSurface("primary");
    triggerRef.current?.focus({ preventScroll: true });
  }, [owner]);

  useLayoutEffect(() => {
    if (!fxVisible || !fxLayout || !placement) {
      return;
    }
    let frame = 0;
    let framesRemaining = 6;
    const syncFxConnector = () => {
      const popup = fxWindowRef.current;
      const path = fxConnectorPathRef.current;
      const card =
        composerRef.current?.closest<HTMLElement>("[data-editor-card='true']") ??
        composerRef.current;
      if (!popup || !path || !card) {
        return;
      }
      const host = hostGeometryOf(fxLayout.portalHost);
      const scale = host.scale > 0 ? host.scale : 1;
      const cardRect = card.getBoundingClientRect();
      const popupRect = popup.getBoundingClientRect();
      const from = {
        x: (cardRect.left + cardRect.width / 2 - host.left) / scale,
        y: (cardRect.top + cardRect.height / 2 - host.top) / scale,
      };
      const end = {
        x: (popupRect.left + popupRect.width / 2 - host.left) / scale,
        y: (popupRect.top + popupRect.height / 2 - host.top) / scale,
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
    frame = window.requestAnimationFrame(syncFxConnector);
    return () => window.cancelAnimationFrame(frame);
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

  const handleContainerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const inTextEntry = Boolean(target?.closest("input, textarea, select"));
    if (event.key === "Backspace" || event.key === "Delete") {
      if (!inTextEntry) {
        event.stopPropagation();
      }
      return;
    }
    const modifier = event.ctrlKey || event.metaKey;
    const lowerKey = event.key.toLowerCase();
    if (modifier && (lowerKey === "z" || lowerKey === "y")) {
      event.stopPropagation();
      if (!inTextEntry && !readOnly) {
        event.preventDefault();
        if (lowerKey === "y" || (lowerKey === "z" && event.shiftKey)) {
          handleRedo();
        } else {
          handleUndo();
        }
      }
    }
  };

  const partLabel = (part: ExpressionPathPart): string => {
    const argIdx = argumentPathIndex(part);
    if (argIdx !== undefined) {
      return tRaw("workspace.scripts.studio.expression.path.argument", { index: argIdx + 1 });
    }
    const itemIdx = itemPathIndex(part);
    if (itemIdx !== undefined) {
      return `#${itemIdx + 1}`;
    }
    if (part === "memberName") {
      return tRaw("workspace.scripts.studio.expression.propertyName");
    }
    const key = `workspace.scripts.studio.expression.path.${part}`;
    const translated = tRaw(key);
    return translated === key ? part : translated;
  };

  const fxButton = advanced ? (
    <Button
      ref={triggerRef}
      className={`reduxScriptExpressionFxButton${fxOpen ? " active" : ""}`}
      size="sm"
      density="compact"
      variant="plain"
      aria-expanded={fxOpen}
      aria-haspopup="dialog"
      aria-label={floating?.label ?? t("workspace.scripts.studio.expression.fx" as never)}
      onClick={toggleFx}
    >
      <Icon name="fx" size={14} />
    </Button>
  ) : null;

  const floatingFooter = floating ? (
    <>
      <Button size="sm" variant="outlined" onClick={closeFx}>
        {t("workspace.scripts.studio.editor.cancel" as never)}
      </Button>
      <Button
        ref={applyButtonRef}
        size="sm"
        variant="solid"
        disabled={readOnly}
        data-validation-state={combinedError ? "incomplete" : undefined}
        onClick={() => {
          if (
            reportValidationIssues(applyButtonRef.current, [
              {
                control:
                  fxWindowRef.current?.querySelector<HTMLTextAreaElement>("textarea") ?? null,
                message: combinedError ?? "",
              },
            ])
          ) {
            return;
          }
          onChange(fxDraft);
          closeFx();
        }}
      >
        {t("workspace.scripts.studio.editor.apply" as never)}
      </Button>
    </>
  ) : null;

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
              parameterNames={parameterNames}
              variableTypes={variableTypes}
              readOnly={readOnly}
              error={activeTextError}
              canUndo={history.undo.length > 0}
              canRedo={history.redo.length > 0}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onChange={(nextText) => updateFormulaText(nextText, false)}
              onClose={closeFx}
              onActivate={() => owner?.setActiveSurface("secondary")}
              isActive={owner?.activeSurface === "secondary"}
              footer={floatingFooter}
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
          fxLayout.portalHost,
        )
      : null;

  if (schemaControl && !effectiveExpanded && !floating) {
    return (
      <div
        ref={composerRef}
        className="redux-script-expression-composer is-schema-mode"
        onKeyDown={handleContainerKeyDown}
      >
        <div className="redux-script-expression-schema-row">
          <div className="redux-script-expression-schema-control">{schemaControl}</div>
          <Button
            ref={triggerRef}
            className="reduxScriptExpressionFxButton"
            size="sm"
            density="compact"
            variant="plain"
            aria-expanded={false}
            aria-label={t("workspace.scripts.studio.expression.switchToFormula" as never)}
            title={t("workspace.scripts.studio.expression.switchToFormula" as never)}
            onClick={() => setExpressionExpanded(true)}
          >
            <Icon name="fx" size={14} />
          </Button>
        </div>
      </div>
    );
  }

  const inlineInspector =
    !floating && !compact ? (
      <ExpressionInspector
        value={selectedValue}
        rootValue={fxValue}
        selectedPath={effectivePath}
        variable={variable}
        bindings={bindings}
        variables={variables}
        variableTypes={variableTypes}
        parameterNames={parameterNames}
        targetCandidates={targetCandidates}
        diagnostics={diagnostics}
        readOnly={readOnly}
        validObjectIds={validObjectIds}
        mode={mode}
        onChange={updateSelected}
        onSelectPath={selectPath}
        onValidityChange={handleInspectorValidity}
      />
    ) : null;

  const canReturnToSchema = Boolean(
    schemaControl && isSimpleLiteralForSchema(fxValue, expectedType) && !activeTextError,
  );
  const parentPath = parentExpressionPath(fxValue, effectivePath);

  return (
    <div
      ref={composerRef}
      className={
        floating
          ? "reduxScriptExpressionField"
          : `redux-script-expression-composer${compact ? " is-compact" : " is-plan-a"}`
      }
      onKeyDown={handleContainerKeyDown}
    >
      {floating ? (
        <div className="reduxScriptExpressionFieldRow">
          {floating.showPreview && (
            <span data-tip-title={canonicalFormula}>{formatExpressionText(value, textLabels)}</span>
          )}
          {fxButton}
        </div>
      ) : compact ? (
        <div className="redux-script-expression-compact-wrap">
          <div className="reduxScriptExpressionInputRow">
            <Input
              className="reduxScriptExpressionInput"
              value={textDraft}
              disabled={readOnly}
              placeholder={t("workspace.scripts.studio.expression.formulaPlaceholder" as never)}
              aria-label={t("workspace.scripts.studio.expression.textInput" as never)}
              aria-invalid={Boolean(activeTextError)}
              onChange={(event) => updateFormulaText(event.currentTarget.value, true)}
            />
            {allowRemove && !readOnly && (
              <IconButton
                icon="trash"
                size="small"
                variant="plain"
                label={t("workspace.scripts.studio.expression.clear" as never)}
                onClick={resetExpression}
              />
            )}
            {fxButton}
          </div>
        </div>
      ) : (
        <div className="redux-script-expression-plan-a">
          <div className="redux-script-expression-formula-bar">
            <Input
              className="reduxScriptExpressionInput redux-script-expression-formula-input"
              value={formulaText}
              disabled={readOnly}
              placeholder={t("workspace.scripts.studio.expression.formulaPlaceholder" as never)}
              aria-label={t("workspace.scripts.studio.expression.textInput" as never)}
              aria-invalid={Boolean(activeTextError)}
              onChange={(event) => updateFormulaText(event.currentTarget.value, false)}
            />
            <div className="redux-script-expression-toolbar">
              <Button
                size="sm"
                density="compact"
                variant="outlined"
                aria-expanded={referencesOpen}
                onClick={() => setReferencesOpen((open) => !open)}
              >
                {t("workspace.scripts.studio.expression.references" as never)}
              </Button>
              <IconButton
                icon="undo"
                size="small"
                variant="plain"
                disabled={readOnly || history.undo.length === 0}
                label={t("workspace.scripts.studio.expression.undo" as never)}
                onClick={handleUndo}
              />
              <IconButton
                icon="redo"
                size="small"
                variant="plain"
                disabled={readOnly || history.redo.length === 0}
                label={t("workspace.scripts.studio.expression.redo" as never)}
                onClick={handleRedo}
              />
              {allowRemove && !readOnly && (
                <IconButton
                  icon="trash"
                  size="small"
                  variant="plain"
                  label={t("workspace.scripts.studio.expression.clear" as never)}
                  onClick={resetExpression}
                />
              )}
              {canReturnToSchema && (
                <Button
                  size="sm"
                  density="compact"
                  variant="plain"
                  onClick={() => setExpressionExpanded(false)}
                >
                  {t("workspace.scripts.studio.expression.switchToForm" as never)}
                </Button>
              )}
              {fxButton}
            </div>
          </div>
          {referencesOpen && (
            <ExpressionReferences
              bindings={bindings}
              variables={variables}
              parameterNames={parameterNames}
              readOnly={readOnly}
              onChoose={updateSelected}
              onInsertFormula={insertReferenceSnippet}
            />
          )}
          <div
            className="redux-script-expression-breadcrumbs"
            aria-label={t("workspace.scripts.studio.editor.expressionHierarchy" as never)}
          >
            <Button
              size="sm"
              density="compact"
              variant={effectivePath.length === 0 ? "outlined" : "plain"}
              onClick={() => selectPath([])}
            >
              {t("workspace.scripts.studio.expression.rootPath" as never)}
            </Button>
            {effectivePath.map((part, index) => {
              const stepPath = effectivePath.slice(0, index + 1);
              const isCurrent = index === effectivePath.length - 1;
              return (
                <Fragment key={stepPath.join(".")}>
                  <span className="redux-script-expression-breadcrumb-sep" aria-hidden="true">
                    /
                  </span>
                  <Button
                    size="sm"
                    density="compact"
                    variant={isCurrent ? "outlined" : "plain"}
                    onClick={() => selectPath(stepPath)}
                  >
                    {partLabel(part)}
                  </Button>
                </Fragment>
              );
            })}
            {parentPath !== null && (
              <Button
                size="sm"
                density="compact"
                variant="plain"
                className="redux-script-expression-parent-btn"
                onClick={() => selectPath(parentPath)}
              >
                <Icon name="chevronUp" size={12} />
                {t("workspace.scripts.studio.expression.parentUp" as never)}
              </Button>
            )}
          </div>
          <ExpressionTree
            value={fxValue}
            selectedPath={effectivePath}
            variable={variable}
            onSelect={selectPath}
            onMove={readOnly ? undefined : moveSelected}
          />
          {!floating && !compact && inlineInspector}
        </div>
      )}
      {fxWindow}
    </div>
  );
}
