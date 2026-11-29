/** Renders the runnable script list and the separate inspection workbench. */
/* eslint-disable max-lines */
import { useMemo, useState, useSyncExternalStore } from "react";
import { collectChartObjectIds } from "../../../../../core/edit/transaction/locations.ts";
import { resolveExtensionText } from "../../../../../core/extensions/i18n.ts";
import { recipeRegistry, recipeText } from "../../../../../core/extensions/recipes.ts";
import {
  projectExtensionScript,
  projectScript,
  scriptSelectionKey,
  type ScriptProjection,
  type ScriptSelection,
} from "../../../../../core/extensions/scriptProjection.ts";
import {
  scriptRegistry,
  type ExtensionScriptSnapshot,
} from "../../../../../core/extensions/scripts.ts";
import type {
  ExtensionScriptStep,
  IfStep,
  RepeatStep,
  StepCondition,
} from "../../../../../core/extensions/steps.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { SearchField } from "../../../../../design/components/input/SearchField.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { TreeFolder } from "../../../../../design/patterns/tree/TreeFolder.tsx";
import { InspectorPageSplit } from "../../../../chrome/inspectorPage/InspectorPageSplit.tsx";
import { ScriptBlockEditor, canEditScriptSteps } from "./ScriptBlockEditor.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { useGlobalChart } from "../../../global/useGlobalChart.ts";
import { openSettings } from "../../../settings/settingsWindowController.ts";
import { rememberedOrDefaultParameterValues, requestParameterValues } from "./ParameterForm.tsx";

/** A list entry can come from either registry, while keeping one stable identity. */
interface ScriptWorkbenchItem {
  readonly selection: ScriptSelection;
  readonly label: string;
  readonly description: string;
  readonly owner: string;
  readonly script?: ExtensionScriptSnapshot;
}

/** Observe both registries without coupling the UI to their refresh order. */
function subscribeRegistries(listener: () => void): () => void {
  const unsubscribeScripts = scriptRegistry.subscribe(listener);
  const unsubscribeRecipes = recipeRegistry.subscribe(listener);
  return () => {
    unsubscribeScripts();
    unsubscribeRecipes();
  };
}

/** Localized extension name, falling back to the owner id. */
function sourceName(script: ExtensionScriptSnapshot): string {
  return (
    resolveExtensionText(script.owner, script.manifest.translations, { key: "name" }) ||
    script.manifest.name ||
    script.owner
  );
}

/** Reads the local script id used by the parameter preference store. */
function localScriptId(script: ExtensionScriptSnapshot): string {
  const prefix = `${script.owner}:`;
  return script.id.startsWith(prefix) ? script.id.slice(prefix.length) : script.id;
}

/** Run one registered script, including its existing parameter dialog contract. */
function ScriptRunButton({
  script,
  className = "redux-script-workbench-run",
}: {
  script: ExtensionScriptSnapshot;
  className?: string;
}) {
  const { t, tRaw } = useTranslation();
  const run = async () => {
    if (!script.parameters) {
      void scriptRegistry.run(script.id, undefined);
      return;
    }
    const scriptId = localScriptId(script);
    const values = await requestParameterValues({
      owner: script.owner,
      scriptId,
      schema: script.parameters,
      translations: script.manifest.translations,
      initialValues: rememberedOrDefaultParameterValues(script.owner, scriptId, script.parameters),
      title: t("workspace.scripts.parameters.title", { script: tRaw(script.label) }),
    });
    if (values) {
      void scriptRegistry.run(script.id, values);
    }
  };
  return (
    <IconButton
      className={className}
      icon="playbackPlay"
      size="md"
      variant="ghost"
      label={t("workspace.scripts.run")}
      onClick={(event) => {
        event.stopPropagation();
        void run();
      }}
    />
  );
}

/** One selectable script row keyed by owner and local script id. */
function ScriptRow({
  item,
  selected,
  onSelect,
}: {
  item: ScriptWorkbenchItem;
  selected: boolean;
  onSelect(): void;
}) {
  return (
    <ListRow
      as="div"
      selected={selected}
      className="line-row redux-script-package-row"
      role="treeitem"
      aria-selected={selected}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      <strong className="line-list-name">{item.label}</strong>
    </ListRow>
  );
}

