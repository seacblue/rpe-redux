/**
 * Offers scoped bindings, script variables, parameters, chart context constants,
 * registered extension inline variables, and common math/beat functions for insertion
 * into an expression slot or bidirectional formula bar.
 */

import { useSyncExternalStore } from "react";
import { expressionRegistry } from "../../../../../core/scripts/expressionRegistry.ts";
import { extensionCatalogKey, type ExtensionText } from "../../../../../core/scripts/i18n.ts";
import type { StepScopeBinding } from "../../../../../core/scripts/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { ExpressionDraftValue } from "./scriptExpressionEditorModel.ts";
import { EXPRESSION_METHOD_GROUPS } from "./expressionMethodCatalog.ts";

interface ReferenceItem {
  readonly name: string;
  readonly key?: string;
  readonly value: ExpressionDraftValue;
  readonly snippet: string;
  readonly isFunction?: boolean;
  readonly labelKey?: string;
  readonly helpKey?: string;
}

type ReferenceGroupTone =
  | "binding"
  | "variable"
  | "parameter"
  | "selection"
  | "chart"
  | "metadata"
  | "trigger"
  | "inline"
  | "trigonometry"
  | "rounding"
  | "numeric"
  | "random"
  | "beat";

interface ReferenceGroup {
  readonly id: string;
  readonly tone: ReferenceGroupTone;
  readonly label: string;
  readonly items: readonly ReferenceItem[];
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
    name: "min",
    snippet: "min",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.min",
    value: { kind: "method", receiver: 0, method: "min", args: [0] },
  },
  {
    name: "max",
    snippet: "max",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.max",
    value: { kind: "method", receiver: 0, method: "max", args: [0] },
  },
  {
    name: "sin",
    snippet: "sin",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.sin",
    value: { kind: "method", receiver: 0, method: "sin", args: [] },
  },
  {
    name: "cos",
    snippet: "cos",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.cos",
    value: { kind: "method", receiver: 0, method: "cos", args: [] },
  },
  {
    name: "abs",
    snippet: "abs",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.abs",
    value: { kind: "method", receiver: 0, method: "abs", args: [] },
  },
  {
    name: "tan",
    snippet: "tan",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.tan",
    value: { kind: "method", receiver: 0, method: "tan", args: [] },
  },
  {
    name: "floor",
    snippet: "floor",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.floor",
    value: { kind: "method", receiver: 0, method: "floor", args: [] },
  },
  {
    name: "ceil",
    snippet: "ceil",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.ceil",
    value: { kind: "method", receiver: 0, method: "ceil", args: [] },
  },
  {
    name: "round",
    snippet: "round",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.round",
    value: { kind: "method", receiver: 0, method: "round", args: [] },
  },
  {
    name: "sqrt",
    snippet: "sqrt",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.sqrt",
    value: { kind: "method", receiver: 0, method: "sqrt", args: [] },
  },
  {
    name: "pow",
    snippet: "pow",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.pow",
    value: { kind: "method", receiver: 0, method: "pow", args: [2] },
  },
  {
    name: "mod",
    snippet: "mod",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.mod",
    value: { kind: "method", receiver: 0, method: "mod", args: [1] },
  },
  {
    name: "clamp",
    snippet: "clamp",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.clamp",
    value: { kind: "method", receiver: 0, method: "clamp", args: [0, 1] },
  },
  {
    name: "lerp",
    snippet: "lerp",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.lerp",
    value: { kind: "method", receiver: 0, method: "lerp", args: [1, 0.5] },
  },
  {
    name: "random",
    snippet: "random",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.random",
    value: { kind: "method", receiver: 0, method: "random", args: [0, 1] },
  },
  {
    name: "addBeat",
    snippet: "addBeat",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.addBeat",
    value: { kind: "beatOffset", value: [0, 0, 1], numerator: 1, denominator: 4 },
  },
  {
    name: "beat",
    snippet: "beat",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.beat",
    value: [0, 0, 1],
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
  const variableLabel = (name: string): string =>
    t("workspace.scripts.studio.expression.referenceLabel.variable" as never, { name });
  const constantLabel = (name: string): string =>
    t("workspace.scripts.studio.expression.referenceLabel.constant" as never, { name });

  const groups: readonly ReferenceGroup[] = [
    {
      id: "bindings",
      tone: "binding",
      label: variableLabel(t("workspace.scripts.studio.expression.binding" as never)),
      items: bindings.map(({ name, object }) => ({
        name,
        key: `binding:${name}:${object}`,
        value: { kind: "identifier", name },
        snippet: name,
        helpKey: "workspace.scripts.studio.expression.help.binding",
      })),
    },
    {
      id: "variables",
      tone: "variable",
      label: t("workspace.scripts.studio.expression.variables" as never),
      items: variables.map((name) => ({
        name,
        key: `var:${name}`,
        value: { kind: "variable", name },
        snippet: name,
        helpKey: "workspace.scripts.studio.expression.help.variable",
      })),
    },
    {
      id: "parameters",
      tone: "parameter",
      label: variableLabel(t("workspace.scripts.studio.expression.parameter" as never)),
      items: parameterNames.map((name) => ({
        name: `params.${name}`,
        key: `param:${name}`,
        value: { parameter: name },
        snippet: `params.${name}`,
        helpKey: "workspace.scripts.studio.expression.help.parameter",
      })),
    },
    {
      id: "selection",
      tone: "selection",
      label: constantLabel(t("workspace.scripts.studio.expression.selectionConstant" as never)),
      items: [
        {
          name: "selection",
          key: "const:selection",
          value: { kind: "selection" },
          snippet: "selection",
          helpKey: "workspace.scripts.studio.expression.help.selection",
        },
      ],
    },
    {
      id: "chart",
      tone: "chart",
      label: constantLabel(t("workspace.scripts.studio.expression.chartConstant" as never)),
      items: [
        {
          name: "chart",
          key: "const:chart",
          value: { kind: "chart" },
          snippet: "chart",
          helpKey: "workspace.scripts.studio.expression.help.chart",
        },
      ],
    },
    {
      id: "metadata",
      tone: "metadata",
      label: constantLabel(t("workspace.scripts.studio.expression.metadata" as never)),
      items: [
        {
          name: "metadata",
          key: "const:metadata",
          value: { kind: "metadata" },
          snippet: "metadata",
          helpKey: "workspace.scripts.studio.expression.help.metadata",
        },
      ],
    },
    {
      id: "trigger",
      tone: "trigger",
      label: constantLabel(t("workspace.scripts.studio.expression.triggerConstant" as never)),
      items: [
        {
          name: "trigger",
          key: "const:trigger",
          value: { kind: "trigger" },
          snippet: "trigger",
          helpKey: "workspace.scripts.studio.expression.help.trigger",
        },
        {
          name: "trigger.number",
          key: "const:trigger.number",
          value: { kind: "member", receiver: { kind: "trigger" }, name: "number" },
          snippet: "trigger.number",
          helpKey: "workspace.scripts.studio.expression.help.trigger",
        },
        {
          name: "trigger.text",
          key: "const:trigger.text",
          value: { kind: "member", receiver: { kind: "trigger" }, name: "text" },
          snippet: "trigger.text",
          helpKey: "workspace.scripts.studio.expression.help.trigger",
        },
      ],
    },
    {
      id: "inline-variables",
      tone: "inline",
      label: variableLabel(t("workspace.scripts.studio.expression.inlineVariables" as never)),
      items: inlineVariables.map((item) => ({
        name: resolveInlineLabel(item.ref.owner, item.label, item.name, tRaw),
        key: `inline:${item.ref.owner}:${item.ref.id}`,
        value: { kind: "inlineVariable", name: item.name, extension: item.ref },
        snippet: item.name,
        helpKey: "workspace.scripts.studio.expression.help.inline",
      })),
    },
    ...EXPRESSION_METHOD_GROUPS.map(({ id, labelKey, names }) => ({
      id: `method-${id}`,
      tone: id,
      label: t(labelKey as never),
      items: names.flatMap((name) => {
        const item = COMMON_MATH_REFERENCES.find((candidate) => candidate.name === name);
        return item
          ? [
              {
                ...item,
                helpKey: `workspace.scripts.studio.expression.help.${item.name}`,
              },
            ]
          : [];
      }),
    })),
  ];

  return (
    <div
      className="reduxScriptExpressionReferences"
      role="group"
      aria-label={t("workspace.scripts.studio.expression.references" as never)}
    >
      {groups.map(({ id, tone, label, items }) =>
        items.length === 0 ? null : (
          <div
            className={`reduxScriptExpressionReferenceGroup is-${tone}`}
            key={id}
            role="group"
            aria-label={label}
          >
            <span>{label}</span>
            {items.map((item) => (
              <Button
                className="reduxScriptExpressionReferenceButton"
                key={item.key ?? item.name}
                title={item.labelKey ? t(item.labelKey as never) : item.name}
                data-tip-desc={item.helpKey ? t(item.helpKey as never) : undefined}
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
