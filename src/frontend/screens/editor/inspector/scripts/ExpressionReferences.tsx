/** Offers chart context, scoped variables, and registered references for an expression slot. */
import { useSyncExternalStore } from "react";
import { expressionRegistry } from "../../../../../core/extensions/expressionRegistry.ts";
import type { StepScopeBinding } from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { ExpressionDraftValue } from "./scriptExpressionEditorModel.ts";

/** Replace the selected expression slot with the chosen reference. */
export function ExpressionReferences({
  bindings,
  variables,
  onChoose,
}: {
  bindings: readonly StepScopeBinding[];
  variables: readonly string[];
  onChoose(value: ExpressionDraftValue): void;
}) {
  const { t } = useTranslation();
  const { inlineVariables } = useSyncExternalStore(
    expressionRegistry.subscribe,
    expressionRegistry.snapshot,
  );
  const groups: readonly {
    label: string;
    items: readonly { name: string; key?: string; value: ExpressionDraftValue }[];
  }[] = [
    {
      label: t("workspace.scripts.studio.expression.constants"),
      items: [
        { name: t("workspace.scripts.studio.expression.chartConstant"), value: { kind: "chart" } },
        {
          name: t("workspace.scripts.studio.expression.selectionConstant"),
          value: { kind: "selection" },
        },
        { name: t("workspace.scripts.studio.expression.metadata"), value: { kind: "metadata" } },
      ],
    },
    {
      label: t("workspace.scripts.studio.expression.variable"),
      items: variables.map((name) => ({ name, value: { kind: "variable", name } })),
    },
    {
      label: t("workspace.scripts.studio.expression.binding"),
      items: bindings.map(({ name, object }) => ({
        name,
        value: { kind: "binding", name, object },
      })),
    },
    {
      label: t("workspace.scripts.studio.expression.inlineVariables"),
      items: inlineVariables.map(({ name, ref }) => ({
        name,
        key: `${ref.owner}:${ref.id}`,
        value: { kind: "inlineVariable", name, extension: ref },
      })),
    },
  ];

  return (
    <div
      className="reduxScriptExpressionReferences"
      role="group"
      aria-label={t("workspace.scripts.studio.expression.references")}
    >
      {groups.map(({ label, items }) =>
        items.length === 0 ? null : (
          <div
            className="reduxScriptExpressionReferenceGroup"
            key={label}
            role="group"
            aria-label={label}
          >
            <span>{label}</span>
            {items.map(({ key, name, value }) => (
              <Button
                key={key ?? name}
                variant="outlined"
                size="sm"
                onClick={() => onChoose(value)}
              >
                {name}
              </Button>
            ))}
          </div>
        ),
      )}
    </div>
  );
}
