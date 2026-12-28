/**
 * Renders a compact, fully navigable AST expression preview with safe non-destructive
 * pointer drag-and-drop recomposition.
 *
 * Every leaf, child slot, and composite operator token stays interactive so users can
 * drill down from the root or jump back to any composite parent without getting locked.
 */

import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "../../../../../i18n/react.ts";
import { publishFlowInteraction } from "./flowInteractionEvents.ts";
import {
  argumentPathPart,
  effectiveMethodArgs,
  expressionPathKey,
  expressionValueKind,
  formatExpressionFormula,
  isDirectlySelectableExpression,
  isEmptyExpression,
  itemPathPart,
  recomposeExpression,
  type ExpressionDraftValue,
  type ExpressionPath,
} from "./scriptExpressionEditorModel.ts";

type Variable = "line" | "note" | "event";

type DragContextValue = {
  draggingPath: ExpressionPath | null;
  dragOverPath: ExpressionPath | null;
  begin(path: ExpressionPath, event: PointerEvent<HTMLSpanElement>): void;
  over(path: ExpressionPath): void;
  leave(path?: ExpressionPath): void;
  cancel(): void;
  consumeSuppressedClick(): boolean;
};

const ExpressionDragContext = createContext<DragContextValue | null>(null);

const binarySymbols: Readonly<Record<string, string>> = {
  add: "+",
  subtract: "−",
  multiply: "×",
  divide: "÷",
  modulo: "%",
  equal: "===",
  notEqual: "!==",
  less: "<",
  lessOrEqual: "≤",
  greater: ">",
  greaterOrEqual: "≥",
  and: "&&",
  or: "||",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expressionLeafText(
  value: ExpressionDraftValue,
  variable: Variable,
  emptyLabel: string,
): ReactNode {
  const kind = expressionValueKind(value);
  if (isEmptyExpression(value)) {
    return <span className="redux-script-expression-empty-label">{emptyLabel}</span>;
  }
  if (kind === "literal-number" || kind === "literal-boolean") {
    return String(value);
  }
  if (kind === "literal-string") {
    return JSON.stringify(value);
  }
  if (kind === "numberList" && isRecord(value) && Array.isArray(value.items)) {
    return `[${value.items.join(", ")}]`;
  }
  if (kind === "literal-beat" && Array.isArray(value)) {
    return `[${value.join(", ")}]`;
  }
  if (kind === "parameter" && isRecord(value)) {
    return `params.${String(value.parameter ?? value.expression ?? "")}`;
  }
  if (
    (kind === "variable" ||
      kind === "identifier" ||
      kind === "binding" ||
      kind === "inlineVariable") &&
    isRecord(value)
  ) {
    return String(value.name ?? "");
  }
  if (kind === "selection" || kind === "chart" || kind === "metadata" || kind === "trigger") {
    return kind;
  }
  if (kind === "target" || kind === "entityId") {
    return formatExpressionFormula(value, variable);
  }
  return formatExpressionFormula(value, variable) || emptyLabel;
}

function SelectableExpression({
  path,
  selectedPath,
  label,
  children,
  onSelect,
  onMove,
  className = "",
  interactive = true,
  showSelected = true,
  allowDrag = true,
}: {
  path: ExpressionPath;
  selectedPath: ExpressionPath;
  label: string;
  children: ReactNode;
  onSelect(path: ExpressionPath): void;
  onMove?: (from: ExpressionPath, to: ExpressionPath) => void;
  className?: string;
  interactive?: boolean;
  showSelected?: boolean;
  allowDrag?: boolean;
}) {
  const selected =
    path.length === selectedPath.length &&
    path.every((part, index) => selectedPath[index] === part);
  const select = () => {
    publishFlowInteraction({
      kind: "select",
      surface: "expression",
      source: expressionPathKey(path),
    });
    onSelect(path);
  };
  const tokenClassName =
    interactive || (selected && showSelected) ? "redux-script-expression-token" : "";
  const interactionClassName = interactive ? "is-interactive" : "is-static";
  const movablePath = allowDrag && path.length > 0 && path.at(-1) !== "memberName";
  const drag = useContext(ExpressionDragContext);
  const dragging = drag?.draggingPath !== null && drag?.draggingPath !== undefined;
  const dragOver = drag?.dragOverPath
    ? expressionPathKey(drag.dragOverPath) === expressionPathKey(path)
    : false;
  const slotClass = path.at(-1) ? `is-slot-${String(path.at(-1)).replace(":", "-")}` : "";
  const draggable = Boolean(onMove && movablePath);
  return (
    <span
      className={`${tokenClassName} ${interactionClassName} ${selected && showSelected ? "is-selected" : ""} ${draggable ? "is-draggable" : ""} ${dragging ? "is-drag-session" : ""} ${dragOver ? "is-drag-over" : ""} ${slotClass} ${className}`.trim()}
      data-expression-path={expressionPathKey(path)}
      draggable={false}
      onPointerDown={draggable && drag ? (event) => drag.begin(path, event) : undefined}
      onPointerEnter={dragging && drag && movablePath ? () => drag.over(path) : undefined}
      onPointerLeave={dragging && drag && movablePath ? () => drag.leave(path) : undefined}
      {...(interactive
        ? {
            role: "button",
            tabIndex: 0,
            "aria-label": label,
            "aria-pressed": selected && showSelected ? true : undefined,
            onClick: (event: MouseEvent<HTMLSpanElement>) => {
              event.stopPropagation();
              if (drag?.consumeSuppressedClick()) {
                event.preventDefault();
                return;
              }
              select();
            },
            onKeyDown: (event: KeyboardEvent<HTMLSpanElement>) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                select();
              } else if (event.key === "Backspace" || event.key === "Delete") {
                event.stopPropagation();
              }
            },
          }
        : {})}
    >
      {children}
    </span>
  );
}

