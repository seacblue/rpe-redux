/**
 * View-model types for the nested expression palette and its shared method
 * family builder. Items are pure data; the palette supplies the click handler,
 * recents, and category expansion state.
 */
import type { Translator } from "../../../../../i18n/react.ts";
import {
  EXPRESSION_METHOD_CATEGORIES,
  EXPRESSION_METHOD_GROUPS,
} from "./expressionMethodCatalog.ts";

/** One selectable chip in the expression palette. */
export interface ExpressionPaletteItem {
  readonly id: string;
  readonly label: string;
  readonly title?: string;
  readonly description?: string;
  readonly disabled?: boolean;
}

/** A category node; groups nest, leaves carry the actual chips. */
export interface ExpressionPaletteGroup {
  readonly id: string;
  readonly label: string;
  readonly items?: readonly ExpressionPaletteItem[];
  readonly groups?: readonly ExpressionPaletteGroup[];
  readonly defaultOpen?: boolean;
}

/** Build the nested method categories shared by both expression entry points. */
export function buildExpressionMethodPaletteGroups({
  t,
  disabled = false,
}: {
  readonly t: Translator["t"];
  readonly disabled?: boolean;
}): readonly ExpressionPaletteGroup[] {
  const groupById = new Map(EXPRESSION_METHOD_GROUPS.map((group) => [group.id, group]));
  const result: ExpressionPaletteGroup[] = [];
  for (const category of EXPRESSION_METHOD_CATEGORIES) {
    const children: ExpressionPaletteGroup[] = [];
    for (const groupId of category.groups) {
      const group = groupById.get(groupId);
      if (!group) {
        continue;
      }
      const items = group.names.map((name): ExpressionPaletteItem => ({
        id: `method:${name}`,
        label: name,
        title: t(`workspace.scripts.studio.expression.method.${name}` as never),
        description: t(`workspace.scripts.studio.expression.help.${name}` as never),
        disabled,
      }));
      if (items.length > 0) {
        children.push({ id: `method-group:${group.id}`, label: t(group.labelKey as never), items });
      }
    }
    if (children.length === 0) {
      continue;
    }
    // A one-group family repeats its label if nested an extra time; show its chips directly.
    if (children.length === 1) {
      result.push({
        id: `method-family:${category.id}`,
        label: t(category.labelKey as never),
        items: children[0]?.items,
      });
    } else {
      result.push({
        id: `method-family:${category.id}`,
        label: t(category.labelKey as never),
        groups: children,
      });
    }
  }
  return result;
}