const operationKeyByName: Readonly<Record<string, string>> = {
  mirrorX: "mirrorX",
  mirrorMidpoint: "mirrorMidpoint",
  toggleSide: "toggleSide",
  sideUp: "sideUp",
  sideDown: "sideDown",
  setReal: "setReal",
  setFake: "setFake",
  toTap: "toTap",
  toFlick: "toFlick",
  toDrag: "toDrag",
  toHold: "toHold",
  if: "if",
  repeat: "repeat",
  forEach: "forEach",
  "builtin-code": "builtinCode",
};

/** Build the single-block projection used by both the viewer and the editor. */
function projectOneStep(
  owner: string,
  scriptId: string,
  step: ExtensionScriptStep,
): ScriptProjection["blocks"][number] | undefined {
  return projectScript({ owner, scriptId, steps: [step] }).blocks[0];
}

/** Render one read-only block, preserving its raw declarative payload for inspection. */
function ScriptBlock({
  block,
  index,
}: {
  block: ScriptProjection["blocks"][number];
  index: number;
}) {
  const { t } = useTranslation();
  const payload =
    block.value && typeof block.value === "object"
      ? (block.value as { kind?: unknown })
      : undefined;
  const target = typeof payload?.kind === "string" ? payload.kind : block.kind;
  const targetKey =
    target === "notes" || target === "events" || target === "control"
      ? target
      : target === "builtin-code"
        ? "builtinCode"
        : "api";
  const operationLabel = t(
    `workspace.scripts.studio.operation.${operationKeyByName[block.operation] ?? "unknown"}` as never,
    { operation: block.operation },
  );
  return (
    <li className={`redux-script-workbench-block is-${block.confidence}`}>
      <span className="redux-script-workbench-block-index">{index + 1}</span>
      <span className="redux-script-workbench-block-copy">
        <span className="redux-script-workbench-block-heading">
          <strong>{operationLabel}</strong>
          <span className="redux-script-workbench-block-target">
            {t(`workspace.scripts.studio.target.${targetKey}` as never)}
          </span>
        </span>
        {block.confidence === "inferred" && (
          <small>{t("workspace.scripts.studio.partialHint")}</small>
        )}
        {block.kind === "builtin-code" && (
          <small>{t("workspace.scripts.studio.builtinCodeHint")}</small>
        )}
        {block.value !== undefined && (
          <details className="redux-script-workbench-block-payload">
            <summary>{t("workspace.scripts.studio.raw")}</summary>
            <pre>{JSON.stringify(block.value, null, 2)}</pre>
          </details>
        )}
        {block.children && block.children.length > 0 && (
          <ol className="redux-script-workbench-nested-blocks">
            {block.children.map((child, childIndex) => (
              <ScriptBlock block={child} index={childIndex} key={child.id} />
            ))}
          </ol>
        )}
        {block.alternate && block.alternate.length > 0 && (
          <div className="redux-script-workbench-branch">
            <small>{t("workspace.scripts.studio.elseBranch")}</small>
            <ol className="redux-script-workbench-nested-blocks">
              {block.alternate.map((child, childIndex) => (
                <ScriptBlock block={child} index={childIndex} key={child.id} />
              ))}
            </ol>
          </div>
        )}
      </span>
    </li>
  );
}

const conditionTests: readonly StepCondition["test"][] = ["hasAny", "isEmpty"];

const defaultAssignmentStep: ExtensionScriptStep = {
  op: "forEach",
  source: {
    kind: "member",
    receiver: { kind: "selection" },
    name: "notes",
  },
  binding: "note",
  steps: [
    {
      op: "assign",
      target: {
        kind: "member",
        receiver: { kind: "binding", name: "note", object: "notes" },
        name: "positionX",
      },
      value: {
        kind: "field",
        field: "positionX",
        reference: { kind: "binding", name: "note", object: "notes" },
      },
    },
  ],
};

