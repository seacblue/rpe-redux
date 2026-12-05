/** Renders a compact, selectable expression preview without embedding editing controls in every slot. */

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { expressionToSource } from "../../../../../core/extensions/scriptBlocks.ts";
import type { StepAssignmentValue } from "../../../../../core/extensions/steps.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { publishFlowInteraction } from "./flowInteractionEvents.ts";
import {
  expressionPathKey,
  expressionValueKind,
  isDirectlySelectableExpression,
  isEmptyExpression,
  type ExpressionDraftValue,
  type ExpressionPath,
} from "./scriptExpressionEditorModel.ts";

type Variable = "line" | "note" | "event";

type DragContextValue = {
  draggingPath: ExpressionPath | null;
  dragOverPath: ExpressionPath | null;
  begin(path: ExpressionPath, event: PointerEvent<HTMLSpanElement>): void;
  over(path: ExpressionPath): void;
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

function expressionText(
  value: ExpressionDraftValue,
  variable: Variable,
  emptyLabel: string,
  memberJoinLabel: string,
  propertySuffixLabel: string,
  methodSizeLabel: string,
  methodAggregateLabel: string,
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
  if (kind === "variable" && isRecord(value)) {
    return String(value.name ?? "");
  }
  if (kind === "inlineVariable" && isRecord(value)) {
    return String(value.name ?? "");
  }
  if (kind === "method" && isRecord(value)) {
    const methodLabel = value.method === "count" ? methodSizeLabel : methodAggregateLabel;
    return `${methodLabel}(${expressionToSource(value.receiver as StepAssignmentValue, variable)})`;
  }
  if (kind === "array" && Array.isArray(value)) {
    return `[${value.map((entry) =>
      expressionText(
        entry as ExpressionDraftValue,
        variable,
        emptyLabel,
        memberJoinLabel,
        propertySuffixLabel,
        methodSizeLabel,
        methodAggregateLabel,
      ),
    )}]`;
  }
  return expressionToSource(value as StepAssignmentValue, variable);
}

function isDescendantPath(path: ExpressionPath, ancestorPath: ExpressionPath): boolean {
  return (
    path.length > ancestorPath.length && ancestorPath.every((part, index) => path[index] === part)
  );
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
  const movablePath = path.length > 0 && path.at(-1) !== "memberName";
  const drag = useContext(ExpressionDragContext);
  const dragging = drag?.draggingPath !== null && drag?.draggingPath !== undefined;
  const dragOver = drag?.dragOverPath
    ? expressionPathKey(drag.dragOverPath) === expressionPathKey(path)
    : false;
  const slotClass = path.at(-1) ? `is-slot-${path.at(-1)}` : "";
  const draggable = Boolean(onMove && movablePath);
  return (
    <span
      className={`${tokenClassName} ${interactionClassName} ${selected && showSelected ? "is-selected" : ""} ${draggable ? "is-draggable" : ""} ${dragging ? "is-drag-session" : ""} ${dragOver ? "is-drag-over" : ""} ${slotClass} ${className}`.trim()}
      draggable={false}
      onPointerDown={draggable && drag ? (event) => drag.begin(path, event) : undefined}
      onPointerEnter={dragging && drag ? () => drag.over(path) : undefined}
      {...(interactive
        ? {
            role: "button",
            tabIndex: 0,
            "aria-label": label,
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
  interactive = true,
  emptyLabel,
  itemLabel,
  unaryLabel,
  binaryLabel,
  conditionalLabel,
  memberJoinLabel,
  propertySuffixLabel,
  methodSizeLabel,
  methodAggregateLabel,
}: {
  value: ExpressionDraftValue;
  path: ExpressionPath;
  selectedPath: ExpressionPath;
  variable: Variable;
  onSelect(path: ExpressionPath): void;
  onMove?(from: ExpressionPath, to: ExpressionPath): void;
  interactive?: boolean;
  emptyLabel: string;
  itemLabel: string;
  unaryLabel: string;
  binaryLabel: string;
  conditionalLabel: string;
  memberJoinLabel: string;
  propertySuffixLabel: string;
  methodSizeLabel: string;
  methodAggregateLabel: string;
}) {
  const kind = expressionValueKind(value);
  const child = (
    next: ExpressionDraftValue,
    part: ExpressionPath[number],
    childInteractive = true,
  ) => (
    <ExpressionTreeNode
      value={next}
      path={[...path, part]}
      selectedPath={selectedPath}
      variable={variable}
      onMove={onMove}
      onSelect={onSelect}
      interactive={childInteractive && !isDescendantPath([...path, part], selectedPath)}
      emptyLabel={emptyLabel}
      itemLabel={itemLabel}
      unaryLabel={unaryLabel}
      binaryLabel={binaryLabel}
      conditionalLabel={conditionalLabel}
      memberJoinLabel={memberJoinLabel}
      propertySuffixLabel={propertySuffixLabel}
      methodSizeLabel={methodSizeLabel}
      methodAggregateLabel={methodAggregateLabel}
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
          interactive={false}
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
        {child(
          (expression.receiver ?? { kind: "empty" }) as ExpressionDraftValue,
          "receiver",
          isDirectlySelectableExpression(
            (expression.receiver ?? { kind: "empty" }) as ExpressionDraftValue,
          ),
        )}
        <span className="redux-script-expression-punctuation">{memberJoinLabel}</span>
        <SelectableExpression
          path={[...path, "memberName"]}
          selectedPath={selectedPath}
          label={itemLabel}
          className="is-member"
          interactive={interactive && !isDescendantPath([...path, "memberName"], selectedPath)}
          onMove={onMove}
          onSelect={onSelect}
        >
          {String(expression.name ?? "")}
        </SelectableExpression>
        <span className="redux-script-expression-punctuation">{propertySuffixLabel}</span>
      </span>
    );
  }
  if (kind === "index" && isRecord(value)) {
    const expression = value as Record<string, unknown>;
    return (
      <span className="redux-script-expression-composite">
        {child(
          (expression.receiver ?? { kind: "empty" }) as ExpressionDraftValue,
          "receiver",
          isDirectlySelectableExpression(
            (expression.receiver ?? { kind: "empty" }) as ExpressionDraftValue,
          ),
        )}
        <span className="redux-script-expression-punctuation">[</span>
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
          interactive={false}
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
          interactive={false}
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
          interactive={false}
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
    const receiver = expression.receiver as ExpressionDraftValue;
    const args = Array.isArray(expression.args) ? expression.args : [];
    return (
      <span className="redux-script-expression-composite">
        {child((receiver ?? { kind: "empty" }) as ExpressionDraftValue, "receiver", false)}
        <span className="redux-script-expression-punctuation">.</span>
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={binaryLabel}
          className="is-operator"
          interactive={false}
          onMove={onMove}
          onSelect={onSelect}
        >
          {expression.method === "count"
            ? methodSizeLabel
            : String(expression.method ?? methodAggregateLabel)}
        </SelectableExpression>
        <span className="redux-script-expression-punctuation">(</span>
        {args.length > 0 &&
          child((args[0] ?? { kind: "empty" }) as ExpressionDraftValue, "argument0")}
        {args.length > 1 && (
          <>
            <span className="redux-script-expression-punctuation">, </span>
            {child((args[1] ?? { kind: "empty" }) as ExpressionDraftValue, "argument1")}
          </>
        )}
        <span className="redux-script-expression-punctuation">)</span>
      </span>
    );
  }
  if (kind === "beatOffset") {
    return <span className="redux-script-expression-inspector-hint">{emptyLabel}</span>;
  }
  return (
    <SelectableExpression
      path={path}
      selectedPath={selectedPath}
      label={itemLabel}
      interactive={interactive}
      onMove={onMove}
      onSelect={onSelect}
    >
      {expressionText(
        value,
        variable,
        emptyLabel,
        memberJoinLabel,
        propertySuffixLabel,
        methodSizeLabel,
        methodAggregateLabel,
      )}
    </SelectableExpression>
  );
}

/** Render one expression as a selectable compact tree. */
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
  const pendingPointer = useRef<{
    path: ExpressionPath;
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const suppressClick = useRef(false);
  const begin = (path: ExpressionPath, event: PointerEvent<HTMLSpanElement>) => {
    if (!onMove || path.length === 0 || path.at(-1) === "memberName") {
      return;
    }
    pendingPointer.current = {
      path,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
  };
  const over = (path: ExpressionPath) => {
    if (draggingPath) {
      setDragOverPath(path);
      publishFlowInteraction({
        kind: "drag-over",
        surface: "expression",
        source: expressionPathKey(draggingPath),
        target: expressionPathKey(path),
      });
    }
  };
  const cancel = () => {
    pendingPointer.current = null;
    setDraggingPath(null);
    setDragOverPath(null);
  };
  const consumeSuppressedClick = () => {
    const wasSuppressed = suppressClick.current;
    suppressClick.current = false;
    return wasSuppressed;
  };
  useEffect(() => {
    const onPointerMove = (event: globalThis.PointerEvent) => {
      const pending = pendingPointer.current;
      if (!pending || pending.pointerId !== event.pointerId) {
        return;
      }
      if (!draggingPath && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) < 6) {
        return;
      }
      if (!draggingPath) {
        event.preventDefault();
        suppressClick.current = true;
        setDraggingPath(pending.path);
        setDragOverPath(pending.path);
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
      if (draggingPath && onMove && dragOverPath) {
        publishFlowInteraction({
          kind: "drop",
          surface: "expression",
          source: expressionPathKey(draggingPath),
          target: expressionPathKey(dragOverPath),
          pointerId: event.pointerId,
        });
        onMove(draggingPath, dragOverPath);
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
    };
  }, [dragOverPath, draggingPath, onMove]);
  const dragContext: DragContextValue = {
    draggingPath,
    dragOverPath,
    begin,
    over,
    cancel,
    consumeSuppressedClick,
  };
  return (
    <ExpressionDragContext.Provider value={dragContext}>
      <div
        className="redux-script-expression-tree redux-script-expression-preview"
        aria-label={t("workspace.scripts.studio.expression.preview" as never)}
      >
        <SelectableExpression
          path={[]}
          selectedPath={selectedPath}
          label={t("workspace.scripts.studio.expression.item" as never)}
          onMove={onMove}
          onSelect={onSelect}
          className="is-expression-root"
          interactive={false}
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
            memberJoinLabel={t("workspace.scripts.studio.expression.memberJoin" as never)}
            propertySuffixLabel={t("workspace.scripts.studio.expression.propertySuffix" as never)}
            methodSizeLabel={t("workspace.scripts.studio.expression.method.count" as never)}
            methodAggregateLabel={t(
              "workspace.scripts.studio.expression.method.aggregate" as never,
            )}
          />
        </SelectableExpression>
      </div>
    </ExpressionDragContext.Provider>
  );
}
