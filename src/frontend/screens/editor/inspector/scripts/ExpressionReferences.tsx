/**
 * Offers scoped bindings, script variables, parameters, chart context constants,
 * registered extension inline variables, and common math/beat functions for insertion
 * into an expression slot or bidirectional formula bar.
 */

import { useSyncExternalStore } from "react";
import { expressionRegistry } from "../../../../../core/scripts/expressionRegistry.ts";
import { extensionCatalogKey, type ExtensionText } from "../../../../../core/scripts/i18n.ts";
import type { StepScopeBinding } from "../../../../../core/scripts/steps.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { ExpressionDraftValue } from "./scriptExpressionEditorModel.ts";
import { ExpressionPalette } from "./ExpressionPalette.tsx";
import {
  buildExpressionMethodPaletteGroups,
  type ExpressionPaletteGroup,
  type ExpressionPaletteItem,
} from "./expressionPaletteModel.ts";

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
  | "collection"
  | "string"
  | "type"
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

const COMMON_METHOD_REFERENCES: readonly ReferenceItem[] = [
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
  {
    name: "count",
    snippet: "count",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.count",
    value: { kind: "method", receiver: 0, method: "count", args: [] },
  },
  {
    name: "sum",
    snippet: "sum",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.sum",
    value: { kind: "method", receiver: 0, method: "sum", args: [] },
  },
  {
    name: "filter",
    snippet: "filter",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.filter",
    value: { kind: "method", receiver: 0, method: "filter", args: ["type", "===", 1] },
  },
  {
    name: "map",
    snippet: "map",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.map",
    value: { kind: "method", receiver: 0, method: "map", args: ["positionX"] },
  },
  {
    name: "concat",
    snippet: "concat",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.concat",
    value: { kind: "method", receiver: 0, method: "concat", args: [""] },
  },
  {
    name: "toUpperCase",
    snippet: "toUpperCase",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.toUpperCase",
    value: { kind: "method", receiver: 0, method: "toUpperCase", args: [] },
  },
  {
    name: "toLowerCase",
    snippet: "toLowerCase",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.toLowerCase",
    value: { kind: "method", receiver: 0, method: "toLowerCase", args: [] },
  },
  {
    name: "trim",
    snippet: "trim",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.trim",
    value: { kind: "method", receiver: 0, method: "trim", args: [] },
  },
  {
    name: "includes",
    snippet: "includes",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.includes",
    value: { kind: "method", receiver: 0, method: "includes", args: [""] },
  },
  {
    name: "startsWith",
    snippet: "startsWith",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.startsWith",
    value: { kind: "method", receiver: 0, method: "startsWith", args: [""] },
  },
  {
    name: "endsWith",
    snippet: "endsWith",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.endsWith",
    value: { kind: "method", receiver: 0, method: "endsWith", args: [""] },
  },
  {
    name: "slice",
    snippet: "slice",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.slice",
    value: { kind: "method", receiver: 0, method: "slice", args: [0, 1] },
  },
  {
    name: "replace",
    snippet: "replace",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.replace",
    value: { kind: "method", receiver: 0, method: "replace", args: ["", ""] },
  },
  {
    name: "isNumber",
    snippet: "isNumber",
    isFunction: true,
    labelKey: "workspace.scripts.studio.expression.method.isNumber",
    value: { kind: "method", receiver: 0, method: "isNumber", args: [] },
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

  const groups: readonly ReferenceGroup[] = [
    {
      id: "bindings",
      tone: "binding",
      label: t("workspace.scripts.studio.expression.binding" as never),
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
      label: t("workspace.scripts.studio.expression.parameter" as never),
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
      label: t("workspace.scripts.studio.expression.selectionConstant" as never),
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
      label: t("workspace.scripts.studio.expression.chartConstant" as never),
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
      label: t("workspace.scripts.studio.expression.metadata" as never),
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
      label: t("workspace.scripts.studio.expression.triggerConstant" as never),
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
      label: t("workspace.scripts.studio.expression.inlineVariables" as never),
      items: inlineVariables.map((item) => ({
        name: resolveInlineLabel(item.ref.owner, item.label, item.name, tRaw),
        key: `inline:${item.ref.owner}:${item.ref.id}`,
        value: { kind: "inlineVariable", name: item.name, extension: item.ref },
        snippet: item.name,
        helpKey: "workspace.scripts.studio.expression.help.inline",
      })),
    },
  ];

  const groupById = new Map(groups.map((group) => [group.id, group]));
  const referenceItemsById = new Map<string, ReferenceItem>();
  const toPaletteItem = (item: ReferenceItem): ExpressionPaletteItem => {
    const id = item.key ?? `reference:${item.name}`;
    referenceItemsById.set(id, item);
    return {
      id,
      label: item.name,
      title: item.labelKey ? t(item.labelKey as never) : item.name,
      description: item.helpKey ? t(item.helpKey as never) : undefined,
      disabled: readOnly,
    };
  };
  const insertReference = (item: ReferenceItem) => {
    if (onInsertFormula) {
      onInsertFormula(item.snippet, item.isFunction);
    } else {
      onChoose(item.value);
    }
  };
  const paletteGroups: ExpressionPaletteGroup[] = [];
  const scopeGroups = ["variables", "parameters", "bindings", "inline-variables"].flatMap(
    (groupId): ExpressionPaletteGroup[] => {
      const group = groupById.get(groupId);
      if (!group || group.items.length === 0) {
        return [];
      }
      return [
        {
          id: `reference-group:${group.id}`,
          label: group.label,
          items: group.items.map(toPaletteItem),
        },
      ];
    },
  );
  if (scopeGroups.length > 0) {
    paletteGroups.push({
      id: "reference-family:scope",
      label: t("workspace.scripts.studio.expression.palette.scope" as never),
      groups: scopeGroups,
    });
  }
  const contextItems = ["selection", "chart", "metadata", "trigger"].flatMap(
    (groupId) => groupById.get(groupId)?.items ?? [],
  );
  if (contextItems.length > 0) {
    paletteGroups.push({
      id: "reference-family:context",
      label: t("workspace.scripts.studio.expression.palette.context" as never),
      items: contextItems.map(toPaletteItem),
    });
  }
  paletteGroups.push(
    ...buildExpressionMethodPaletteGroups({
      t,
      disabled: readOnly,
    }),
  );
  const selectPaletteItem = (item: ExpressionPaletteItem) => {
    if (item.id.startsWith("method:")) {
      const definition = COMMON_METHOD_REFERENCES.find(
        (candidate) => candidate.name === item.id.slice("method:".length),
      );
      if (definition) {
        insertReference(definition);
      }
      return;
    }
    const reference = referenceItemsById.get(item.id);
    if (reference) {
      insertReference(reference);
    }
  };

  return (
    <ExpressionPalette
      className="reduxScriptExpressionReferences"
      ariaLabel={t("workspace.scripts.studio.expression.references" as never)}
      groups={paletteGroups}
      onSelect={selectPaletteItem}
    />
  );
}
