/** Renders the runnable script list and the separate inspection workbench. */
/* eslint-disable max-lines */
import { useMemo, useState, useSyncExternalStore } from "react";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Modal } from "../../../../../design/components/modal/Modal.tsx";
import { readScriptLibrary, writeScriptLibrary, type ScriptLibraryState } from "./scriptLibrary.ts";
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
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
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
  readonly local?: boolean;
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
        receiver: { kind: "identifier", name: "note" },
        name: "positionX",
      },
      value: {
        kind: "member",
        receiver: { kind: "identifier", name: "note" },
        name: "positionX",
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
  actionHost,
  onChange,
}: {
  item: ScriptWorkbenchItem | undefined;
  projection: ScriptProjection | undefined;
  baseSteps?: readonly ExtensionScriptStep[];
  language: string;
  validObjectIds: ReadonlySet<ChartObjectId>;
  actionHost: HTMLElement | null;
  onChange(steps: readonly ExtensionScriptStep[]): void;
}) {
  const { t } = useTranslation();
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
  const editable = baseSteps !== undefined && canEditScriptSteps(baseSteps);
  return (
    <section
      className="redux-script-workbench-details"
      aria-label={t("workspace.scripts.studio.details")}
    >
      <section
        className="redux-script-workbench-preview"
        aria-label={t("workspace.scripts.studio.blocks")}
      >
        {editable ? (
          <div className="redux-script-workbench-editor-shell">
            <section className="redux-script-workbench-canvas-area">
              <div className="redux-script-workbench-canvas">
                <ScriptBlockEditor
                  steps={baseSteps}
                  language={language}
                  validObjectIds={validObjectIds}
                  actionHost={actionHost}
                  onChange={(next) => {
                    onChange(next);
                  }}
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
  const [library, setLibrary] = useState(readScriptLibrary);
  const [storageFailed, setStorageFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [actionHost, setActionHost] = useState<HTMLDivElement | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<"script" | "folder" | "rename" | "delete" | null>(null);
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const saveLibrary = (next: ScriptLibraryState) => {
    setStorageFailed(!writeScriptLibrary(next));
    setLibrary(next);
  };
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
    for (const script of library.scripts) {
      result.push({
        selection: { owner: "workbench-local", scriptId: script.id },
        label: script.name,
        description: "",
        owner:
          library.folders.find((entry) => entry.id === script.folder)?.name ??
          t("workspace.scripts.studio.library.myScripts"),
        local: true,
      });
    }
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
  }, [recipes, scripts, library, t, tRaw]);
  const activeKey = selectedKey;
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(() => new Set());
  const folders = useMemo(() => {
    const grouped = new Map<string, ScriptWorkbenchItem[]>();
    const normalized = query.trim().toLocaleLowerCase();
    for (const entry of library.folders) {
      if (entry.name.toLocaleLowerCase().includes(normalized)) {
        grouped.set(entry.id, []);
      }
    }
    for (const item of items) {
      if (!`${item.label} ${item.owner}`.toLocaleLowerCase().includes(normalized)) {
        continue;
      }
      const key = item.local
        ? library.scripts.find((entry) => entry.id === item.selection.scriptId)?.folder ||
          "workbench-local"
        : item.selection.owner;
      const entries = grouped.get(key) ?? [];
      entries.push(item);
      grouped.set(key, entries);
    }
    return [...grouped.entries()].map(([key, folderItems]) => ({
      key,
      label:
        folderItems[0]?.owner ?? library.folders.find((entry) => entry.id === key)?.name ?? key,
      items: folderItems,
    }));
  }, [items, library, query]);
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
  const localScript = selectedItem?.local
    ? library.scripts.find((entry) => entry.id === selectedItem.selection.scriptId)
    : undefined;
  const baseSteps =
    localScript?.steps ??
    (activeKey ? library.drafts[activeKey] : undefined) ??
    selectedScript?.steps ??
    selectedRecipe?.steps;
  const projection =
    selectedItem && baseSteps
      ? projectScript({
          ...selectedItem.selection,
          steps: baseSteps,
          ...(selectedScript?.source ? { source: selectedScript.source } : {}),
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
  const applyPrompt = () => {
    const value = name.trim();
    if (prompt === "delete" && localScript) {
      saveLibrary({
        ...library,
        scripts: library.scripts.filter((entry) => entry.id !== localScript.id),
      });
      setSelectedKey(null);
    } else if (!value) {
      return;
    } else if (prompt === "folder") {
      const id = crypto.randomUUID();
      saveLibrary({ ...library, folders: [...library.folders, { id, name: value }] });
      setFolder(id);
    } else if (prompt === "script") {
      const id = crypto.randomUUID();
      saveLibrary({
        ...library,
        scripts: [...library.scripts, { id, name: value, folder, steps: [] }],
      });
      setSelectedKey(scriptSelectionKey({ owner: "workbench-local", scriptId: id }));
    } else if (prompt === "rename" && localScript) {
      saveLibrary({
        ...library,
        scripts: library.scripts.map((entry) =>
          entry.id === localScript.id ? { ...entry, name: value, folder } : entry,
        ),
      });
    }
    setPrompt(null);
  };
  return (
    <div className="redux-script-workbench">
      <InspectorPageSplit
        className="redux-script-inspector-split"
        topLabel={t("workspace.scripts.studio.title")}
        bottomLabel={t("workspace.scripts.studio.details")}
        top={
          selectedItem ? (
            <section className="redux-script-workbench-list">
              <div className="redux-script-library-detail-heading">
                <IconButton
                  icon="chevronLeft"
                  size="small"
                  variant="plain"
                  className="redux-script-library-back"
                  label={t("workspace.scripts.studio.library.back")}
                  onClick={() => setSelectedKey(null)}
                />
                <span className="redux-script-library-name-group">
                  <strong className="redux-script-library-name">{selectedItem.label}</strong>
                  {localScript && (
                    <IconButton
                      icon="pencil"
                      size="small"
                      variant="plain"
                      className="redux-script-library-edit"
                      label={t("workspace.scripts.studio.library.rename")}
                      onClick={() => {
                        setName(localScript.name);
                        setFolder(localScript.folder);
                        setPrompt("rename");
                      }}
                    />
                  )}
                </span>
              </div>
              <div className="redux-script-action-host" ref={setActionHost} />
            </section>
          ) : (
            <section className="redux-script-workbench-list">
              <div className="redux-script-library-toolbar">
                <SearchField
                  value={query}
                  onChange={setQuery}
                  label={t("workspace.scripts.studio.searchPlaceholder")}
                  placeholder={t("workspace.scripts.studio.searchPlaceholder")}
                />
              </div>
              {folders.length > 0 ? (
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
              <div className="redux-script-library-footer redux-footer-bar redux-footer-bar-compact">
                <Button
                  type="button"
                  variant="solid"
                  block
                  data-library-create="script"
                  onClick={() => {
                    setName("");
                    setPrompt("script");
                  }}
                >
                  <Icon name="plus" size={14} />
                  <span className="redux-button-label">
                    {t("workspace.scripts.studio.library.newScript")}
                  </span>
                </Button>
                <div className="redux-footer-actions">
                  <Button
                    type="button"
                    variant="outlined"
                    data-library-create="folder"
                    onClick={() => {
                      setName("");
                      setPrompt("folder");
                    }}
                  >
                    <Icon name="folder" size={14} />
                    <span className="redux-button-label">
                      {t("workspace.scripts.studio.library.newFolder")}
                    </span>
                  </Button>
                </div>
              </div>
            </section>
          )
        }
        bottom={
          <ScriptDetails
            key={activeKey ?? "empty"}
            item={selectedItem}
            projection={projection}
            baseSteps={baseSteps}
            language={language}
            validObjectIds={validObjectIds}
            actionHost={actionHost}
            onChange={(steps) => {
              if (!activeKey) {
                return;
              }
              saveLibrary(
                localScript
                  ? {
                      ...library,
                      scripts: library.scripts.map((entry) =>
                        entry.id === localScript.id ? { ...entry, steps } : entry,
                      ),
                    }
                  : { ...library, drafts: { ...library.drafts, [activeKey]: steps } },
              );
            }}
          />
        }
      />
      {storageFailed && <p role="alert">{t("workspace.scripts.studio.library.storageFailed")}</p>}
      <Modal
        open={prompt !== null}
        onClose={() => setPrompt(null)}
        label={t(
          prompt === "folder"
            ? "workspace.scripts.studio.library.newFolder"
            : prompt === "rename"
              ? "workspace.scripts.studio.library.rename"
              : prompt === "delete"
                ? "workspace.scripts.studio.library.delete"
                : "workspace.scripts.studio.library.newScript",
        )}
        actions={
          <>
            {prompt === "rename" && (
              <Button variant="plain" onClick={() => setPrompt("delete")}>
                {t("workspace.scripts.studio.library.delete")}
              </Button>
            )}
            <Button variant="plain" onClick={() => setPrompt(null)}>
              {t("common.action.cancel")}
            </Button>
            <Button
              variant="solid"
              disabled={prompt !== "delete" && !name.trim()}
              onClick={applyPrompt}
            >
              {t(
                prompt === "delete"
                  ? "workspace.scripts.studio.library.delete"
                  : "workspace.scripts.studio.editor.apply",
              )}
            </Button>
          </>
        }
      >
        {prompt === "delete" ? (
          <p>
            {t("workspace.scripts.studio.library.confirmDelete", { name: localScript?.name ?? "" })}
          </p>
        ) : (
          <div className="redux-script-library-dialog">
            <label>
              {t("workspace.scripts.studio.library.name")}
              <Input
                autoFocus
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </label>
            {prompt !== "folder" && (
              <label>
                {t("workspace.scripts.studio.library.folder")}
                <Select value={folder} onChange={(event) => setFolder(event.currentTarget.value)}>
                  <option value="">{t("workspace.scripts.studio.library.myScripts")}</option>
                  {library.folders.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
          </div>
        )}
      </Modal>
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
