/** Provides a text editing view for a single structured script expression. */
import { useRef, useState } from "react";
import { expressionToSource } from "../../../../../core/extensions/scriptBlocks.ts";
import { formulaMathArity } from "../../../../../core/extensions/formulaMath.ts";
import type { StepAssignmentValue } from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { EquationEditor } from "../../curveEvents/EquationEditor.tsx";
import { parseScriptFormula, tokenizeScriptFormula } from "./scriptFormula.ts";

/** Edit a formula draft and insert scope-aware snippets at the caret. */
export function ScriptFormulaEditor({
  value,
  symbols,
  onApply,
  onCancel,
}: {
  value: StepAssignmentValue;
  symbols: readonly string[];
  onApply(value: StepAssignmentValue): void;
  onCancel(): void;
}) {
  const { t } = useTranslation();
  const [source, setSource] = useState(() => expressionToSource(value));
  const input = useRef<HTMLTextAreaElement | null>(null);
  const parsed = parseScriptFormula(source);
  const insert = (text: string, caretOffset = text.length) => {
    const field = input.current;
    const start = field?.selectionStart ?? source.length;
    const end = field?.selectionEnd ?? start;
    setSource(source.slice(0, start) + text + source.slice(end));
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + caretOffset, start + caretOffset);
    });
  };
  return (
    <div className="redux-script-action-form">
      <EquationEditor
        ariaLabel={t("workspace.scripts.studio.expression.formula")}
        value={source}
        onChange={setSource}
        inputRef={(node) => {
          input.current = node;
        }}
        autoFocus
        multiline
        tokenize={tokenizeScriptFormula}
      />
      <div className="redux-script-formula-symbols">
        {["+", "-", "*", "/", ">", "<", "&&", "||"].map((operator) => (
          <Button
            key={operator}
            size="sm"
            variant="outlined"
            onClick={() => insert(` ${operator} `)}
          >
            {operator}
          </Button>
        ))}
        {["[]", ".count()", ...new Set(symbols)].map((symbol) => (
          <Button
            key={symbol}
            size="sm"
            variant="outlined"
            onClick={() => insert(symbol, symbol === "[]" ? 1 : symbol.length)}
          >
            {symbol}
          </Button>
        ))}
        {Object.keys(formulaMathArity).map((name) => (
          <Button
            key={name}
            size="sm"
            variant="outlined"
            onClick={() => insert(`${name}()`, name.length + 1)}
          >
            {name}
          </Button>
        ))}
      </div>
      {parsed === null && (
        <small role="status">{t("workspace.scripts.studio.expression.formulaInvalid")}</small>
      )}
      <div className="redux-script-library-toolbar">
        <Button size="sm" variant="plain" onClick={onCancel}>
          {t("common.action.cancel")}
        </Button>
        <Button
          size="sm"
          variant="solid"
          disabled={parsed === null}
          onClick={() => {
            if (parsed !== null) {
              onApply(parsed);
            }
          }}
        >
          {t("workspace.scripts.studio.expression.useFormula")}
        </Button>
      </div>
    </div>
  );
}