/** Shared controls for deleting and reordering one editable block. */
function EditableBlockActions({
  index,
  total,
  canRemove,
  breakpoint = false,
  onRemove,
  onMove,
  onToggleBreakpoint,
}: {
  index: number;
  total: number;
  canRemove: boolean;
  breakpoint?: boolean;
  onRemove(): void;
  onMove(direction: -1 | 1): void;
  onToggleBreakpoint?(): void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {onToggleBreakpoint && (
        <Button
          variant="plain"
          density="compact"
          className={`redux-script-workbench-breakpoint${breakpoint ? " is-active" : ""}`}
          aria-pressed={breakpoint}
          onClick={onToggleBreakpoint}
        >
          {breakpoint
            ? t("workspace.scripts.studio.breakpoint.clear")
            : t("workspace.scripts.studio.breakpoint.set")}
        </Button>
      )}
      <IconButton
        icon="trash"
        size="small"
        variant="plain"
        label={t("workspace.scripts.studio.removeBlock")}
        disabled={!canRemove}
        onClick={onRemove}
      />
      <div className="redux-script-workbench-editor-move">
        <Button variant="plain" density="compact" disabled={index === 0} onClick={() => onMove(-1)}>
          {t("workspace.scripts.studio.moveUp")}
        </Button>
        <Button
          variant="plain"
          density="compact"
          disabled={index === total - 1}
          onClick={() => onMove(1)}
        >
          {t("workspace.scripts.studio.moveDown")}
        </Button>
      </div>
    </>
  );
}

/** Edit a repeat count and its nested executable body. */
function EditableRepeatBlock({
  owner,
  scriptId,
  step,
  index,
  total,
  canRemove,
  breakpoint,
  active,
  onChange,
  onRemove,
  onMove,
  onToggleBreakpoint,
}: {
  owner: string;
  scriptId: string;
  step: RepeatStep;
  index: number;
  total: number;
  canRemove: boolean;
  breakpoint?: boolean;
  active?: boolean;
  onChange(step: ExtensionScriptStep): void;
  onRemove(): void;
  onMove(direction: -1 | 1): void;
  onToggleBreakpoint?(): void;
}) {
  const { t } = useTranslation();
  const count = typeof step.count === "number" ? step.count : 1;
  return (
    <li
      className={`redux-script-workbench-block is-exact is-editing is-control${active ? " is-debug-active" : ""}`}
    >
      <span className="redux-script-workbench-block-index">{index + 1}</span>
      <span className="redux-script-workbench-block-copy">
        <div className="redux-script-workbench-editor-line">
          <strong>{t("workspace.scripts.studio.operation.repeat")}</strong>
          <EditableBlockActions
            index={index}
            total={total}
            canRemove={canRemove}
            breakpoint={breakpoint}
            onRemove={onRemove}
            onMove={onMove}
            onToggleBreakpoint={onToggleBreakpoint}
          />
        </div>
        <label className="redux-script-workbench-editor-field">
          <span>{t("workspace.scripts.studio.repeatCount")}</span>
          <input
            type="number"
            min={0}
            max={64}
            step={1}
            value={count}
            onChange={(event) => onChange({ ...step, count: Number(event.currentTarget.value) })}
          />
        </label>
        <small className="redux-script-workbench-branch-label">
          {t("workspace.scripts.studio.body")}
        </small>
        <ScriptBlocksEditor
          owner={owner}
          scriptId={scriptId}
          steps={step.steps}
          nested
          onChange={(steps) => onChange({ ...step, steps })}
        />
      </span>
    </li>
  );
}

