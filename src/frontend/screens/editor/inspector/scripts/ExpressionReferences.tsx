/**
 * Offers scoped bindings, script variables, parameters, chart context constants,
 * registered extension inline variables, and common math/beat functions for insertion
 * into an expression slot or bidirectional formula bar.
 */

import { useSyncExternalStore } from "react";
import { expressionRegistry } from "../../../../../core/extensions/expressionRegistry.ts";
import { extensionCatalogKey, type ExtensionText } from "../../../../../core/extensions/i18n.ts";
import type { StepScopeBinding } from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { ExpressionDraftValue } from "./scriptExpressionEditorModel.ts";

interface ReferenceItem {
  readonly name: string;
  readonly key?: string;
  readonly value: ExpressionDraftValue;
  readonly snippet: string;
  readonly isFunction?: boolean;
}

function resolveInlineLabel(
  owner: string,
  label: ExtensionText | undefined,
  fallback: string,
  tRaw: (key: string, params?: Readonly<Record<string, string | number>>) => string,
): string {
  if (!label) {
    return fallback;
  }
  if (typeof label === "string") {
    return label;
  }
  const qualified = extensionCatalogKey(owner, label.key);
  const translated = tRaw(qualified, label.params);
  if (translated !== qualified) {
    return translated;
  }
  const direct = tRaw(label.key, label.params);
  return direct !== label.key ? direct : fallback;
}

const COMMON_MATH_REFERENCES: readonly ReferenceItem[] = [
  {
    name: "sin",
    snippet: "sin",
    isFunction: true,
    value: { kind: "method", receiver: 0, method: "sin", args: [] },
  },
  {
    name: "cos",
    snippet: "cos",
    isFunction: true,
    value: { kind: "method", receiver: 0, method: "cos", args: [] },
  },
  {
    name: "abs",
    snippet: "abs",
    isFunction: true,
    value: { kind: "method", receiver: 0, method: "abs", args: [] },
  },
  {
    name: "clamp",
    snippet: "clamp",
    isFunction: true,
    value: { kind: "method", receiver: 0, method: "clamp", args: [0, 1] },
  },
  {
    name: "lerp",
    snippet: "lerp",
    isFunction: true,
    value: { kind: "method", receiver: 0, method: "lerp", args: [1, 0.5] },
  },
  {
    name: "random",
    snippet: "random",
    isFunction: true,
    value: { kind: "method", receiver: 0, method: "random", args: [0, 1] },
  },
  {
    name: "addBeat",
    snippet: "addBeat",
    isFunction: true,
    value: { kind: "beatOffset", value: [0, 0, 1], numerator: 1, denominator: 4 },
  },
];

/** Props for the expression reference insertion drawer. */
export interface ExpressionReferencesProps {
  bindings: readonly StepScopeBinding[];
  variables: readonly string[];
  parameterNames?: readonly string[];
  readOnly?: boolean;
  onChoose(value: ExpressionDraftValue): void;
  onInsertFormula?(snippet: string, isFunction?: boolean): void;
}

/** Insert a reference or common function into the selected expression slot or formula bar. */
export function ExpressionReferences({
  bindings,
  variables,
  parameterNames = [],
  readOnly = false,
  onChoose,
  onInsertFormula,
}: ExpressionReferencesProps) {
  const { t, tRaw } = useTranslation();
  const { inlineVariables } = useSyncExternalStore(
    expressionRegistry.subscribe,
    expressionRegistry.snapshot,
    expressionRegistry.snapshot,
  );

  const groups: readonly {
    readonly label: string;
    readonly items: readonly ReferenceItem[];
  }[] = [
    {
      label: t("workspace.scripts.studio.expression.binding" as never),
      items: bindings.map(({ name, object }) => ({
        name,
        key: `binding:${name}:${object}`,
        value: { kind: "identifier", name },
        snippet: name,
      })),
    },
    {
      label: t("workspace.scripts.studio.expression.variable" as never),
      items: variables.map((name) => ({
        name,
        key: `var:${name}`,
        value: { kind: "variable", name },
        snippet: name,
      })),
    },
    {
      label: t("workspace.scripts.studio.expression.parameter" as never),
      items: parameterNames.map((name) => ({
        name: `params.${name}`,
        key: `param:${name}`,
        value: { parameter: name },
        snippet: `params.${name}`,
      })),
    },
    {
      label: t("workspace.scripts.studio.expression.constants" as never),
      items: [
        {
          name: "selection",
          key: "const:selection",
          value: { kind: "selection" },
          snippet: "selection",
        },
        {
          name: "chart",
          key: "const:chart",
          value: { kind: "chart" },
          snippet: "chart",
        },
        {
          name: "metadata",
          key: "const:metadata",
          value: { kind: "metadata" },
          snippet: "metadata",
        },
        {
          name: "trigger",
          key: "const:trigger",
          value: { kind: "trigger" },
          snippet: "trigger",
        },
        {
          name: "trigger.number",
          key: "const:trigger.number",
          value: { kind: "member", receiver: { kind: "trigger" }, name: "number" },
          snippet: "trigger.number",
        },
        {
          name: "trigger.text",
          key: "const:trigger.text",
          value: { kind: "member", receiver: { kind: "trigger" }, name: "text" },
          snippet: "trigger.text",
        },
      ],
    },
    {
      label: t("workspace.scripts.studio.expression.inlineVariables" as never),
      items: inlineVariables.map((item) => ({
        name: resolveInlineLabel(item.ref.owner, item.label, item.name, tRaw),
        key: `inline:${item.ref.owner}:${item.ref.id}`,
        value: { kind: "inlineVariable", name: item.name, extension: item.ref },
        snippet: item.name,
      })),
    },
    {
      label: t("workspace.scripts.studio.expression.methods" as never),
      items: COMMON_MATH_REFERENCES,
    },
  ];

  return (
    <div
      className="reduxScriptExpressionReferences"
      role="group"
      aria-label={t("workspace.scripts.studio.expression.references" as never)}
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
            {items.map((item) => (
              <Button
                key={item.key ?? item.name}
                variant="outlined"
                size="sm"
                density="compact"
                disabled={readOnly}
                onClick={() => {
                  if (onInsertFormula) {
                    onInsertFormula(item.snippet, item.isFunction);
                  } else {
                    onChoose(item.value);
                  }
                }}
              >
                {item.name}
              </Button>
            ))}
          </div>
        ),
      )}
    </div>
  );
}
