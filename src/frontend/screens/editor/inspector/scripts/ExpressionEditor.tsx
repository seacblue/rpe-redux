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
  firstEditableExpressionPath,
  updateExpressionValueAtPath,
  type ExpressionDraftValue,
  type ExpressionPath,
} from "./scriptExpressionEditorModel.ts";

type Variable = "note" | "event";
type BindingInfo = StepScopeBinding;
export type ExpressionEditorMode = "value" | "target";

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
}) {
  const { t } = useTranslation();
  const [selectedPath, setSelectedPath] = useState<ExpressionPath>(() =>
    firstEditableExpressionPath(value),
  );
  const selectedValue = expressionValueAtPath(value, selectedPath) ?? value;
  const selectPath = (path: ExpressionPath) => {
    setSelectedPath(path);
    onFocus?.([...expressionPath, ...path]);
  };
  const updateSelected = (next: ExpressionDraftValue) => {
    onChange(updateExpressionValueAtPath(value, selectedPath, () => next));
  };
  return (
    <div
      className="redux-script-expression-composer"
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
        />
        {!readOnly && allowRemove && (
          <IconButton
            icon="trash"
            size="small"
            variant="danger"
            label={t("workspace.scripts.studio.expression.clear" as never)}
            onClick={() => {
              setSelectedPath([]);
              onFocus?.(expressionPath);
              onChange(EMPTY_EXPRESSION);
            }}
          />
        )}
      </div>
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
    </div>
  );
}
