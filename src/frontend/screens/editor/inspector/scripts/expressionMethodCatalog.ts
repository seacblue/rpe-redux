/**
 * Shared grouping for formula and expression method pickers.
 *
 * The expression editor and its inline reference bar expose the same numeric
 * and beat helpers; keeping their categories here stops the two palettes from
 * drifting apart.
 */

export type ExpressionMethodGroupId = "trigonometry" | "rounding" | "numeric" | "random" | "beat";

/** One labeled method category in formula help order. */
export interface ExpressionMethodGroup {
  readonly id: ExpressionMethodGroupId;
  readonly labelKey: string;
  readonly names: readonly string[];
}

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
    id: "beat",
    labelKey: "workspace.scripts.studio.expression.methodGroup.beat",
    names: ["addBeat", "beat"],
  },
]);

/** Numeric method groups valid as structured `method` nodes (beat helpers are separate node kinds). */
export const EXPRESSION_NUMERIC_METHOD_GROUPS: readonly ExpressionMethodGroup[] = Object.freeze(
  EXPRESSION_METHOD_GROUPS.filter((group) => group.id !== "beat"),
);

/** Flat numeric method names used for validation and defaults. */
export const EXPRESSION_NUMERIC_METHOD_NAMES: readonly string[] = Object.freeze(
  EXPRESSION_NUMERIC_METHOD_GROUPS.flatMap((group) => group.names),
);
