/**
 * Lists the actions available at the current insertion point, with search
 * filtering and optional branch/body insertion-target selection.
 */
import { useState, type PointerEvent as ReactPointerEvent } from "react";
import { SCRIPT_NODE_REGISTRY } from "../../../../../core/scripts/scriptNodeRegistry.ts";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { SearchField } from "../../../../../design/components/input/SearchField.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { InsertionTarget } from "./scriptEditorModel.ts";

const OBJECT_CREATE_ACTIONS = new Set(["create-event", "create-note", "create-line"]);
const OBJECT_UPDATE_ACTIONS = new Set([
  "update-note",
  "update-event",
  "update-line",
  "edit-metadata",
  "assign-field",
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
  if (["if", "repeat", "forEach"].includes(id)) {
    return "flow";
  }
  if (["define-variable", "set-variable"].includes(id)) {
    return "data";
  }
  return "control";
}

/** Build a stable select-option key for one insertion target. */
function insertionTargetKey(target: InsertionTarget): string {
  return `${target.listOwner ?? "root"}:${target.childListId}:${target.index}`;
}

/** Resolve the localized label for one insertion target branch. */
function insertionTargetLabel(
  target: InsertionTarget,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  if (target.childListId === "then") {
    return t("workspace.scripts.studio.thenBranch");
  }
  if (target.childListId === "else") {
    return t("workspace.scripts.studio.elseBranch");
  }
  if (target.childListId === "steps") {
    return t("workspace.scripts.studio.body");
  }
  return t("workspace.scripts.studio.insert.after");
}

/** Lists and inserts API-backed script nodes and control building blocks. */
export function ScriptActionLibrary({
  busy,
  targets,
  selectedTarget,
  onTargetChange,
  choose,
  startDrag,
  onCreateParameter,
  onCreateProcedure,
}: {
  busy: boolean;
  targets?: readonly InsertionTarget[];
  selectedTarget?: InsertionTarget;
  onTargetChange?: (target: InsertionTarget) => void;
  choose(step: ExtensionScriptStep): void;
  startDrag(step: ExtensionScriptStep, event: ReactPointerEvent<HTMLElement>): void;
  onCreateParameter?: () => void;
  onCreateProcedure?: () => void;
}) {
  const { t, tRaw } = useTranslation();
  const [query, setQuery] = useState("");
  const entries: {
    readonly id: string;
    readonly group: (typeof ACTION_GROUPS)[number];
    readonly labelKey: string;
    readonly create?: () => ExtensionScriptStep;
  }[] = [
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
          return { ...step, then: [] };
        }
        if (step.op === "repeat" || step.op === "forEach") {
          if (OBJECT_ACTIONS.has(item.id)) {
            return step;
          }
          return { ...step, steps: [] };
        }
        return step;
      },
    })),
    ...(onCreateParameter
      ? [
          {
            id: "define-parameter",
            group: "data" as const,
            labelKey: "workspace.scripts.studio.node.defineParameter",
          },
        ]
      : []),
  ];
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleEntries = normalizedQuery
    ? entries.filter((item) => {
        const label = tRaw(item.labelKey).toLocaleLowerCase();
        return (
          label.includes(normalizedQuery) || item.id.toLocaleLowerCase().includes(normalizedQuery)
        );
      })
    : entries;
  const activeTargetValue =
    selectedTarget !== undefined
      ? insertionTargetKey(selectedTarget)
      : targets?.[0]
        ? insertionTargetKey(targets[0])
        : "";

  return (
    <section
      className="redux-script-action-library"
      aria-label={t("workspace.scripts.studio.library.actions")}
    >
      <div className="redux-script-action-search">
        <SearchField
          value={query}
          onChange={setQuery}
          label={t("workspace.scripts.studio.library.searchActions")}
          placeholder={t("workspace.scripts.studio.library.searchActions")}
        />
      </div>
      {targets && targets.length > 1 && onTargetChange && (
        <label className="redux-script-action-target">
          <span>{t("workspace.scripts.studio.insertTarget")}</span>
          <Select
            value={activeTargetValue}
            disabled={busy}
            aria-label={t("workspace.scripts.studio.insert.choose")}
            onChange={(event) => {
              const next = targets.find(
                (target) => insertionTargetKey(target) === event.currentTarget.value,
              );
              if (next) {
                onTargetChange(next);
              }
            }}
          >
            {targets.map((target) => {
              const key = insertionTargetKey(target);
              return (
                <option key={key} value={key}>
                  {insertionTargetLabel(target, t)}
                </option>
              );
            })}
          </Select>
        </label>
      )}
      {onCreateProcedure && (
        <Button type="button" variant="outlined" block disabled={busy} onClick={onCreateProcedure}>
          {t("workspace.scripts.studio.procedure.new" as never)}
        </Button>
      )}
      <div className="redux-script-library-scroll">
        {ACTION_GROUPS.map((group) => {
          const items = visibleEntries.filter((item) => item.group === group);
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
                    data-script-parameter-step-type={
                      item.id === "define-parameter" ? "true" : undefined
                    }
                    onPointerDown={(event) => {
                      if (item.create) {
                        startDrag(item.create(), event);
                      }
                    }}
                    onClick={() => {
                      if (item.create) {
                        choose(item.create());
                      } else {
                        onCreateParameter?.();
                      }
                    }}
                  >
                    {tRaw(item.labelKey)}
                  </Button>
                ))}
              </section>
            )
          );
        })}
        {visibleEntries.length === 0 && (
          <EmptyState
            variant="inline"
            title={t("workspace.scripts.studio.library.noActions")}
            className="redux-script-action-empty"
          />
        )}
      </div>
    </section>
  );
}
