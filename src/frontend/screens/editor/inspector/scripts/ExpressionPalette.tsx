/**
 * Shared expression palette: a recency group and a collapsible, nested category
 * tree. Both the inline reference drawer and the FX formula editor use these
 * parts so recents and ordinary categories keep identical styling and behavior.
 */
import { useState } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { ExpressionPaletteGroup, ExpressionPaletteItem } from "./expressionPaletteModel.ts";
import {
  rememberExpressionPaletteItem,
  useExpressionPaletteRecents,
} from "./expressionPaletteRecents.ts";

function collectItems(
  groups: readonly ExpressionPaletteGroup[],
  result: Map<string, ExpressionPaletteItem>,
): void {
  for (const group of groups) {
    for (const item of group.items ?? []) {
      result.set(item.id, item);
    }
    if (group.groups) {
      collectItems(group.groups, result);
    }
  }
}

function hasVisibleItems(group: ExpressionPaletteGroup): boolean {
  return (
    (group.items?.length ?? 0) > 0 || (group.groups ?? []).some((child) => hasVisibleItems(child))
  );
}

/** Resolve the shared recent IDs against the items currently available in this palette. */
export function useExpressionPaletteRecentItems(
  groups: readonly ExpressionPaletteGroup[],
): readonly ExpressionPaletteItem[] {
  const recentIds = useExpressionPaletteRecents();
  const available = new Map<string, ExpressionPaletteItem>();
  collectItems(groups, available);
  return recentIds
    .map((id) => available.get(id))
    .filter((item): item is ExpressionPaletteItem => item !== undefined);
}

function ExpressionPaletteChip({
  item,
  onSelect,
}: {
  readonly item: ExpressionPaletteItem;
  onSelect(item: ExpressionPaletteItem): void;
}) {
  return (
    <Button
      type="button"
      variant="outlined"
      size="sm"
      density="compact"
      className="redux-expression-palette-chip"
      data-expression-palette-item={item.id}
      disabled={item.disabled}
      title={item.title ?? item.label}
      data-tip-title={item.title ?? item.label}
      data-tip-desc={item.description}
      onClick={() => {
        rememberExpressionPaletteItem(item.id);
        onSelect(item);
      }}
    >
      {item.label}
    </Button>
  );
}

/** Props for the collapsible recent group; it uses normal category styling. */
export interface ExpressionRecentGroupProps {
  readonly items: readonly ExpressionPaletteItem[];
  readonly className?: string;
  onSelect(item: ExpressionPaletteItem): void;
}

/** Render recent items as a regular collapsible group at the caller's chosen location. */
export function ExpressionRecentGroup({ items, className, onSelect }: ExpressionRecentGroupProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  if (items.length === 0) {
    return null;
  }
  const label = t("workspace.scripts.studio.expression.palette.recent" as never);
  return (
    <section
      className={`redux-expression-palette-group is-depth-0 is-history${className ? ` ${className}` : ""}`}
      data-expression-palette-recent="true"
      data-expression-palette-group="recent"
      role="group"
      aria-label={label}
    >
      <Button
        type="button"
        variant="plain"
        size="sm"
        density="compact"
        className="redux-expression-palette-toggle"
        aria-expanded={open}
        data-expression-palette-toggle="recent"
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name={open ? "chevronDown" : "chevronRight"} size={12} />
        <span>{label}</span>
      </Button>
      {open && (
        <div className="redux-expression-palette-content">
          <div className="redux-expression-palette-items">
            {items.map((item) => (
              <ExpressionPaletteChip key={item.id} item={item} onSelect={onSelect} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** Props for the shared hierarchical expression palette. */
export interface ExpressionPaletteProps {
  readonly ariaLabel: string;
  readonly groups: readonly ExpressionPaletteGroup[];
  readonly className?: string;
  readonly includeRecent?: boolean;
  onSelect(item: ExpressionPaletteItem): void;
}

/** Render the optional recent group first, then a two-level collapsible category tree. */
export function ExpressionPalette({
  ariaLabel,
  groups,
  className,
  includeRecent = true,
  onSelect,
}: ExpressionPaletteProps) {
  const { t } = useTranslation();
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [search, setSearch] = useState("");
  const recentItems = useExpressionPaletteRecentItems(groups);
  const visibleGroups = groups.filter(hasVisibleItems);
  const allItems = new Map<string, ExpressionPaletteItem>();
  collectItems(groups, allItems);
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const searchResults = normalizedSearch
    ? [...allItems.values()]
        .filter((item) =>
          [item.label, item.title, item.description]
            .filter((value): value is string => Boolean(value))
            .some((value) => value.toLocaleLowerCase().includes(normalizedSearch)),
        )
        .sort((left, right) => left.label.localeCompare(right.label))
    : [];

  const renderGroup = (group: ExpressionPaletteGroup, depth: number) => {
    const open = overrides.get(group.id) ?? group.defaultOpen ?? depth > 0;
    const changeOpen = () => {
      setOverrides((previous) => {
        const next = new Map(previous);
        next.set(group.id, !open);
        return next;
      });
    };
    return (
      <section
        key={group.id}
        className={`redux-expression-palette-group is-depth-${Math.min(depth, 1)}${open ? " is-open" : ""}`}
        data-expression-palette-group={group.id}
        role="group"
        aria-label={group.label}
      >
        <Button
          type="button"
          variant="plain"
          size="sm"
          density="compact"
          className="redux-expression-palette-toggle"
          aria-expanded={open}
          data-expression-palette-toggle={group.id}
          onClick={changeOpen}
        >
          <Icon name={open ? "chevronDown" : "chevronRight"} size={12} />
          <span>{group.label}</span>
        </Button>
        {open && (
          <div className="redux-expression-palette-content">
            {(group.items?.length ?? 0) > 0 && (
              <div className="redux-expression-palette-items">
                {group.items?.map((item) => (
                  <ExpressionPaletteChip key={item.id} item={item} onSelect={onSelect} />
                ))}
              </div>
            )}
            {group.groups?.map((child) => renderGroup(child, depth + 1))}
          </div>
        )}
      </section>
    );
  };

  return (
    <div
      className={`redux-expression-palette${className ? ` ${className}` : ""}`}
      role="group"
      aria-label={ariaLabel}
    >
      <Input
        className="redux-expression-palette-search"
        value={search}
        placeholder={t("workspace.scripts.studio.expression.palette.searchPlaceholder" as never)}
        aria-label={t("workspace.scripts.studio.expression.palette.searchLabel" as never)}
        onChange={(event) => setSearch(event.currentTarget.value)}
      />
      {normalizedSearch ? (
        searchResults.length > 0 ? (
          <div className="redux-expression-palette-search-results">
            {searchResults.map((item) => (
              <ExpressionPaletteChip key={item.id} item={item} onSelect={onSelect} />
            ))}
          </div>
        ) : (
          <EmptyState
            variant="inline"
            title={t("workspace.scripts.studio.expression.palette.noMatches" as never)}
            className="redux-expression-palette-empty"
          />
        )
      ) : (
        <>
          {includeRecent && recentItems.length > 0 && (
            <ExpressionRecentGroup items={recentItems} onSelect={onSelect} />
          )}
          {visibleGroups.map((group) => renderGroup(group, 0))}
        </>
      )}
    </div>
  );
}