function ExpressionTreeNode({
  value,
  path,
  selectedPath,
  variable,
  onSelect,
  onMove,
  emptyLabel,
  itemLabel,
  unaryLabel,
  binaryLabel,
  conditionalLabel,
  methodLabel,
  beatOffsetLabel,
  memberJoinLabel,
  propertySuffixLabel,
}: {
  value: ExpressionDraftValue;
  path: ExpressionPath;
  selectedPath: ExpressionPath;
  variable: Variable;
  onSelect(path: ExpressionPath): void;
  onMove?(from: ExpressionPath, to: ExpressionPath): void;
  emptyLabel: string;
  itemLabel: string;
  unaryLabel: string;
  binaryLabel: string;
  conditionalLabel: string;
  methodLabel: string;
  beatOffsetLabel: string;
  memberJoinLabel: string;
  propertySuffixLabel: string;
}) {
  const kind = expressionValueKind(value);
  const child = (next: ExpressionDraftValue, part: ExpressionPath[number]) => (
    <ExpressionTreeNode
      value={next}
      path={[...path, part]}
      selectedPath={selectedPath}
      variable={variable}
      onMove={onMove}
      onSelect={onSelect}
      emptyLabel={emptyLabel}
      itemLabel={itemLabel}
      unaryLabel={unaryLabel}
      binaryLabel={binaryLabel}
      conditionalLabel={conditionalLabel}
      methodLabel={methodLabel}
      beatOffsetLabel={beatOffsetLabel}
      memberJoinLabel={memberJoinLabel}
      propertySuffixLabel={propertySuffixLabel}
    />
  );

  if (kind === "unary" && isRecord(value)) {
    const expression = value as Record<string, unknown>;
    return (
      <span className="redux-script-expression-composite">
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={unaryLabel}
          className="is-operator"
          interactive
          allowDrag={false}
          onMove={onMove}
          onSelect={onSelect}
        >
          {String(expression.operator) === "not" ? "!" : "−"}
        </SelectableExpression>
        <span className="redux-script-expression-punctuation">(</span>
        {child((expression.value ?? { kind: "empty" }) as ExpressionDraftValue, "operand")}
        <span className="redux-script-expression-punctuation">)</span>
      </span>
    );
  }

  if (kind === "member" && isRecord(value)) {
    const expression = value as Record<string, unknown>;
    return (
      <span className="redux-script-expression-composite">
        {child((expression.receiver ?? { kind: "empty" }) as ExpressionDraftValue, "receiver")}
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={itemLabel}
          className="is-operator"
          interactive
          allowDrag={false}
          showSelected={false}
          onMove={onMove}
          onSelect={onSelect}
        >
          {memberJoinLabel}
        </SelectableExpression>
        <SelectableExpression
          path={[...path, "memberName"]}
          selectedPath={selectedPath}
          label={itemLabel}
          className="is-member"
          interactive
          allowDrag={false}
          onMove={onMove}
          onSelect={onSelect}
        >
          {String(expression.name ?? "")}
        </SelectableExpression>
        {propertySuffixLabel ? (
          <span className="redux-script-expression-punctuation">{propertySuffixLabel}</span>
        ) : null}
      </span>
    );
  }

  if (kind === "index" && isRecord(value)) {
    const expression = value as Record<string, unknown>;
    return (
      <span className="redux-script-expression-composite">
        {child((expression.receiver ?? { kind: "empty" }) as ExpressionDraftValue, "receiver")}
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={itemLabel}
          className="is-operator"
          interactive
          allowDrag={false}
          onMove={onMove}
          onSelect={onSelect}
        >
          [
        </SelectableExpression>
        {child((expression.index ?? { kind: "empty" }) as ExpressionDraftValue, "index")}
        <span className="redux-script-expression-punctuation">]</span>
      </span>
    );
  }

  if (kind === "binary" && isRecord(value)) {
    const expression = value as Record<string, unknown>;
    return (
      <span className="redux-script-expression-composite">
        <span className="redux-script-expression-punctuation">(</span>
        {child((expression.left ?? { kind: "empty" }) as ExpressionDraftValue, "left")}
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={binaryLabel}
          className="is-operator"
          interactive
          allowDrag={false}
          onMove={onMove}
          onSelect={onSelect}
        >
          {` ${binarySymbols[String(expression.operator)] ?? "?"} `}
        </SelectableExpression>
        {child((expression.right ?? { kind: "empty" }) as ExpressionDraftValue, "right")}
        <span className="redux-script-expression-punctuation">)</span>
      </span>
    );
  }

  if (kind === "conditional" && isRecord(value)) {
    const expression = value as Record<string, unknown>;
    return (
      <span className="redux-script-expression-composite">
        <span className="redux-script-expression-punctuation">(</span>
        {child((expression.condition ?? { kind: "empty" }) as ExpressionDraftValue, "condition")}
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={conditionalLabel}
          className="is-operator"
          interactive
          allowDrag={false}
          onMove={onMove}
          onSelect={onSelect}
        >
          {" ? "}
        </SelectableExpression>
        {child((expression.whenTrue ?? { kind: "empty" }) as ExpressionDraftValue, "whenTrue")}
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={conditionalLabel}
          className="is-operator is-colon"
          interactive
          allowDrag={false}
          showSelected={false}
          onMove={onMove}
          onSelect={onSelect}
        >
          {" : "}
        </SelectableExpression>
        {child((expression.whenFalse ?? { kind: "empty" }) as ExpressionDraftValue, "whenFalse")}
        <span className="redux-script-expression-punctuation">)</span>
      </span>
    );
  }

  if (kind === "method" && isRecord(value)) {
    const expression = value as Record<string, unknown>;
    const receiver = (expression.receiver ?? { kind: "empty" }) as ExpressionDraftValue;
    const args = effectiveMethodArgs(expression);
    return (
      <span className="redux-script-expression-composite">
        {child(receiver, "receiver")}
        <span className="redux-script-expression-punctuation">.</span>
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={methodLabel}
          className="is-operator is-member"
          interactive
          allowDrag={false}
          onMove={onMove}
          onSelect={onSelect}
        >
          {String(expression.method ?? "")}
        </SelectableExpression>
        <span className="redux-script-expression-punctuation">(</span>
        {args.map((arg, index) => (
          <Fragment key={argumentPathPart(index)}>
            {index > 0 && <span className="redux-script-expression-punctuation">, </span>}
            {child(arg, argumentPathPart(index))}
          </Fragment>
        ))}
        <span className="redux-script-expression-punctuation">)</span>
      </span>
    );
  }

  if (kind === "beatOffset" && isRecord(value)) {
    const expression = value as Record<string, unknown>;
    const base = (expression.value ?? { kind: "empty" }) as ExpressionDraftValue;
    const numerator = (expression.numerator ?? 0) as ExpressionDraftValue;
    const denominator = (expression.denominator ?? 1) as ExpressionDraftValue;
    return (
      <span className="redux-script-expression-composite">
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={beatOffsetLabel}
          className="is-operator is-member"
          interactive
          allowDrag={false}
          onMove={onMove}
          onSelect={onSelect}
        >
          addBeat
        </SelectableExpression>
        <span className="redux-script-expression-punctuation">(</span>
        {child(base, "beatValue")}
        <span className="redux-script-expression-punctuation">, </span>
        {child(numerator, "numerator")}
        <span className="redux-script-expression-punctuation">/</span>
        {child(denominator, "denominator")}
        <span className="redux-script-expression-punctuation">)</span>
      </span>
    );
  }

  if (kind === "array" && Array.isArray(value)) {
    return (
      <span className="redux-script-expression-composite">
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={itemLabel}
          className="is-operator"
          interactive
          allowDrag={false}
          onMove={onMove}
          onSelect={onSelect}
        >
          [
        </SelectableExpression>
        {value.map((entry, index) => (
          <Fragment key={itemPathPart(index)}>
            {index > 0 && <span className="redux-script-expression-punctuation">, </span>}
            {child((entry ?? { kind: "empty" }) as ExpressionDraftValue, itemPathPart(index))}
          </Fragment>
        ))}
        <span className="redux-script-expression-punctuation">]</span>
      </span>
    );
  }

  return (
    <SelectableExpression
      path={path}
      selectedPath={selectedPath}
      label={itemLabel}
      interactive
      onMove={onMove}
      onSelect={onSelect}
    >
      {expressionLeafText(value, variable, emptyLabel)}
    </SelectableExpression>
  );
}

