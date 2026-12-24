/**
 * Shared grouping for formula and expression method pickers.
 *
 * The expression editor and its inline reference bar expose the same callable
 * methods; keeping their categories here stops the two palettes from drifting
 * apart.
 */

export type ExpressionMethodGroupId =
  "trigonometry" | "rounding" | "numeric" | "random" | "collection" | "string" | "type" | "beat";

/** One labeled method category in formula help order. */
export interface ExpressionMethodGroup {
  readonly id: ExpressionMethodGroupId;
  readonly labelKey: string;
  readonly names: readonly string[];
}

export type ExpressionMethodCategoryId = "numbers" | "text" | "beat";

/** A top-level method family whose groups render as nested sections. */
export interface ExpressionMethodCategory {
  readonly id: ExpressionMethodCategoryId;
  readonly labelKey: string;
  readonly groups: readonly ExpressionMethodGroupId[];
}

/** The three parent families that keep the method palette scannable. */
export const EXPRESSION_METHOD_CATEGORIES: readonly ExpressionMethodCategory[] = Object.freeze([
  {
    id: "numbers",
    labelKey: "workspace.scripts.studio.expression.methodCategory.numbers",
    groups: ["trigonometry", "rounding", "numeric", "random"],
  },
  {
    id: "text",
    labelKey: "workspace.scripts.studio.expression.methodCategory.text",
    groups: ["collection", "string", "type"],
  },
  {
    id: "beat",
    labelKey: "workspace.scripts.studio.expression.methodCategory.beat",
    groups: ["beat"],
  },
]);

/** Every formula helper available from an expression slot, grouped by purpose. */
export const EXPRESSION_METHOD_GROUPS: readonly ExpressionMethodGroup[] = Object.freeze([
  {
    id: "trigonometry",
    labelKey: "workspace.scripts.studio.expression.methodGroup.trigonometry",
    names: ["sin", "cos", "tan"],
  },
  {
    id: "rounding",
    labelKey: "workspace.scripts.studio.expression.methodGroup.rounding",
    names: ["floor", "ceil", "round"],
  },
  {
    id: "numeric",
    labelKey: "workspace.scripts.studio.expression.methodGroup.numeric",
    names: ["min", "max", "clamp", "lerp", "abs", "sqrt", "pow", "mod"],
  },
  {
    id: "random",
    labelKey: "workspace.scripts.studio.expression.methodGroup.random",
    names: ["random"],
  },
  {
    id: "collection",
    labelKey: "workspace.scripts.studio.expression.methodGroup.collection",
    names: ["count", "sum", "filter", "map"],
  },
  {
    id: "string",
    labelKey: "workspace.scripts.studio.expression.methodGroup.string",
    names: [
      "concat",
      "toUpperCase",
      "toLowerCase",
      "trim",
      "includes",
      "startsWith",
      "endsWith",
      "slice",
      "replace",
    ],
  },
  {
    id: "type",
    labelKey: "workspace.scripts.studio.expression.methodGroup.type",
    names: ["isNumber"],
  },
  {
    id: "beat",
    labelKey: "workspace.scripts.studio.expression.methodGroup.beat",
    names: ["addBeat", "beat"],
  },
]);

/** Numeric method groups valid as structured `method` nodes (beat helpers are separate node kinds). */
export const EXPRESSION_NUMERIC_METHOD_GROUPS: readonly ExpressionMethodGroup[] = Object.freeze(
  EXPRESSION_METHOD_GROUPS.filter((group) =>
    ["trigonometry", "rounding", "numeric", "random"].includes(group.id),
  ),
);

/** Flat numeric method names used for validation and defaults. */
export const EXPRESSION_NUMERIC_METHOD_NAMES: readonly string[] = Object.freeze(
  EXPRESSION_NUMERIC_METHOD_GROUPS.flatMap((group) => group.names),
);
