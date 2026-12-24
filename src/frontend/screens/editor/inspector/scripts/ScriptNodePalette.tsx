/** Render the expandable palette for inserting one declarative root step. */
import type { PointerEvent as ReactPointerEvent } from "react";

import { SCRIPT_NODE_REGISTRY } from "../../../../../core/scripts/scriptNodeRegistry.ts";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { InsertionTarget } from "./scriptEditorModel.ts";
import type { PaletteCategory } from "./scriptEditorTypes.ts";
import {
  rememberScriptNodePaletteItem,
  useScriptNodePaletteRecents,
} from "./scriptNodePaletteRecents.ts";

/** Insert-step palette with explicit actions for Procedure and parameter blocks. */
export function ScriptNodePalette({
  targets,
  selectedTarget,
  onTargetChange,
  onChoose,
  onStartDrag,
  onCreateParameter,
  onCreateProcedure,
}: {
  targets: readonly InsertionTarget[];
  selectedTarget: InsertionTarget;
  onTargetChange(target: InsertionTarget): void;
  onChoose(step: ExtensionScriptStep): void;
  onStartDrag(step: ExtensionScriptStep, event: ReactPointerEvent<HTMLElement>): void;
  onCreateParameter?: () => void;
  onCreateProcedure?: () => void;
}) {
  const { t, tRaw } = useTranslation();
  const categories: readonly PaletteCategory[] = ["notes", "events", "control", "other"];
  const recentIds = useScriptNodePaletteRecents();
  const specialActions = [
    onCreateParameter
      ? {
          id: "define-parameter",
          category: "control" as const,
          label: tRaw("workspace.scripts.studio.node.defineParameter"),
          onSelect: onCreateParameter,
        }
      : null,
    onCreateProcedure
      ? {
          id: "new-procedure",
          category: "other" as const,
          label: t("workspace.scripts.studio.procedure.new" as never),
          onSelect: onCreateProcedure,
        }
      : null,
  ].filter((item): item is NonNullable<typeof item> => item !== null);
  const specialById = new Map(specialActions.map((item) => [item.id, item]));
  const registryById = new Map(SCRIPT_NODE_REGISTRY.map((item) => [item.id, item]));
  const recentItems = recentIds
    .map((id) => {
      const special = specialById.get(id);
      if (special) {
        return { kind: "special" as const, item: special };
      }
      const definition = registryById.get(id);
      return definition ? { kind: "registry" as const, item: definition } : null;
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const renderSpecialAction = (item: (typeof specialActions)[number]) => (
    <Button
      key={item.id}
      type="button"
      variant="plain"
      block
      className="redux-script-node-palette-item"
      role="menuitem"
      data-script-palette-action={item.id}
      data-script-parameter-step-type={item.id === "define-parameter" ? "true" : undefined}
      onClick={() => {
        rememberScriptNodePaletteItem(item.id);
        item.onSelect();
      }}
    >
      <span>{item.label}</span>
    </Button>
  );

  const renderRegistryItem = (item: (typeof SCRIPT_NODE_REGISTRY)[number]) => (
    <Button
      key={item.id}
      variant="plain"
      block
      className="redux-script-node-palette-item"
      role="menuitem"
      data-script-palette-node={item.id}
      onPointerDown={(event) => {
        rememberScriptNodePaletteItem(item.id);
        onStartDrag(item.create(), event);
      }}
      onClick={() => {
        rememberScriptNodePaletteItem(item.id);
        onChoose(item.create());
      }}
    >
      {tRaw(item.labelKey)}
    </Button>
  );

  const renderRecentItem = (item: (typeof recentItems)[number]) =>
    item.kind === "special" ? renderSpecialAction(item.item) : renderRegistryItem(item.item);

  return (
    <div
      className="redux-script-node-palette"
      role="menu"
      aria-label={t("workspace.scripts.studio.nodePalette" as never)}
    >
      {targets.length > 1 && (
        <div
          className="redux-script-insertion-targets"
          role="group"
          aria-label={t("workspace.scripts.studio.insertTarget" as never)}
        >
          {targets.map((target, index) => (
            <Button
              key={`${target.childListId}:${target.index}:${index}`}
              variant={
                target.childListId === selectedTarget.childListId &&
                target.index === selectedTarget.index
                  ? "solid"
                  : "outlined"
              }
              size="sm"
              onClick={() => onTargetChange(target)}
            >
              {target.childListId === "root"
                ? t("workspace.scripts.studio.insert.after" as never)
                : tRaw(
                    target.childListId === "then"
                      ? "workspace.scripts.studio.thenBranch"
                      : target.childListId === "else"
                        ? "workspace.scripts.studio.elseBranch"
                        : "workspace.scripts.studio.body",
                  )}
            </Button>
          ))}
        </div>
      )}
      {recentItems.length > 0 && (
        <section
          className="redux-script-node-palette-group redux-script-node-palette-recent"
          data-palette-category="recent"
          role="group"
          aria-label={tRaw("workspace.scripts.studio.nodeCategory.recent")}
        >
          <div className="redux-script-node-palette-category-heading">
            <span>{tRaw("workspace.scripts.studio.nodeCategory.recent")}</span>
          </div>
          <div className="redux-script-node-palette-items">{recentItems.map(renderRecentItem)}</div>
        </section>
      )}
      {categories.map((category) => {
        const registryItems = SCRIPT_NODE_REGISTRY.filter((item) => item.category === category);
        const specialCategoryItems = specialActions.filter((item) => item.category === category);
        return (
          <section
            key={category}
            className="redux-script-node-palette-group is-open"
            data-palette-category={category}
          >
            <div
              className="redux-script-node-palette-category-heading"
              role="heading"
              aria-level={3}
            >
              <span>{tRaw(`workspace.scripts.studio.nodeCategory.${category}`)}</span>
            </div>
            <div className="redux-script-node-palette-items">
              {specialCategoryItems.map(renderSpecialAction)}
              {registryItems.map(renderRegistryItem)}
            </div>
          </section>
        );
      })}
    </div>
  );
}
