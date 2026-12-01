/** Composes the selectable expression preview and one focused inspector for a draft value. */

import { useState } from "react";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import type { StepScopeBinding, StepValueType } from "../../../../../core/extensions/steps.ts";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { ExpressionInsertMenu } from "./ExpressionInsertMenu.tsx";
import { ScriptFormulaEditor } from "./ScriptFormulaEditor.tsx";
import { applyExpressionOperation } from "./scriptEditorOperations.tsx";
import type { StepAssignmentValue } from "../../../../../core/extensions/steps.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { ExpressionInspector } from "./ExpressionInspector.tsx";
import { ExpressionTree } from "./ExpressionTree.tsx";
import {
  EMPTY_EXPRESSION,
  childExpressionPathAt,
  expressionValueAtPath,
  firstSelectableExpressionPath,
  hasParentExpression,
  moveExpressionValue,
  parentExpressionPath,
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
  showPalette = false,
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
  showPalette?: boolean;
}) {
  const { t } = useTranslation();
  const [selectedPath, setSelectedPath] = useState<ExpressionPath>(() =>
    firstSelectableExpressionPath(value),
  );
  const [palette, setPalette] = useState(false);
  const [textMode, setTextMode] = useState(false);
  const selectedValue = expressionValueAtPath(value, selectedPath) ?? value;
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
  if (textMode) {
    return (
      <ScriptFormulaEditor
        value={value as StepAssignmentValue}
        symbols={[...variables, ...bindings.map((binding) => binding.name)]}
        onCancel={() => setTextMode(false)}
        onApply={(next) => {
          onChange(next);
          setSelectedPath([]);
          setTextMode(false);
        }}
      />
    );
  }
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
          onMove={moveSelected}
        />
      </div>
      {!readOnly && allowRemove && (
        <div className="redux-script-expression-actions" role="group">
          <IconButton
            icon="chevronUp"
            size="small"
            variant="plain"
            disabled={!hasParentExpression(selectedValue, selectedPath)}
            label={t("workspace.scripts.studio.editor.parentExpression" as never)}
            onClick={() => {
              const parent = parentExpressionPath(selectedValue, selectedPath);
              if (parent) {
                selectPath(parent);
              }
            }}
          />
          <IconButton
            icon="chevronDown"
            size="small"
            variant="plain"
            disabled={childExpressionPathAt(value, selectedPath).length === 0}
            label={t("workspace.scripts.studio.editor.childExpression" as never)}
            onClick={() => {
              const child = childExpressionPathAt(value, selectedPath);
              if (child.length > 0) {
                selectPath(child);
              }
            }}
          />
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
      {showPalette && !readOnly && (
        <>
          {mode === "value" && (
            <Button
              variant="plain"
              size="sm"
              data-script-formula="true"
              onClick={() => setTextMode(true)}
            >
              {t("workspace.scripts.studio.expression.formula")}
            </Button>
          )}
          <Button
            variant="outlined"
            size="sm"
            aria-expanded={palette}
            onClick={() => setPalette(!palette)}
          >
            {t("workspace.scripts.studio.expression.addOrReplace")}
          </Button>
          {palette && (
            <div className="redux-script-field-expression-palette">
              <ExpressionInsertMenu
                mode={mode}
                bindings={bindings}
                variables={variables}
                onChoose={(operation) => {
                  const next = applyExpressionOperation(
                    selectedValue as StepAssignmentValue,
                    operation,
                    variable,
                    variables,
                    bindings,
                    mode,
                  );
                  updateSelected(next);
                  setPalette(false);
                }}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