/** Edit a bounded condition and both executable branches. */
function EditableIfBlock({
  owner,
  scriptId,
  step,
  index,
  total,
  canRemove,
  breakpoint,
  active,
  onChange,
  onRemove,
  onMove,
  onToggleBreakpoint,
}: {
  owner: string;
  scriptId: string;
  step: IfStep;
  index: number;
  total: number;
  canRemove: boolean;
  breakpoint?: boolean;
  active?: boolean;
  onChange(step: ExtensionScriptStep): void;
  onRemove(): void;
  onMove(direction: -1 | 1): void;
  onToggleBreakpoint?(): void;
}) {
  const { t } = useTranslation();
  const updateCondition = (condition: Partial<StepCondition>) =>
    onChange({ ...step, condition: { ...step.condition, ...condition } });
  return (
    <li
      className={`redux-script-workbench-block is-exact is-editing is-control${active ? " is-debug-active" : ""}`}
    >
      <span className="redux-script-workbench-block-index">{index + 1}</span>
      <span className="redux-script-workbench-block-copy">
        <div className="redux-script-workbench-editor-line">
          <strong>{t("workspace.scripts.studio.operation.if")}</strong>
          <EditableBlockActions
            index={index}
            total={total}
            canRemove={canRemove}
            breakpoint={breakpoint}
            onRemove={onRemove}
            onMove={onMove}
            onToggleBreakpoint={onToggleBreakpoint}
          />
        </div>
        <div className="redux-script-workbench-editor-controls is-condition">
          <label>
            <span>{t("workspace.scripts.studio.conditionSource")}</span>
            <Select
              value={step.condition.source}
              onChange={(event) =>
                updateCondition({ source: event.currentTarget.value as StepCondition["source"] })
              }
            >
              <option value="selection">
                {t("workspace.scripts.studio.condition.source.selection")}
              </option>
              <option value="chart">{t("workspace.scripts.studio.condition.source.chart")}</option>
            </Select>
          </label>
          <label>
            <span>{t("workspace.scripts.studio.targetLabel")}</span>
            <Select
              value={step.condition.kind}
              onChange={(event) =>
                updateCondition({ kind: event.currentTarget.value as StepCondition["kind"] })
              }
            >
              <option value="notes">{t("workspace.scripts.studio.target.notes")}</option>
              <option value="events">{t("workspace.scripts.studio.target.events")}</option>
            </Select>
          </label>
          <label>
            <span>{t("workspace.scripts.studio.conditionTest")}</span>
            <Select
              value={step.condition.test}
              onChange={(event) =>
                updateCondition({ test: event.currentTarget.value as StepCondition["test"] })
              }
            >
              {conditionTests.map((test) => (
                <option value={test} key={test}>
                  {t(`workspace.scripts.studio.condition.test.${test}` as never)}
                </option>
              ))}
            </Select>
          </label>
        </div>
        <small className="redux-script-workbench-branch-label">
          {t("workspace.scripts.studio.thenBranch")}
        </small>
        <ScriptBlocksEditor
          owner={owner}
          scriptId={scriptId}
          steps={step.then}
          nested
          onChange={(steps) => onChange({ ...step, then: steps })}
        />
        {step.else ? (
          <>
            <small className="redux-script-workbench-branch-label">
              {t("workspace.scripts.studio.elseBranch")}
            </small>
            <ScriptBlocksEditor
              owner={owner}
              scriptId={scriptId}
              steps={step.else}
              nested
              onChange={(steps) => onChange({ ...step, else: steps })}
            />
            <Button
              variant="plain"
              density="compact"
              onClick={() => {
                const next = { ...step };
                delete next.else;
                onChange(next);
              }}
            >
              {t("workspace.scripts.studio.removeElse")}
            </Button>
          </>
        ) : (
          <Button
            variant="plain"
            density="compact"
            onClick={() => onChange({ ...step, else: [defaultAssignmentStep] })}
          >
            {t("workspace.scripts.studio.addElse")}
          </Button>
        )}
      </span>
    </li>
  );
}

/** Render one non-control block in the legacy list; the workbench owns editing. */
function EditableScriptBlock({
  owner,
  scriptId,
  step,
  index,
  total,
  canRemove,
  breakpoint = false,
  active = false,
  onChange,
  onRemove,
  onMove,
  onToggleBreakpoint,
}: {
  owner: string;
  scriptId: string;
  step: ExtensionScriptStep;
  index: number;
  total: number;
  canRemove: boolean;
  breakpoint?: boolean;
  active?: boolean;
  onChange(step: ExtensionScriptStep): void;
  onRemove(): void;
  onMove(direction: -1 | 1): void;
  onToggleBreakpoint?(): void;
}) {
  void onChange;
  void onRemove;
  void onMove;
  void onToggleBreakpoint;
  void canRemove;
  void breakpoint;
  void active;
  if (step.op === "if") {
    return (
      <EditableIfBlock
        owner={owner}
        scriptId={scriptId}
        step={step}
        index={index}
        total={total}
        canRemove={canRemove}
        breakpoint={breakpoint}
        active={active}
        onChange={onChange}
        onRemove={onRemove}
        onMove={onMove}
        onToggleBreakpoint={onToggleBreakpoint}
      />
    );
  }
  if (step.op === "repeat") {
    return (
      <EditableRepeatBlock
        owner={owner}
        scriptId={scriptId}
        step={step}
        index={index}
        total={total}
        canRemove={canRemove}
        breakpoint={breakpoint}
        active={active}
        onChange={onChange}
        onRemove={onRemove}
        onMove={onMove}
        onToggleBreakpoint={onToggleBreakpoint}
      />
    );
  }
  const block = projectOneStep(owner, scriptId, step);
  return (
    <ScriptBlock
      block={
        block ?? {
          id: `invalid:${index}`,
          kind: step.op,
          operation: step.op,
          confidence: "inferred",
        }
      }
      index={index}
    />
  );
}