/** Render one expression as a selectable compact tree with safe swap drag-and-drop. */
export function ExpressionTree({
  value,
  selectedPath,
  variable,
  onSelect,
  onMove,
}: {
  value: ExpressionDraftValue;
  selectedPath: ExpressionPath;
  variable: Variable;
  onSelect(path: ExpressionPath): void;
  onMove?(from: ExpressionPath, to: ExpressionPath): void;
}) {
  const { t } = useTranslation();
  const [draggingPath, setDraggingPath] = useState<ExpressionPath | null>(null);
  const [dragOverPath, setDragOverPath] = useState<ExpressionPath | null>(null);

  const draggingPathRef = useRef<ExpressionPath | null>(null);
  const dragOverPathRef = useRef<ExpressionPath | null>(null);
  const valueRef = useRef<ExpressionDraftValue>(value);
  const onMoveRef = useRef(onMove);
  useEffect(() => {
    valueRef.current = value;
    onMoveRef.current = onMove;
  }, [onMove, value]);

  const pendingPointer = useRef<{
    path: ExpressionPath;
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const suppressClick = useRef(false);
  const suppressResetTimer = useRef<number | null>(null);

  const scheduleSuppressReset = useCallback(() => {
    if (suppressResetTimer.current !== null) {
      window.clearTimeout(suppressResetTimer.current);
    }
    suppressResetTimer.current = window.setTimeout(() => {
      suppressClick.current = false;
      suppressResetTimer.current = null;
    }, 0);
  }, []);

  const cancel = useCallback(() => {
    pendingPointer.current = null;
    draggingPathRef.current = null;
    dragOverPathRef.current = null;
    setDraggingPath(null);
    setDragOverPath(null);
    if (suppressClick.current) {
      scheduleSuppressReset();
    }
  }, [scheduleSuppressReset]);

  const begin = useCallback((path: ExpressionPath, event: PointerEvent<HTMLSpanElement>) => {
    if (
      event.button !== 0 ||
      !onMoveRef.current ||
      path.length === 0 ||
      path.at(-1) === "memberName"
    ) {
      return;
    }
    event.stopPropagation();
    pendingPointer.current = {
      path,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
  }, []);

  const over = useCallback((path: ExpressionPath) => {
    const source = draggingPathRef.current;
    if (!source) {
      return;
    }
    const validation = recomposeExpression(valueRef.current, source, path, "swap");
    if (!validation.ok) {
      dragOverPathRef.current = null;
      setDragOverPath(null);
      return;
    }
    dragOverPathRef.current = path;
    setDragOverPath(path);
    publishFlowInteraction({
      kind: "drag-over",
      surface: "expression",
      source: expressionPathKey(source),
      target: expressionPathKey(path),
    });
  }, []);

  const leave = useCallback((path?: ExpressionPath) => {
    if (!draggingPathRef.current) {
      return;
    }
    if (
      !path ||
      (dragOverPathRef.current &&
        expressionPathKey(dragOverPathRef.current) === expressionPathKey(path))
    ) {
      dragOverPathRef.current = null;
      setDragOverPath(null);
    }
  }, []);

  const consumeSuppressedClick = useCallback(() => {
    const wasSuppressed = suppressClick.current;
    suppressClick.current = false;
    if (suppressResetTimer.current !== null) {
      window.clearTimeout(suppressResetTimer.current);
      suppressResetTimer.current = null;
    }
    return wasSuppressed;
  }, []);

  useEffect(() => {
    const onPointerMove = (event: globalThis.PointerEvent) => {
      const pending = pendingPointer.current;
      if (!pending || pending.pointerId !== event.pointerId) {
        return;
      }
      if (
        !draggingPathRef.current &&
        Math.hypot(event.clientX - pending.x, event.clientY - pending.y) < 6
      ) {
        return;
      }
      if (!draggingPathRef.current) {
        event.preventDefault();
        suppressClick.current = true;
        draggingPathRef.current = pending.path;
        dragOverPathRef.current = null;
        setDraggingPath(pending.path);
        setDragOverPath(null);
        publishFlowInteraction({
          kind: "drag-start",
          surface: "expression",
          source: expressionPathKey(pending.path),
          pointerId: event.pointerId,
        });
      }
    };
    const onPointerUp = (event: globalThis.PointerEvent) => {
      const pending = pendingPointer.current;
      if (!pending || pending.pointerId !== event.pointerId) {
        return;
      }
      const source = draggingPathRef.current;
      const target = dragOverPathRef.current;
      if (source && target && onMoveRef.current) {
        const validation = recomposeExpression(valueRef.current, source, target, "swap");
        if (validation.ok) {
          publishFlowInteraction({
            kind: "drop",
            surface: "expression",
            source: expressionPathKey(source),
            target: expressionPathKey(target),
            pointerId: event.pointerId,
          });
          onMoveRef.current(source, target);
        }
      }
      cancel();
    };
    window.addEventListener("pointermove", onPointerMove, { capture: true, passive: false });
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", cancel, true);
    return () => {
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", cancel, true);
      if (suppressResetTimer.current !== null) {
        window.clearTimeout(suppressResetTimer.current);
        suppressResetTimer.current = null;
      }
    };
  }, [cancel]);

  const dragContext: DragContextValue = {
    draggingPath,
    dragOverPath,
    begin,
    over,
    leave,
    cancel,
    consumeSuppressedClick,
  };

  return (
    <ExpressionDragContext.Provider value={dragContext}>
      <div
        className="redux-script-expression-tree redux-script-expression-preview"
        aria-label={t("workspace.scripts.studio.expression.preview" as never)}
        onPointerLeave={() => leave()}
      >
        <SelectableExpression
          path={[]}
          selectedPath={selectedPath}
          label={t("workspace.scripts.studio.expression.item" as never)}
          onMove={onMove}
          onSelect={onSelect}
          className="is-expression-root"
          interactive={false}
          allowDrag={false}
          showSelected={!isDirectlySelectableExpression(value)}
        >
          <ExpressionTreeNode
            value={value}
            path={[]}
            selectedPath={selectedPath}
            variable={variable}
            onMove={onMove}
            onSelect={onSelect}
            emptyLabel={t("workspace.scripts.studio.expression.emptySlot" as never)}
            itemLabel={t("workspace.scripts.studio.expression.item" as never)}
            unaryLabel={t("workspace.scripts.studio.expression.unary" as never)}
            binaryLabel={t("workspace.scripts.studio.expression.binary" as never)}
            conditionalLabel={t("workspace.scripts.studio.expression.conditional" as never)}
            methodLabel={t("workspace.scripts.studio.expression.method" as never)}
            beatOffsetLabel={t("workspace.scripts.studio.expression.beatOffset" as never)}
            memberJoinLabel={t("workspace.scripts.studio.expression.memberJoin" as never)}
            propertySuffixLabel={t("workspace.scripts.studio.expression.propertySuffix" as never)}
          />
        </SelectableExpression>
      </div>
    </ExpressionDragContext.Provider>
  );
}
