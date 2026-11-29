/** Renders a compact, selectable expression preview without embedding editing controls in every slot. */

import type { ReactNode } from "react";
import { expressionToSource } from "../../../../../core/extensions/scriptBlocks.ts";
import type { StepAssignmentValue } from "../../../../../core/extensions/steps.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import {
  expressionValueKind,
  isEmptyExpression,
  type ExpressionDraftValue,
  type ExpressionPath,
} from "./scriptExpressionEditorModel.ts";

type Variable = "note" | "event";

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

function fieldTarget(value: Record<string, unknown>, variable: Variable): string {
  const reference = isRecord(value.reference) ? value.reference : undefined;
  if (reference?.kind === "binding") {
    return String(reference.name ?? variable);
  }
  if (reference?.kind === "metadata") {
    return "metadata";
  }
  if (reference?.kind === "object") {
    const object =
      reference.object === "events" ? "event" : reference.object === "lines" ? "line" : "note";
    return `${object}[${String(reference.id ?? "")}]`;
  }
  return variable;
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
  if (kind === "literal-beat" && Array.isArray(value)) {
    return `[${value.join(", ")}]`;
  }
  if (kind === "parameter" && isRecord(value)) {
    return `params.${String(value.parameter ?? value.expression ?? "")}`;
  }
  if (kind === "variable" && isRecord(value)) {
    return String(value.name ?? "");
  }
  if (kind === "binding" && isRecord(value)) {
    return String(value.name ?? "");
  }
  if (kind === "inlineVariable" && isRecord(value)) {
    return String(value.name ?? "");
  }
  if (kind === "field" && isRecord(value)) {
    return (
      <>
        <span className="redux-script-expression-token-object">{fieldTarget(value, variable)}</span>
        <span className="redux-script-expression-token-punctuation">{memberJoinLabel}</span>
        <span className="redux-script-expression-token-field">{String(value.field ?? "")}</span>
        <span className="redux-script-expression-token-punctuation">{propertySuffixLabel}</span>
      </>
    );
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

function SelectableExpression({
  path,
  selectedPath,
  label,
  children,
  onSelect,
  className = "",
}: {
  path: ExpressionPath;
  selectedPath: ExpressionPath;
  label: string;
  children: ReactNode;
  onSelect(path: ExpressionPath): void;
  className?: string;
}) {
  const selected =
    path.length === selectedPath.length &&
    path.every((part, index) => selectedPath[index] === part);
  const select = () => onSelect(path);
  return (
    <span
      className={`redux-script-expression-token ${selected ? "is-selected" : ""} ${className}`.trim()}
      role="button"
      tabIndex={0}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        select();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          select();
        }
      }}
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
  const child = (next: ExpressionDraftValue, part: ExpressionPath[number]) => (
    <ExpressionTreeNode
      value={next}
      path={[...path, part]}
      selectedPath={selectedPath}
      variable={variable}
      onSelect={onSelect}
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
        <span className="redux-script-expression-punctuation">{memberJoinLabel}</span>
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={itemLabel}
          className="is-member"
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
        {child((expression.receiver ?? { kind: "empty" }) as ExpressionDraftValue, "receiver")}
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
        {child((receiver ?? { kind: "empty" }) as ExpressionDraftValue, "receiver")}
        <span className="redux-script-expression-punctuation">.</span>
        <SelectableExpression
          path={path}
          selectedPath={selectedPath}
          label={binaryLabel}
          className="is-operator"
          onSelect={onSelect}
        >
          {expression.method === "count" ? methodSizeLabel : methodAggregateLabel}
        </SelectableExpression>
        <span className="redux-script-expression-punctuation">(</span>
        {args.length > 0 && (
          <>
            <span className="redux-script-expression-punctuation">, </span>
            {child((args[0] ?? { kind: "empty" }) as ExpressionDraftValue, "argument0")}
          </>
        )}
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
}: {
  value: ExpressionDraftValue;
  selectedPath: ExpressionPath;
  variable: Variable;
  onSelect(path: ExpressionPath): void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="redux-script-expression-tree redux-script-expression-preview"
      aria-label={t("workspace.scripts.studio.expression.preview" as never)}
    >
      <ExpressionTreeNode
        value={value}
        path={[]}
        selectedPath={selectedPath}
        variable={variable}
        onSelect={onSelect}
        emptyLabel={t("workspace.scripts.studio.expression.emptySlot" as never)}
        itemLabel={t("workspace.scripts.studio.expression.item" as never)}
        unaryLabel={t("workspace.scripts.studio.expression.unary" as never)}
        binaryLabel={t("workspace.scripts.studio.expression.binary" as never)}
        conditionalLabel={t("workspace.scripts.studio.expression.conditional" as never)}
        memberJoinLabel={t("workspace.scripts.studio.expression.memberJoin" as never)}
        propertySuffixLabel={t("workspace.scripts.studio.expression.propertySuffix" as never)}
        methodSizeLabel={t("workspace.scripts.studio.expression.method.count" as never)}
        methodAggregateLabel={t("workspace.scripts.studio.expression.method.aggregate" as never)}
      />
    </div>
  );
}