/** Scratch-style vertical editor for the subset the host can execute today. */
function ScriptBlocksEditor({
  owner,
  scriptId,
  steps,
  nested = false,
  breakpoints,
  activeIndex,
  onChange,
  onToggleBreakpoint,
}: {
  owner: string;
  scriptId: string;
  steps: readonly ExtensionScriptStep[];
  nested?: boolean;
  breakpoints?: ReadonlySet<number>;
  activeIndex?: number | null;
  onChange(steps: readonly ExtensionScriptStep[]): void;
  onToggleBreakpoint?(index: number): void;
}) {
  const { t } = useTranslation();
  const updateAt = (index: number, step: ExtensionScriptStep) => {
    const next = [...steps];
    next[index] = step;
    onChange(next);
  };
  const removeAt = (index: number) =>
    onChange(steps.filter((unused, current) => current !== index));
  const moveAt = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= steps.length) {
      return;
    }
    const next = [...steps];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    onChange(next);
  };
  return (
    <>
      <ol className="redux-script-workbench-blocks is-editing">
        {steps.map((step, index) => (
          <EditableScriptBlock
            owner={owner}
            scriptId={scriptId}
            step={step}
            index={index}
            total={steps.length}
            canRemove={nested || steps.length > 1}
            breakpoint={breakpoints?.has(index)}
            active={activeIndex === index}
            key={`${index}:${step.op}`}
            onChange={(next) => updateAt(index, next)}
            onRemove={() => removeAt(index)}
            onMove={(direction) => moveAt(index, direction)}
            onToggleBreakpoint={
              nested || !onToggleBreakpoint ? undefined : () => onToggleBreakpoint(index)
            }
          />
        ))}
      </ol>
      <div className="redux-script-workbench-add-actions">
        <Button
          className="redux-script-workbench-add"
          variant="outlined"
          onClick={() => onChange([...steps, defaultAssignmentStep])}
        >
          {t("workspace.scripts.studio.addBlock")}
        </Button>
        <Button
          className="redux-script-workbench-add"
          variant="outlined"
          onClick={() =>
            onChange([
              ...steps,
              {
                op: "if",
                condition: { source: "selection", kind: "notes", test: "hasAny" },
                then: [defaultAssignmentStep],
              },
            ])
          }
        >
          {t("workspace.scripts.studio.addIf")}
        </Button>
        <Button
          className="redux-script-workbench-add"
          variant="outlined"
          onClick={() =>
            onChange([...steps, { op: "repeat", count: 2, steps: [defaultAssignmentStep] }])
          }
        >
          {t("workspace.scripts.studio.addRepeat")}
        </Button>
      </div>
      {nested && steps.length === 0 && (
        <small className="redux-script-workbench-empty-branch">
          {t("workspace.scripts.studio.emptyBranch")}
        </small>
      )}
    </>
  );
}

/** Shows the selected script and distinguishes declarative Steps from opaque code. */
function ScriptDetails({
  item,
  projection,
  baseSteps,
  language,
  validObjectIds,
}: {
  item: ScriptWorkbenchItem | undefined;
  projection: ScriptProjection | undefined;
  baseSteps?: readonly ExtensionScriptStep[];
  language: string;
  validObjectIds: ReadonlySet<ChartObjectId>;
}) {
  const { t } = useTranslation();
  const [draftSteps, setDraftSteps] = useState<readonly ExtensionScriptStep[] | undefined>(
    baseSteps,
  );
  if (!item || !projection) {
    return (
      <section className="redux-script-workbench-details">
        <EmptyState
          icon="select"
          title={t("workspace.scripts.studio.selectTitle")}
          description={t("workspace.scripts.studio.select")}
        />
      </section>
    );
  }
  const editable =
    draftSteps !== undefined && baseSteps !== undefined && canEditScriptSteps(draftSteps);
  return (
    <section
      className="redux-script-workbench-details"
      aria-label={t("workspace.scripts.studio.details")}
    >
      <header className="redux-script-workbench-heading">
        <h2>{item.label}</h2>
        {item.description && <p>{item.description}</p>}
      </header>
      <section
        className="redux-script-workbench-preview"
        aria-label={t("workspace.scripts.studio.blocks")}
      >
        {editable ? (
          <div className="redux-script-workbench-editor-shell">
            <section className="redux-script-workbench-canvas-area">
              <div className="redux-script-workbench-canvas">
                <ScriptBlockEditor
                  steps={draftSteps}
                  language={language}
                  validObjectIds={validObjectIds}
                  onChange={setDraftSteps}
                />
              </div>
            </section>
          </div>
        ) : projection.blocks.length > 0 ? (
          <ol className="redux-script-workbench-blocks">
            {projection.blocks.map((block, index) => (
              <ScriptBlock block={block} index={index} key={block.id} />
            ))}
          </ol>
        ) : (
          <p className="redux-script-workbench-no-source">
            {t("workspace.scripts.studio.noBlocks")}
          </p>
        )}
      </section>
      {projection.status === "partial" && (
        <p className="redux-script-workbench-warning">{t("workspace.scripts.studio.partial")}</p>
      )}
      {projection.status === "builtin-code" && (
        <p className="redux-script-workbench-warning">
          {t("workspace.scripts.studio.builtinCode")}
        </p>
      )}
      {projection.source ? (
        <section className="redux-script-workbench-source-section">
          <div className="redux-script-workbench-section-heading">
            <h3>{t("workspace.scripts.studio.source")}</h3>
          </div>
          <pre className="redux-script-workbench-source">
            <code>{projection.source}</code>
          </pre>
        </section>
      ) : projection.status !== "exact" ? (
        <p className="redux-script-workbench-no-source">{t("workspace.scripts.studio.noSource")}</p>
      ) : null}
    </section>
  );
}

