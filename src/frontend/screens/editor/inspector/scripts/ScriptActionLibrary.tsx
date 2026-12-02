/** Lists the actions available at the current insertion point. */
import { useState, type PointerEvent as ReactPointerEvent } from "react";
import { SCRIPT_NODE_REGISTRY } from "../../../../../core/extensions/scriptNodeRegistry.ts";
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { SearchField } from "../../../../../design/components/input/SearchField.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";

/** Search and insert API-backed script nodes and the existing control building blocks. */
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
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLocaleLowerCase();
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
      group: [
        "create-event",
        "create-note",
        "create-line",
        "update-object",
        "delete-notes",
        "delete-events",
        "delete-lines",
        "edit-metadata",
      ].includes(item.id)
        ? "objects"
        : ["if", "repeat", "forEach", "while-loop"].includes(item.id)
          ? "flow"
          : ["define-variable", "set-variable"].includes(item.id)
            ? "data"
            : "advanced",
      create: () => {
        const step = item.create();
        if (step.op === "if") {
          return { ...step, then: [], else: [] };
        }
        if (step.op === "repeat" || step.op === "forEach" || step.op === "for") {
          if (
            item.id === "create-event" ||
            item.id === "create-note" ||
            item.id === "update-object"
          ) {
            return step;
          }
          return { ...step, steps: [] };
        }
        return step;
      },
    })),
  ].filter((item) => `${tRaw(item.labelKey)} ${item.id}`.toLocaleLowerCase().includes(normalized));
  return (
    <section
      className="redux-script-action-library"
      aria-label={t("workspace.scripts.studio.library.actions")}
    >
      <div className="redux-script-library-toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          label={t("workspace.scripts.studio.library.searchActions")}
          placeholder={t("workspace.scripts.studio.library.searchActions")}
        />
      </div>
      <div className="redux-script-library-scroll">
        {["objects", "flow", "data", "advanced"].map((group) => {
          const items = entries.filter((item) => item.group === group);
          return (
            items.length > 0 && (
              <section key={group} className="redux-script-node-palette-group">
                <h3>{tRaw(`workspace.scripts.studio.library.category.${group}`)}</h3>
                {items.map((item) => (
                  <Button
                    key={item.id}
                    type="button"
                    variant="plain"
                    block
                    className="redux-script-node-palette-item"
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
