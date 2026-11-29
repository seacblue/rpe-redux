/** Presents the flat, grouped expression operation menu used by the single editor action. */

import { useSyncExternalStore } from "react";
import { expressionRegistry } from "../../../../../core/extensions/expressionRegistry.ts";
import { type StepScopeBinding } from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { type ExpressionOperation } from "./scriptExpressionEditorModel.ts";

const unaryOperations = [
  "unary:negate",
  "unary:not",
] as const satisfies readonly ExpressionOperation[];
const binaryOperations = [
  "binary:add",
  "binary:subtract",
  "binary:multiply",
  "binary:divide",
  "binary:modulo",
  "binary:equal",
  "binary:notEqual",
  "binary:less",
  "binary:lessOrEqual",
  "binary:greater",
  "binary:greaterOrEqual",
  "binary:and",
  "binary:or",
] as const satisfies readonly ExpressionOperation[];
const propertyOperation = "property" as const satisfies ExpressionOperation;
const methodOperation = "method" as const satisfies ExpressionOperation;

/** Render the upward-opening expression operation menu. */
export function ExpressionInsertMenu({
  onChoose,
  mode = "value",
  bindings = [],
  variables = [],
}: {
  onChoose(operation: ExpressionOperation): void;
  mode?: "value" | "target";
  bindings?: readonly StepScopeBinding[];
  variables?: readonly string[];
}) {
  const { t } = useTranslation();
  const registered = useSyncExternalStore(
    expressionRegistry.subscribe,
    expressionRegistry.snapshot,
    expressionRegistry.snapshot,
  );
  // An expectation validates the final expression result. It must not remove
  // the operations needed to construct that result, such as variable -> property.
  const valueOperations = (
    mode === "target"
      ? []
      : [
          ["literal-number", t("workspace.scripts.studio.expression.number" as never)],
          ["literal-beat", t("workspace.scripts.studio.expression.beat" as never)],
          ["literal-boolean", t("workspace.scripts.studio.expression.boolean" as never)],
          ["literal-string", t("workspace.scripts.studio.expression.string" as never)],
          ["variable", t("workspace.scripts.studio.expression.variable" as never)],
          ["parameter", t("workspace.scripts.studio.expression.parameter" as never)],
        ]
  ) as readonly [ExpressionOperation, string][];
  const visibleFields = registered.fields;
  const visibleMethods = registered.methods;
  const visibleInlineVariables = registered.inlineVariables;
  const visibleVariables = variables;
  const constantOperations = [
    ["constant:selection", t("workspace.scripts.studio.expression.selectionConstant" as never)],
    ["constant:chart", t("workspace.scripts.studio.expression.chartConstant" as never)],
  ] as const satisfies readonly [ExpressionOperation, string][];
  const extensionLabel = (label: string | { key: string } | undefined, fallback: string): string =>
    typeof label === "string" ? label : (label?.key ?? fallback);
  const operatorLabel = (operation: ExpressionOperation) => {
    if (operation === "unary:negate") {
      return "−";
    }
    if (operation === "unary:not") {
      return "!";
    }
    return operation
      .slice("binary:".length)
      .replace("lessOrEqual", "≤")
      .replace("greaterOrEqual", "≥")
      .replace("notEqual", "!==")
      .replace("equal", "===")
      .replace("subtract", "−")
      .replace("multiply", "×")
      .replace("divide", "÷")
      .replace("modulo", "%")
      .replace("greater", ">")
      .replace("less", "<")
      .replace("add", "+")
      .replace("and", "&&")
      .replace("or", "||");
  };
  return (
    <div
      className="redux-script-expression-operation-palette redux-script-node-palette"
      role="menu"
      aria-label={t("workspace.scripts.studio.expression.addOrReplace" as never)}
    >
      {valueOperations.length > 0 && (
        <section className="redux-script-node-palette-group">
          <h3>{t("workspace.scripts.studio.expression.valueTypes" as never)}</h3>
          {valueOperations.map(([operation, label]) => (
            <Button
              key={operation}
              variant="plain"
              block
              className="redux-script-node-palette-item"
              role="menuitem"
              onClick={() => onChoose(operation)}
            >
              {label}
            </Button>
          ))}
        </section>
      )}
      {bindings.length > 0 && mode !== "target" && (
        <section className="redux-script-node-palette-group">
          <h3>{t("workspace.scripts.studio.expression.binding" as never)}</h3>
          {bindings.map((binding) => (
            <Button
              key={`binding:${binding.name}:${binding.object}`}
              variant="plain"
              block
              className="redux-script-node-palette-item"
              role="menuitem"
              onClick={() => onChoose(`binding:${binding.name}:${binding.object}`)}
            >
              {binding.name}
            </Button>
          ))}
        </section>
      )}
      {visibleVariables.length > 0 && mode !== "target" && (
        <section className="redux-script-node-palette-group">
          <h3>{t("workspace.scripts.studio.expression.variable" as never)}</h3>
          {visibleVariables.map((name) => (
            <Button
              key={`variable:${name}`}
              variant="plain"
              block
              className="redux-script-node-palette-item"
              role="menuitem"
              onClick={() => onChoose(`variable:${name}`)}
            >
              {name}
            </Button>
          ))}
        </section>
      )}
      {visibleInlineVariables.length > 0 && mode !== "target" && (
        <section className="redux-script-node-palette-group">
          <h3>{t("workspace.scripts.studio.expression.inlineVariables" as never)}</h3>
          {visibleInlineVariables.map((item) => (
            <Button
              key={`inline:${item.ref.owner}:${item.ref.id}`}
              variant="plain"
              block
              className="redux-script-node-palette-item"
              role="menuitem"
              onClick={() => onChoose(`inline:${item.ref.owner}:${item.ref.id}`)}
            >
              {extensionLabel(item.label, item.name)} <small>{item.source}</small>
            </Button>
          ))}
        </section>
      )}
      {mode !== "target" && (
        <section className="redux-script-node-palette-group">
          <h3>{t("workspace.scripts.studio.expression.constants" as never)}</h3>
          {constantOperations.map(([operation, label]) => (
            <Button
              key={operation}
              variant="plain"
              block
              className="redux-script-node-palette-item"
              role="menuitem"
              onClick={() => onChoose(operation)}
            >
              {label}
            </Button>
          ))}
        </section>
      )}
      <section className="redux-script-node-palette-group">
        <h3>{t("workspace.scripts.studio.expression.class" as never)}</h3>
        <Button
          variant="plain"
          block
          className="redux-script-node-palette-item"
          role="menuitem"
          onClick={() => onChoose(propertyOperation)}
        >
          {t("workspace.scripts.studio.expression.property" as never)}
        </Button>
        {mode === "target" && (
          <Button
            variant="plain"
            block
            className="redux-script-node-palette-item"
            role="menuitem"
            onClick={() => onChoose("index")}
          >
            {t("workspace.scripts.studio.expression.index" as never)}
          </Button>
        )}
        {visibleFields
          .filter((item) => mode !== "target" || item.writable !== false || item.write)
          .map((item) => (
            <Button
              key={`property:${item.ref.owner}:${item.ref.id}`}
              variant="plain"
              block
              className="redux-script-node-palette-item"
              role="menuitem"
              onClick={() => onChoose(`extension-property:${item.ref.owner}:${item.ref.id}`)}
            >
              {extensionLabel(item.label, item.name)} <small>{item.source}</small>
            </Button>
          ))}
        {mode !== "target" && (
          <>
            <Button
              variant="plain"
              block
              className="redux-script-node-palette-item"
              role="menuitem"
              onClick={() => onChoose(methodOperation)}
            >
              {t("workspace.scripts.studio.expression.method" as never)}
            </Button>
            {visibleMethods.map((item) => (
              <Button
                key={`method:${item.ref.owner}:${item.ref.id}`}
                variant="plain"
                block
                className="redux-script-node-palette-item"
                role="menuitem"
                onClick={() => onChoose(`extension-method:${item.ref.owner}:${item.ref.id}`)}
              >
                {extensionLabel(item.label, item.name)} <small>{item.source}</small>
              </Button>
            ))}
          </>
        )}
      </section>
      {mode !== "target" && (
        <>
          <section className="redux-script-node-palette-group">
            <h3>{t("workspace.scripts.studio.expression.unary" as never)}</h3>
            {unaryOperations.map((operation) => (
              <Button
                key={operation}
                variant="plain"
                block
                className="redux-script-node-palette-item"
                role="menuitem"
                onClick={() => onChoose(operation)}
              >
                {operatorLabel(operation)}
              </Button>
            ))}
          </section>
          <section className="redux-script-node-palette-group">
            <h3>{t("workspace.scripts.studio.expression.binary" as never)}</h3>
            {binaryOperations.map((operation) => (
              <Button
                key={operation}
                variant="plain"
                block
                className="redux-script-node-palette-item"
                role="menuitem"
                onClick={() => onChoose(operation)}
              >
                {operatorLabel(operation)}
              </Button>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