/** The script workbench uses stable owner/id selection and the shared responsive inspector split. */
export function ScriptWorkbenchPanel() {
  const { t, tRaw, language } = useTranslation();
  const chart = useGlobalChart();
  const validObjectIds = useMemo<ReadonlySet<ChartObjectId>>(
    () => (chart ? collectChartObjectIds(chart) : new Set<ChartObjectId>()),
    [chart],
  );
  const scripts = useSyncExternalStore(
    subscribeRegistries,
    scriptRegistry.list,
    scriptRegistry.list,
  );
  const recipes = useSyncExternalStore(
    subscribeRegistries,
    recipeRegistry.list,
    recipeRegistry.list,
  );
  const items = useMemo<readonly ScriptWorkbenchItem[]>(() => {
    const known = new Set<string>();
    const result: ScriptWorkbenchItem[] = [];
    for (const script of scripts) {
      const selection = { owner: script.owner, scriptId: script.scriptId };
      known.add(scriptSelectionKey(selection));
      known.add(scriptSelectionKey({ owner: script.owner, scriptId: localScriptId(script) }));
      result.push({
        selection,
        label: tRaw(script.label),
        description: script.description ? tRaw(script.description) : "",
        owner: sourceName(script),
        script,
      });
    }
    for (const recipe of recipes) {
      const selection = { owner: recipe.owner, scriptId: recipe.id };
      if (known.has(scriptSelectionKey(selection))) {
        continue;
      }
      result.push({
        selection,
        label: recipeText(recipe, recipe.label),
        description: recipeText(recipe, recipe.description),
        owner: recipe.owner,
      });
    }
    return result;
  }, [recipes, scripts, tRaw]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const activeKey = items.some((item) => scriptSelectionKey(item.selection) === selectedKey)
    ? selectedKey
    : items[0]
      ? scriptSelectionKey(items[0].selection)
      : null;
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(() => new Set());
  const folders = useMemo(() => {
    const grouped = new Map<string, ScriptWorkbenchItem[]>();
    for (const item of items) {
      const key = item.selection.owner;
      const entries = grouped.get(key) ?? [];
      entries.push(item);
      grouped.set(key, entries);
    }
    return [...grouped.entries()].map(([key, folderItems]) => ({
      key,
      label: folderItems[0]?.owner ?? key,
      items: folderItems,
    }));
  }, [items]);
  const selectedItem = items.find((item) => scriptSelectionKey(item.selection) === activeKey);
  const selectedScript = selectedItem?.script
    ? scriptRegistry
        .list()
        .find(
          (script) =>
            script.owner === selectedItem.selection.owner &&
            script.scriptId === selectedItem.selection.scriptId,
        )
    : undefined;
  const selectedRecipe = activeKey ? recipeRegistry.find(activeKey) : null;
  const baseSteps = selectedScript?.steps ?? selectedRecipe?.steps;
  const projection =
    selectedScript && baseSteps
      ? projectScript({
          owner: selectedScript.owner,
          scriptId: selectedScript.scriptId,
          steps: baseSteps,
          ...(selectedScript.source ? { source: selectedScript.source } : {}),
        })
      : selectedScript
        ? projectExtensionScript(selectedScript)
        : selectedRecipe
          ? projectScript({
              owner: selectedRecipe.owner,
              scriptId: selectedRecipe.id,
              steps: baseSteps ?? selectedRecipe.steps,
            })
          : undefined;

  return (
    <div className="redux-script-workbench">
      <InspectorPageSplit
        className="redux-script-inspector-split"
        topLabel={t("workspace.scripts.studio.title")}
        bottomLabel={t("workspace.scripts.studio.details")}
        top={
          <section className="redux-script-workbench-list">
            {items.length > 0 ? (
              <div
                className="redux-script-workbench-items line-tree redux-script-package-tree"
                role="tree"
              >
                {folders.map(({ key: folderKey, label, items: folderItems }) => {
                  const folded = collapsedFolders.has(folderKey);
                  return (
                    <TreeFolder
                      key={folderKey}
                      label={label}
                      className="line-folder"
                      headerClassName="line-folder-header"
                      bodyClassName="line-folder-body"
                      rowsClassName="line-folder-rows"
                      reserveDragSpace={false}
                      count={folderItems.length}
                      folded={folded}
                      onToggle={() =>
                        setCollapsedFolders((previous) => {
                          const next = new Set(previous);
                          if (next.has(folderKey)) {
                            next.delete(folderKey);
                          } else {
                            next.add(folderKey);
                          }
                          return next;
                        })
                      }
                      expandLabel={t("common.action.expand")}
                      collapseLabel={t("common.action.collapse")}
                    >
                      {folderItems.map((item) => {
                        const key = scriptSelectionKey(item.selection);
                        return (
                          <ScriptRow
                            item={item}
                            key={key}
                            selected={key === activeKey}
                            onSelect={() => setSelectedKey(key)}
                          />
                        );
                      })}
                    </TreeFolder>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                icon="extension"
                title={t("editorPanels.scripts.emptyTitle")}
                description={t("editorPanels.scripts.empty")}
              />
            )}
          </section>
        }
        bottom={
          <ScriptDetails
            key={activeKey ?? "empty"}
            item={selectedItem}
            projection={projection}
            baseSteps={baseSteps}
            language={language}
            validObjectIds={validObjectIds}
          />
        }
      />
    </div>
  );
}

/** Lists runnable scripts separately from the inspection-oriented workbench. */
export function ScriptsPanel() {
  const { t, tRaw } = useTranslation();
  const [query, setQuery] = useState("");
  const scripts = useSyncExternalStore(
    scriptRegistry.subscribe,
    scriptRegistry.listRecentFirst,
    scriptRegistry.listRecentFirst,
  );
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleScripts = scripts.filter((script) => {
    const label = tRaw(script.label);
    const description = script.description ? tRaw(script.description) : "";
    return `${label} ${description}`.toLocaleLowerCase().includes(normalizedQuery);
  });
  return (
    <section className="redux-scripts-panel">
      <div className="redux-script-toolbar">
        <SearchField
          className="redux-script-studio-search"
          value={query}
          placeholder={t("workspace.scripts.studio.searchPlaceholder")}
          label={t("workspace.scripts.studio.searchPlaceholder")}
          onChange={setQuery}
        />
      </div>
      {visibleScripts.length > 0 ? (
        <div className="redux-script-list">
          {visibleScripts.map((script) => (
            <ListRow as="div" className="redux-script-row" key={script.id}>
              <div className="redux-script-main">
                <strong className="redux-script-title">{tRaw(script.label)}</strong>
                <small className="redux-script-source">
                  {t("workspace.scripts.source", { source: sourceName(script) })}
                </small>
              </div>
              <ScriptRunButton script={script} className="redux-script-run" />
            </ListRow>
          ))}
        </div>
      ) : (
        <div className="redux-scripts-empty">
          {scripts.length === 0 ? (
            <EmptyState
              icon="extension"
              title={t("editorPanels.scripts.emptyTitle")}
              description={t("editorPanels.scripts.empty")}
              actions={
                <Button variant="outlined" onClick={() => openSettings("extensions")}>
                  {t("editorPanels.scripts.openSettings")}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon="search"
              title={t("workspace.scripts.studio.noMatch")}
              description={t("workspace.scripts.studio.searchPlaceholder")}
            />
          )}
        </div>
      )}
    </section>
  );
}
