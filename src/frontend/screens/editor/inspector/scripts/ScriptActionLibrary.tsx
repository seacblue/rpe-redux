/** Lists the actions available at the current insertion point. */
import type { PointerEvent as ReactPointerEvent } from "react";
import { SCRIPT_NODE_REGISTRY } from "../../../../../core/extensions/scriptNodeRegistry.ts";
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

const OBJECT_CREATE_ACTIONS = new Set(["create-event", "create-note", "create-line"]);
const OBJECT_UPDATE_ACTIONS = new Set([
  "update-note",
  "update-event",
  "update-line",
  "edit-metadata",
]);
const OBJECT_DELETE_ACTIONS = new Set(["delete-notes", "delete-events", "delete-lines"]);
const OBJECT_ACTIONS = new Set([
  ...OBJECT_CREATE_ACTIONS,
  ...OBJECT_UPDATE_ACTIONS,
  ...OBJECT_DELETE_ACTIONS,
]);
const ACTION_GROUPS = [
  "objects-create",
  "objects-update",
  "objects-delete",
  "flow",
  "data",
  "control",
] as const;

/** Resolve the palette section for one registered action without rebuilding the action taxonomy. */
function actionGroup(id: string): (typeof ACTION_GROUPS)[number] {
  if (OBJECT_CREATE_ACTIONS.has(id)) {
    return "objects-create";
  }
  if (OBJECT_UPDATE_ACTIONS.has(id)) {
    return "objects-update";
  }
  if (OBJECT_DELETE_ACTIONS.has(id)) {
    return "objects-delete";
  }
  if (["if", "repeat", "forEach", "while-loop"].includes(id)) {
    return "flow";
  }
  if (["define-variable", "set-variable"].includes(id)) {
    return "data";
  }
  return "control";
}

/** Lists and inserts API-backed script nodes and the existing control building blocks. */
export function ScriptActionLibrary({
  busy,
  choose,
  startDrag,
}: {
  busy: boolean;
  choose(step: ExtensionScriptStep): void;
  startDrag(step: ExtensionScriptStep, event: ReactPointerEvent<HTMLElement>): void;
}) {
  const { t, tRaw } = useTranslation();
  const entries = [
    {
      id: "define-list",
      group: "data",
      labelKey: "workspace.scripts.studio.action.defineList",
      create: (): ExtensionScriptStep => ({
        op: "define",
        name: "values",
        value: { kind: "numberList", items: [0] },
      }),
    },
    ...SCRIPT_NODE_REGISTRY.map((item) => ({
      ...item,
      group: actionGroup(item.id),
      create: () => {
        const step = item.create();
        if (step.op === "if") {
          return { ...step, then: [], else: [] };
        }
        if (step.op === "repeat" || step.op === "forEach" || step.op === "for") {
          if (OBJECT_ACTIONS.has(item.id)) {
            return step;
          }
          return { ...step, steps: [] };
        }
        return step;
      },
    })),
  ];
  return (
    <section
      className="redux-script-action-library"
      aria-label={t("workspace.scripts.studio.library.actions")}
    >
      <div className="redux-script-library-scroll">
        {ACTION_GROUPS.map((group) => {
          const items = entries.filter((item) => item.group === group);
          return (
            items.length > 0 && (
              <section
                key={group}
                className="redux-script-node-palette-group"
                data-action-group={group}
              >
                <h3 className="redux-compact-section-heading">
                  {tRaw(`workspace.scripts.studio.library.category.${group}`)}
                </h3>
                {items.map((item) => (
                  <Button
                    key={item.id}
                    type="button"
                    variant="plain"
                    block
                    className="redux-script-node-palette-item"
                    data-action-group={group}
                    data-script-action={item.id}
                    disabled={busy}
                    onPointerDown={(event) => startDrag(item.create(), event)}
                    onClick={() => choose(item.create())}
                  >
                    {tRaw(item.labelKey)}
                  </Button>
                ))}
              </section>
            )
          );
        })}
        {entries.length === 0 && <p>{t("workspace.scripts.studio.library.noActions")}</p>}
      </div>
    </section>
  );
}
