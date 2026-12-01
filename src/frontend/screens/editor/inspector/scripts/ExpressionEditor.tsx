/** Composes the selectable expression preview and one focused inspector for a draft value. */

import { useState } from "react";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import type { StepScopeBinding, StepValueType } from "../../../../../core/extensions/steps.ts";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { ExpressionInspector } from "./ExpressionInspector.tsx";
import { ExpressionTree } from "./ExpressionTree.tsx";
import {
  EMPTY_EXPRESSION,
  expressionValueAtPath,
  expressionValueKind,
  firstSelectableExpressionPath,
  moveExpressionValue,
  updateExpressionValueAtPath,
  type ExpressionDraftValue,
  type ExpressionPath,
} from "./scriptExpressionEditorModel.ts";

type Variable = "line" | "note" | "event";
type BindingInfo = StepScopeBinding;
export type ExpressionEditorMode = "value" | "target" | "predicate";

/** Render one expression field with a single selection model and inspector. */
export function ExpressionEditor({
  value,
  variable,
  bindings = [],
  variables = [],
  variableTypes = new Map(),
  readOnly,
  allowRemove = true,
  validObjectIds,
  expressionPath = [],
  onChange,
  onFocus,
  mode = "value",
  workspace = false,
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
  /** Keep the complete tree and inspector visible for complex predicates. */
  workspace?: boolean;
}) {
  const { t } = useTranslation();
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
  const [selectedPath, setSelectedPath] = useState<ExpressionPath>(() => {
    const rootKind = expressionValueKind(value);
    return expandableKinds.has(rootKind) ? [] : firstSelectableExpressionPath(value);
  });
  const [detailsOpen, setDetailsOpen] = useState(workspace);
  const selectedValue = expressionValueAtPath(value, selectedPath) ?? value;
  const canExpandDetails =
    expandableKinds.has(expressionValueKind(selectedValue)) || mode === "predicate";
  const selectPath = (path: ExpressionPath) => {
    setSelectedPath(path);
    onFocus?.([...expressionPath, ...path]);
  };
  const updateSelected = (next: ExpressionDraftValue) => {
    onChange(updateExpressionValueAtPath(value, selectedPath, () => next));
  };
  const moveSelected = (from: ExpressionPath, to: ExpressionPath) => {
    if (readOnly) {
      return;
    }
    const next = moveExpressionValue(value, from, to);
    if (next !== value) {
      setSelectedPath(to);
      onFocus?.([...expressionPath, ...to]);
      onChange(next);
    }
  };
  return (
    <div
      className={`redux-script-expression-composer${workspace ? " is-workspace" : ""}`}
      onKeyDown={(event) => {
        const target = event.target as HTMLElement;
        if (
          !readOnly &&
          allowRemove &&
          (event.key === "Delete" || event.key === "Backspace") &&
          !target.closest("input, select, textarea")
        ) {
          event.preventDefault();
          updateSelected({ kind: "empty" });
        }
      }}
    >
      <div className="redux-script-expression-preview-row">
        <ExpressionTree
          value={value}
          selectedPath={selectedPath}
          variable={variable}
          onSelect={selectPath}
          onMove={moveSelected}
        />
      </div>
      {!readOnly && allowRemove && (
        <div className="redux-script-expression-actions" role="group">
          {canExpandDetails && (
            <IconButton
              icon={detailsOpen ? "chevronUp" : "chevronDown"}
              size="small"
              variant="plain"
              aria-expanded={detailsOpen}
              label={t(
                (detailsOpen
                  ? "workspace.scripts.studio.editor.collapseComputedValue"
                  : "workspace.scripts.studio.editor.expandComputedValue") as never,
              )}
              onClick={() => setDetailsOpen((open) => !open)}
            />
          )}
          <IconButton
            icon="trash"
            size="small"
            variant="danger"
            label={t("workspace.scripts.studio.expression.clear" as never)}
            onClick={() => {
              setSelectedPath([]);
              onFocus?.(expressionPath);
              onChange(
                selectedPath.length === 0
                  ? EMPTY_EXPRESSION
                  : updateExpressionValueAtPath(value, selectedPath, () => EMPTY_EXPRESSION),
              );
            }}
          />
        </div>
      )}
      {detailsOpen && canExpandDetails && (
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
      )}
    </div>
  );
}
