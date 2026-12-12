/* eslint-disable max-lines -- script library browser, secondary full-workspace edit page, diagnostics, plan preview, and run history share one panel module. */
/**
 * Renders the runnable script list and the script workbench.
 *
 * The workbench keeps the narrow inspector sidebar uncluttered: it shows only
 * the searchable foldered script list, per-row quick-run controls, and creation
 * footer. Selecting, creating, or forking any script opens the full-workspace
 * secondary page with a spacious left action palette, a wide central flow
 * canvas, a collapsible bottom insights drawer, and a top-right header bar
 * hosting per-script shortcut binding, gesture trigger configuration, quick
 * execution (`Ctrl+Shift+Enter`), and built-in Fork cloning.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getSelectionSession } from "../../../../../core/edit/selection/api.ts";
import { collectChartObjectIds } from "../../../../../core/edit/transaction/locations.ts";
import {
  formatRuntimeFailure,
  type FormattedScriptDiagnostic,
} from "../../../../../core/extensions/compiler/diagnosticMessages.ts";
import {
  summarizeRuntimePlan,
  type PlanPreviewSummary,
} from "../../../../../core/extensions/compiler/planPreview.ts";
import { executeProgram } from "../../../../../core/extensions/compiler/runtime.ts";
import {
  clearActiveWorkbenchScript,
  QUICK_RUN_ACTIVE_SCRIPT_SHORTCUT_ID,
  runActiveWorkbenchScript,
  setActiveWorkbenchScript,
} from "../../../../../core/extensions/activeWorkbenchScript.ts";
import {
  compileEditorSteps,
  compileEnvironmentForEditor,
} from "../../../../../core/extensions/editorProgram.ts";
import { extensionRuntime } from "../../../../../core/extensions/extensionRuntime.ts";
import { resolveExtensionText } from "../../../../../core/extensions/i18n.ts";
import {
  resolveParameterValues,
  type ExtensionParameterSchema,
} from "../../../../../core/extensions/parameters.ts";
import { recipeRegistry, recipeText } from "../../../../../core/extensions/recipes.ts";
import {
  projectExtensionScript,
  projectScript,
  scriptSelectionKey,
  type ScriptProjection,
  type ScriptSelection,
} from "../../../../../core/extensions/scriptProjection.ts";
import {
  scriptRunEntries,
  subscribeScriptRunHistory,
  type ScriptRunEntry,
} from "../../../../../core/extensions/scriptRunHistory.ts";
import {
  BUILTIN_SCRIPT_TEMPLATES,
  createForkableScriptTemplate,
} from "../../../../../core/extensions/scriptTemplates.ts";
import type { ScriptTriggerDefinition } from "../../../../../core/extensions/scriptTriggers.ts";
import {
  scriptRegistry,
  type ExtensionScriptSnapshot,
} from "../../../../../core/extensions/scripts.ts";
import { programFromSteps } from "../../../../../core/extensions/stepProgram.ts";
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";
import type { ChartObjectId } from "../../../../../core/global/chart/identity.ts";
import type { WorkbenchScriptOrigin } from "../../../../../core/global/library/workbenchScripts.ts";
import { isApplePlatform } from "../../../../../core/platform/environment.ts";
import { shortcutRegistry } from "../../../../../core/shortcuts/registry.ts";
import { shortcutStroke } from "../../../../../design/components/keyboardHint/shortcutChips.ts";
import type { MessageKey } from "../../../../../i18n/index.ts";
import { InlineAlert } from "../../../../../design/components/alert/InlineAlert.tsx";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { SearchField } from "../../../../../design/components/input/SearchField.tsx";
import { Kbd, KbdParts } from "../../../../../design/components/keyboardHint/Kbd.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { Modal } from "../../../../../design/components/modal/Modal.tsx";
import { Select } from "../../../../../design/components/select/Select.tsx";
import { TreeFolder } from "../../../../../design/patterns/tree/TreeFolder.tsx";
import { useTranslation } from "../../../../../i18n/react.ts";
import { useGlobalChart } from "../../../global/useGlobalChart.ts";
import { openSettings } from "../../../settings/settingsWindowController.ts";
import { ShortcutBindingControl } from "../../../settings/shortcuts/ShortcutBindingControl.tsx";
import { useShortcuts } from "../../../settings/shortcuts/useShortcuts.ts";
import { registerEscapeHandler } from "../../../../platform/shortcuts/escapeHandlers.ts";
import { openInspector } from "../controller.ts";
import {
  collapseWorkspaceMode,
  expandWorkspaceMode,
} from "../../workspace/container/workspaceModeActions.ts";
import {
  getWorkspaceModeState,
  registerWorkspaceModeLeaveGuard,
  subscribeWorkspaceMode,
  useActiveWorkspaceModeId,
} from "../../workspace/container/workspaceModes.ts";
import { useEditorRuntime } from "../../workspace/runtime/composition/EditorRuntime.tsx";
import { rememberedOrDefaultParameterValues, requestParameterValues } from "./ParameterForm.tsx";
import { ScriptBlockEditor, canEditScriptSteps } from "./ScriptBlockEditor.tsx";
import { ScriptTriggerConfigControl } from "./ScriptTriggerConfigControl.tsx";
import {
  getScriptLibraryStorageStatus,
  readScriptLibrary,
  subscribeScriptLibrary,
  writeScriptLibrary,
  type ScriptLibraryState,
} from "./scriptLibrary.ts";
import { useWorkbenchProjectHydration, WorkbenchStorageAlerts } from "./WorkbenchStorageAlerts.tsx";
import {
  consumePendingScriptWorkbenchNavigation,
  subscribeScriptWorkbenchNavigation,
} from "./scriptWorkbenchNavigation.ts";
import {
  localScriptId,
  runDeclarativeStepsScript,
  runRegisteredScript,
} from "./scriptWorkbenchRunner.ts";
import {
  installWorkbenchLocalBindings,
  WORKBENCH_LOCAL_OWNER,
  WORKBENCH_TEMPLATE_OWNER,
  workbenchLocalShortcutId,
  workbenchTemplateShortcutId,
} from "./workbenchLocalBindings.ts";

/** A list entry can come from either registry or the local library with one stable identity. */
interface ScriptWorkbenchItem {
  readonly selection: ScriptSelection;
  readonly metadataKey: string;
  readonly label: string;
  readonly description: string;
  readonly owner: string;
  readonly folder: string;
  readonly script?: ExtensionScriptSnapshot;
  readonly steps?: readonly ExtensionScriptStep[];
  readonly parameters?: ExtensionParameterSchema;
  readonly origin?: WorkbenchScriptOrigin;
  readonly shortcutId?: string;
  readonly templateId?: string;
  readonly local?: boolean;
  readonly readOnly?: boolean;
}

/** Keeps one local undo branch for the declarative steps of one script. */
interface ScriptStepHistory {
  undo: (readonly ExtensionScriptStep[])[];
  redo: (readonly ExtensionScriptStep[])[];
}

/** Lightweight judge-line summary passed to the block editor for semantic targets. */
interface ChartLineDescriptor {
  readonly index: number;
  readonly name: string;
}

type PlanPreviewState =
  | { readonly kind: "idle"; readonly steps: readonly ExtensionScriptStep[] | undefined }
  | {
      readonly kind: "error";
      readonly steps: readonly ExtensionScriptStep[] | undefined;
      readonly message: string;
    }
  | {
      readonly kind: "ready";
      readonly steps: readonly ExtensionScriptStep[] | undefined;
      readonly summary: PlanPreviewSummary;
    };

/** Maximum number of distinct scripts retained in the in-memory step history cache. */
export const MAX_SCRIPT_STEP_HISTORY_ENTRIES = 64;

/** Maximum undo or redo snapshots kept for any single script. */
export const MAX_SCRIPT_STEP_HISTORY_DEPTH = 100;

/** Persist per-script undo/redo stacks across inspector tab switches with bounded LRU capacity. */
const scriptStepHistoryStore = new Map<string, ScriptStepHistory>();

/** Store a bounded undo/redo history entry for `key`, evicting the least-recently used script beyond capacity. */
export function writeScriptStepHistory(key: string, history: ScriptStepHistory): void {
  const bounded: ScriptStepHistory = {
    undo: history.undo.slice(-MAX_SCRIPT_STEP_HISTORY_DEPTH),
    redo: history.redo.slice(-MAX_SCRIPT_STEP_HISTORY_DEPTH),
  };
  scriptStepHistoryStore.delete(key);
  scriptStepHistoryStore.set(key, bounded);
  while (scriptStepHistoryStore.size > MAX_SCRIPT_STEP_HISTORY_ENTRIES) {
    const oldest = scriptStepHistoryStore.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    scriptStepHistoryStore.delete(oldest);
  }
}

/** Read a script's cached step history entry, if present. */
export function readScriptStepHistory(key: string): ScriptStepHistory | undefined {
  return scriptStepHistoryStore.get(key);
}

/** Remove one or all cached step history entries; used on script deletion and test isolation. */
export function clearScriptStepHistory(key?: string): void {
  if (key === undefined) {
    scriptStepHistoryStore.clear();
    return;
  }
  scriptStepHistoryStore.delete(key);
}

/** Current count of scripts tracked in the bounded step history cache. */
export function scriptStepHistorySize(): number {
  return scriptStepHistoryStore.size;
}

/** Observe registries and extension status snapshots without coupling to refresh order. */
function subscribeRegistries(listener: () => void): () => void {
  const unsubscribeScripts = scriptRegistry.subscribe(listener);
  const unsubscribeRecipes = recipeRegistry.subscribe(listener);
  const unsubscribeRuntime = extensionRuntime.subscribe(listener);
  return () => {
    unsubscribeScripts();
    unsubscribeRecipes();
    unsubscribeRuntime();
  };
}

/** Return whether an extension owner is a verified built-in read-only package. */
function isBuiltinReadOnlyOwner(owner: string): boolean {
  if (owner === "builtin.official" || owner === WORKBENCH_TEMPLATE_OWNER) {
    return true;
  }
  return extensionRuntime
    .list()
    .some((entry) => entry.manifest.id === owner && entry.verifiedBuiltin);
}

/** Deep-clone declarative steps when forking a built-in script into the user library. */
function cloneScriptSteps(steps: readonly ExtensionScriptStep[]): readonly ExtensionScriptStep[] {
  try {
    return structuredClone(steps);
  } catch {
    return JSON.parse(JSON.stringify(steps)) as readonly ExtensionScriptStep[];
  }
}

/** Localized extension name, falling back to the owner id. */
function sourceName(script: ExtensionScriptSnapshot): string {
  return (
    resolveExtensionText(script.owner, script.manifest.translations, { key: "name" }) ||
    script.manifest.name ||
    script.owner
  );
}

/** Match persisted run history entries belonging to the active workbench script. */
function matchingRunHistory(
  entries: readonly ScriptRunEntry[],
  item: ScriptWorkbenchItem,
): readonly ScriptRunEntry[] {
  const owner = item.selection.owner;
  const fullId = item.selection.scriptId;
  const localId = item.script ? localScriptId(item.script) : fullId;
  return entries
    .filter(
      (entry) => entry.owner === owner && (entry.scriptId === fullId || entry.scriptId === localId),
    )
    .slice(0, 5);
}

/** Run one registered script, including its existing parameter dialog contract and active draft override. */
function ScriptRunButton({
  script,
  draftSteps,
  className = "redux-script-workbench-run",
}: {
  script: ExtensionScriptSnapshot;
  draftSteps?: readonly ExtensionScriptStep[];
  className?: string;
}) {
  const { t, tRaw } = useTranslation();
  return (
    <IconButton
      className={className}
      icon="playbackPlay"
      size="md"
      variant="ghost"
      label={t("workspace.scripts.run")}
      onClick={(event) => {
        event.stopPropagation();
        void runRegisteredScript({
          script,
          title: t("workspace.scripts.parameters.title", { script: tRaw(script.label) }),
          ...(draftSteps ? { programOverrideSteps: draftSteps } : {}),
        });
      }}
    />
  );
}

/** One selectable script row in the narrow sidebar list with a dedicated quick-run action. */
function ScriptRow({
  item,
  selected,
  onSelect,
  onRun,
}: {
  item: ScriptWorkbenchItem;
  selected: boolean;
  onSelect(): void;
  onRun(): void;
}) {
  const { t } = useTranslation();
  const canRun = Boolean(item.script || item.steps);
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
      <div className="redux-script-package-row-main">
        <strong className="line-list-name">{item.label}</strong>
        {item.readOnly && (
          <span className="redux-script-builtin-badge">
            {t("workspace.scripts.studio.builtin.badge")}
          </span>
        )}
      </div>
      {canRun && (
        <IconButton
          icon="playbackPlay"
          size="small"
          variant="ghost"
          className="redux-script-package-run"
          data-script-row-run="true"
          label={t("workspace.scripts.run")}
          onClick={(event) => {
            event.stopPropagation();
            onRun();
          }}
        />
      )}
    </ListRow>
  );
}

/** Shows the wide flow canvas and collapsible bottom diagnostics/preview/history/source drawer. */
function ScriptDetails({
  item,
  projection,
  baseSteps,
  language,
  validObjectIds,
  chartLines,
  readOnly,
  actionHost,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onDirtyChange,
  onChange,
}: {
  item: ScriptWorkbenchItem;
  projection: ScriptProjection;
  baseSteps?: readonly ExtensionScriptStep[];
  language: string;
  validObjectIds: ReadonlySet<ChartObjectId>;
  chartLines: readonly ChartLineDescriptor[];
  readOnly: boolean;
  actionHost: HTMLElement | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
  onDirtyChange(dirty: boolean): void;
  onChange(steps: readonly ExtensionScriptStep[]): void;
}) {
  const { t, tRaw } = useTranslation();
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [sourceExpanded, setSourceExpanded] = useState(false);
  const [editorDiagnostics, setEditorDiagnostics] = useState<{
    readonly steps: readonly ExtensionScriptStep[] | undefined;
    readonly items: readonly FormattedScriptDiagnostic[];
  } | null>(null);
  const [previewState, setPreviewState] = useState<PlanPreviewState>({
    kind: "idle",
    steps: baseSteps,
  });
  const [previewBusy, setPreviewBusy] = useState(false);
  const allRunHistory = useSyncExternalStore(
    subscribeScriptRunHistory,
    scriptRunEntries,
    scriptRunEntries,
  );
  const parameterSchema = item.parameters ?? item.script?.parameters;
  const compiled = useMemo(
    () =>
      baseSteps
        ? compileEditorSteps(baseSteps, compileEnvironmentForEditor(parameterSchema))
        : undefined,
    [baseSteps, parameterSchema],
  );
  const formattedDiagnostics =
    editorDiagnostics && editorDiagnostics.steps === baseSteps
      ? editorDiagnostics.items
      : (compiled?.formattedDiagnostics ?? []);
  const activePreview =
    previewState.steps === baseSteps ? previewState : { kind: "idle" as const, steps: baseSteps };
  const recentRuns = useMemo(() => matchingRunHistory(allRunHistory, item), [allRunHistory, item]);

  const editable = baseSteps !== undefined && canEditScriptSteps(baseSteps);
  const hasSource = Boolean(projection.source);

  const runPlanPreview = async () => {
    if (!baseSteps || previewBusy) {
      return;
    }
    const session = getSelectionSession();
    if (!session) {
      setPreviewState({
        kind: "error",
        steps: baseSteps,
        message: t("workspace.scripts.studio.preview.error", {
          reason: formatRuntimeFailure("Editor runtime is unavailable", "unavailable"),
        }),
      });
      return;
    }
    setPreviewBusy(true);
    try {
      let resolvedParams: Readonly<Record<string, string | number | boolean | readonly number[]>> =
        {};
      const schema = parameterSchema;
      if (schema && Object.keys(schema.parameters).length > 0) {
        const owner = item.script?.owner ?? item.selection.owner;
        const scriptId = item.script ? localScriptId(item.script) : item.selection.scriptId;
        const translations = item.script?.manifest.translations;
        const collected = await requestParameterValues({
          owner,
          scriptId,
          schema,
          translations,
          initialValues: rememberedOrDefaultParameterValues(owner, scriptId, schema),
          title: t("workspace.scripts.parameters.title", { script: item.label }),
        });
        if (!collected) {
          return;
        }
        const resolved = resolveParameterValues(schema, collected, {
          lineCount: (session.chart.judgeLineList ?? []).length,
        });
        if (!resolved.ok) {
          const first = resolved.issues[0];
          const reason = first
            ? resolveExtensionText(owner, translations, first.message)
            : t("workspace.scripts.studio.expression.invalidValue");
          setPreviewState({
            kind: "error",
            steps: baseSteps,
            message: t("workspace.scripts.studio.preview.error", { reason }),
          });
          return;
        }
        resolvedParams = resolved.values;
      }
      const beforeChart = session.chart;
      const program = programFromSteps(baseSteps);
      const planned = executeProgram(
        session,
        {
          name: item.label,
          source: program.source,
          statements: program.statements,
        },
        compileEnvironmentForEditor(schema),
        { params: resolvedParams },
      );
      if (!planned.ok) {
        setPreviewState({
          kind: "error",
          steps: baseSteps,
          message: t("workspace.scripts.studio.preview.error", {
            reason: formatRuntimeFailure(planned.reason, planned.code),
          }),
        });
        return;
      }
      setPreviewState({
        kind: "ready",
        steps: baseSteps,
        summary: summarizeRuntimePlan(beforeChart, planned.plan),
      });
    } finally {
      setPreviewBusy(false);
    }
  };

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
                  readOnly={readOnly}
                  validObjectIds={validObjectIds}
                  parameters={parameterSchema}
                  chartLines={chartLines}
                  actionHost={actionHost}
                  canUndo={canUndo}
                  canRedo={canRedo}
                  onUndo={onUndo}
                  onRedo={onRedo}
                  onDirtyChange={onDirtyChange}
                  onDiagnosticsChange={(items) =>
                    setEditorDiagnostics((previous) =>
                      previous && previous.steps === baseSteps && previous.items === items
                        ? previous
                        : { steps: baseSteps, items },
                    )
                  }
                  onChange={(next) => {
                    if (!readOnly) {
                      onChange(next);
                    }
                  }}
                />
              </div>
            </section>
          </div>
        ) : (
          <div className="redux-script-workbench-code-fallback">
            <p className="redux-script-workbench-no-source">
              {t("workspace.scripts.studio.noBlocks")}
            </p>
            {projection.status === "partial" && (
              <p className="redux-script-workbench-warning">
                {t("workspace.scripts.studio.partial")}
              </p>
            )}
            {projection.status === "builtin-code" && (
              <p className="redux-script-workbench-warning">
                {t("workspace.scripts.studio.builtinCode")}
              </p>
            )}
            {projection.source ? (
              <pre className="redux-script-workbench-source">
                <code>{projection.source}</code>
              </pre>
            ) : (
              <p className="redux-script-workbench-no-source">
                {t("workspace.scripts.studio.noSource")}
              </p>
            )}
          </div>
        )}
      </section>

      {(baseSteps !== undefined || hasSource) && (
        <div className="redux-script-workbench-insights" data-script-insights-drawer="true">
          <div className="redux-script-workbench-insights-bar">
            {baseSteps !== undefined && (
              <Button
                type="button"
                size="sm"
                variant="plain"
                className={`redux-script-diagnostics-toggle${formattedDiagnostics.length > 0 ? " has-issues" : ""}`}
                aria-expanded={diagnosticsExpanded}
                onClick={() => setDiagnosticsExpanded((open) => !open)}
              >
                <Icon name={diagnosticsExpanded ? "chevronDown" : "chevronRight"} size={14} />
                <span>{t("workspace.scripts.studio.diagnostics.title")}</span>
                <span
                  className="redux-script-status-pill"
                  data-has-issues={formattedDiagnostics.length > 0}
                >
                  {formattedDiagnostics.length > 0
                    ? t("workspace.scripts.studio.diagnostics.summary", {
                        count: formattedDiagnostics.length,
                      })
                    : t("workspace.scripts.studio.diagnostics.none")}
                </span>
              </Button>
            )}
            <div className="redux-script-workbench-insights-actions">
              {baseSteps !== undefined && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outlined"
                    disabled={previewBusy || formattedDiagnostics.length > 0}
                    data-script-preview-plan="true"
                    onClick={() => void runPlanPreview()}
                  >
                    <Icon name="preview" size={14} />
                    <span>{t("workspace.scripts.studio.preview.runPreview")}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="plain"
                    aria-expanded={historyExpanded}
                    onClick={() => setHistoryExpanded((open) => !open)}
                  >
                    <Icon name={historyExpanded ? "chevronDown" : "chevronRight"} size={14} />
                    <span>{t("workspace.scripts.studio.history.title")}</span>
                    {recentRuns.length > 0 && (
                      <span className="redux-script-status-pill">{recentRuns.length}</span>
                    )}
                  </Button>
                </>
              )}
              {editable && hasSource && (
                <Button
                  type="button"
                  size="sm"
                  variant="plain"
                  aria-expanded={sourceExpanded}
                  onClick={() => setSourceExpanded((open) => !open)}
                >
                  <Icon name={sourceExpanded ? "chevronDown" : "chevronRight"} size={14} />
                  <span>{t("workspace.scripts.studio.sourceToggle")}</span>
                </Button>
              )}
            </div>
          </div>

          {diagnosticsExpanded && baseSteps !== undefined && (
            <div
              className="redux-script-diagnostics-panel"
              role="region"
              aria-label={t("workspace.scripts.studio.diagnostics.title")}
            >
              {formattedDiagnostics.length === 0 ? (
                <p className="redux-script-workbench-no-source">
                  {t("workspace.scripts.studio.diagnostics.none")}
                </p>
              ) : (
                <ul className="redux-script-diagnostics-list">
                  {formattedDiagnostics.map((entry, index) => (
                    <li
                      className="redux-script-diagnostics-item"
                      key={`${entry.code}:${entry.location.stepId}:${entry.location.expressionKey}:${index}`}
                    >
                      <span className="redux-script-diagnostics-location" translate="no">
                        {entry.location.stepId || "root"}
                        {entry.location.expressionKey ? `.${entry.location.expressionKey}` : ""}
                      </span>
                      <span className="redux-script-diagnostics-message">{entry.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activePreview.kind === "error" && (
            <InlineAlert tone="danger">{activePreview.message}</InlineAlert>
          )}
          {activePreview.kind === "ready" && (
            <InlineAlert
              tone={activePreview.summary.changed ? "info" : "success"}
              role="status"
              title={t("workspace.scripts.studio.preview.title")}
              action={
                <IconButton
                  icon="close"
                  size="small"
                  variant="plain"
                  label={t("workspace.scripts.studio.preview.cancel")}
                  onClick={() => setPreviewState({ kind: "idle", steps: baseSteps })}
                />
              }
            >
              {activePreview.summary.changed ? (
                <div className="redux-script-plan-preview-stats">
                  <span>
                    {t("workspace.scripts.studio.preview.linesDelta", {
                      added: activePreview.summary.lines.added,
                      updated: activePreview.summary.lines.updated,
                      deleted: activePreview.summary.lines.deleted,
                    })}
                  </span>
                  <span>
                    {t("workspace.scripts.studio.preview.notesDelta", {
                      added: activePreview.summary.notes.added,
                      updated: activePreview.summary.notes.updated,
                      deleted: activePreview.summary.notes.deleted,
                    })}
                  </span>
                  <span>
                    {t("workspace.scripts.studio.preview.eventsDelta", {
                      added: activePreview.summary.events.added,
                      updated: activePreview.summary.events.updated,
                      deleted: activePreview.summary.events.deleted,
                    })}
                  </span>
                  <span>
                    {t("workspace.scripts.studio.history.affected", {
                      count: activePreview.summary.affectedCount,
                    })}
                  </span>
                </div>
              ) : (
                <span>{t("workspace.scripts.studio.preview.unchanged")}</span>
              )}
            </InlineAlert>
          )}

          {historyExpanded && (
            <div
              className="redux-script-history-panel"
              role="region"
              aria-label={t("workspace.scripts.studio.history.title")}
            >
              {recentRuns.length === 0 ? (
                <p className="redux-script-workbench-no-source">
                  {t("workspace.scripts.studio.history.empty")}
                </p>
              ) : (
                <ul className="redux-script-history-list">
                  {recentRuns.map((entry, index) => (
                    <li className="redux-script-history-item" key={`${entry.at}-${index}`}>
                      <div className="redux-script-history-meta">
                        <span className="redux-script-status-pill" data-status={entry.status}>
                          {tRaw(`workspace.scripts.studio.history.status.${entry.status}`)}
                        </span>
                        <span>
                          {t("workspace.scripts.studio.history.affected", {
                            count: entry.affectedCount,
                          })}
                        </span>
                        {entry.durationMs !== undefined && (
                          <span>
                            {t("workspace.scripts.studio.history.duration", {
                              ms: Math.max(0, Math.round(entry.durationMs)),
                            })}
                          </span>
                        )}
                      </div>
                      {entry.status === "failed" && entry.error && (
                        <p className="redux-script-history-error">
                          {formatRuntimeFailure(entry.error, entry.diagnosticCode)}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {editable && sourceExpanded && projection.source && (
            <section
              className="redux-script-workbench-source-section"
              aria-label={t("workspace.scripts.studio.source")}
            >
              <pre className="redux-script-workbench-source">
                <code>{projection.source}</code>
              </pre>
            </section>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * The script workbench: a clean narrow script list that auto-expands into a
 * full-workspace secondary page whenever a script is opened for editing.
 */
export function ScriptStudioPanel() {
  const { t, tRaw, language } = useTranslation();
  const runtime = useEditorRuntime();
  const activeWorkspaceModeId = useActiveWorkspaceModeId();
  const chart = useGlobalChart();
  const library = useSyncExternalStore(
    subscribeScriptLibrary,
    readScriptLibrary,
    readScriptLibrary,
  );
  const storageStatus = useSyncExternalStore(
    subscribeScriptLibrary,
    getScriptLibraryStorageStatus,
    getScriptLibraryStorageStatus,
  );
  const [storageFailed, setStorageFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [actionHost, setActionHost] = useState<HTMLDivElement | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(() =>
    consumePendingScriptWorkbenchNavigation(),
  );
  const [editorDirty, setEditorDirty] = useState(false);
  const [backConfirmOpen, setBackConfirmOpen] = useState(false);
  const [prompt, setPrompt] = useState<"script" | "folder" | "rename" | "delete" | null>(null);
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [, setHistoryRevision] = useState(0);
  const previousModeRef = useRef(getWorkspaceModeState().id);
  const editorDirtyRef = useRef(false);
  const selectedKeyRef = useRef<string | null>(selectedKey);
  const secondaryPageRef = useRef<HTMLDivElement | null>(null);
  const pendingLeaveActionRef = useRef<(() => void) | null>(null);
  const applePlatform = isApplePlatform();
  const shortcutViews = useShortcuts();
  const quickRunPrimaryBinding = useMemo(
    () =>
      shortcutViews.find((view) => view.id === QUICK_RUN_ACTIVE_SCRIPT_SHORTCUT_ID)?.bindings[0] ??
      shortcutRegistry.primaryOf(QUICK_RUN_ACTIVE_SCRIPT_SHORTCUT_ID),
    [shortcutViews],
  );

  // Hydrate persisted workbench scripts (SQLite / IndexedDB) and keep bindings synced.
  useWorkbenchProjectHydration();
  useEffect(() => {
    installWorkbenchLocalBindings();
  }, []);

  const updateEditorDirty = useCallback((dirty: boolean) => {
    editorDirtyRef.current = dirty;
    setEditorDirty(dirty);
  }, []);

  const saveLibrary = useCallback((next: ScriptLibraryState) => {
    setStorageFailed(!writeScriptLibrary(next));
  }, []);

  useEffect(() => {
    selectedKeyRef.current = selectedKey;
  }, [selectedKey]);

  const commitOpenScriptForEditing = useCallback(
    (key: string) => {
      editorDirtyRef.current = false;
      pendingLeaveActionRef.current = null;
      selectedKeyRef.current = key;
      setEditorDirty(false);
      setBackConfirmOpen(false);
      setSelectedKey(key);
      if (runtime && runtime.ui.activeInspector.get() !== "script-workbench") {
        openInspector("script-workbench", runtime.ui.activeInspector);
      }
      expandWorkspaceMode("script-workbench", runtime);
    },
    [runtime],
  );

  const openScriptForEditing = useCallback(
    (key: string) => {
      if (selectedKeyRef.current === key) {
        if (runtime && runtime.ui.activeInspector.get() !== "script-workbench") {
          openInspector("script-workbench", runtime.ui.activeInspector);
        }
        expandWorkspaceMode("script-workbench", runtime);
        return;
      }
      if (selectedKeyRef.current !== null && editorDirtyRef.current) {
        pendingLeaveActionRef.current = () => {
          commitOpenScriptForEditing(key);
        };
        setBackConfirmOpen(true);
        return;
      }
      commitOpenScriptForEditing(key);
    },
    [commitOpenScriptForEditing, runtime],
  );

  const exitSecondaryEditor = useCallback(() => {
    editorDirtyRef.current = false;
    selectedKeyRef.current = null;
    setEditorDirty(false);
    setBackConfirmOpen(false);
    setSelectedKey(null);
    const pendingLeave = pendingLeaveActionRef.current;
    pendingLeaveActionRef.current = null;
    if (pendingLeave) {
      pendingLeave();
      return;
    }
    if (getWorkspaceModeState().id === "script-workbench") {
      collapseWorkspaceMode(runtime);
    }
  }, [runtime]);

  const requestBackToList = useCallback(() => {
    if (editorDirtyRef.current || editorDirty) {
      pendingLeaveActionRef.current = null;
      setBackConfirmOpen(true);
      return;
    }
    exitSecondaryEditor();
  }, [editorDirty, exitSecondaryEditor]);

  // If the panel mounted with a queued navigation request, route and expand immediately.
  useEffect(() => {
    if (selectedKey !== null) {
      if (runtime && runtime.ui.activeInspector.get() !== "script-workbench") {
        openInspector("script-workbench", runtime.ui.activeInspector);
      }
      expandWorkspaceMode("script-workbench", runtime);
    }
    // Only run once for an initial pending selection on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen for external requests (e.g. Macro Recorder) to jump straight into a script.
  useEffect(() => {
    return subscribeScriptWorkbenchNavigation((key) => {
      openScriptForEditing(key);
    });
  }, [openScriptForEditing]);

  // Keep the narrow sidebar strictly list-only when workspace mode closes externally.
  useEffect(() => {
    previousModeRef.current = getWorkspaceModeState().id;
    return subscribeWorkspaceMode(() => {
      const nextId = getWorkspaceModeState().id;
      const wasWorkbench = previousModeRef.current === "script-workbench";
      previousModeRef.current = nextId;
      if (wasWorkbench && nextId !== "script-workbench") {
        editorDirtyRef.current = false;
        selectedKeyRef.current = null;
        pendingLeaveActionRef.current = null;
        setSelectedKey(null);
        setEditorDirty(false);
        setBackConfirmOpen(false);
      }
    });
  }, []);

  const validObjectIds = useMemo<ReadonlySet<ChartObjectId>>(
    () => (chart ? collectChartObjectIds(chart) : new Set<ChartObjectId>()),
    [chart],
  );
  const chartLines = useMemo<readonly ChartLineDescriptor[]>(
    () => (chart?.judgeLineList ?? []).map((line, index) => ({ index, name: line.Name ?? "" })),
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
  useSyncExternalStore(
    extensionRuntime.subscribe.bind(extensionRuntime),
    () => extensionRuntime.list(),
    () => extensionRuntime.list(),
  );

  const items = useMemo<readonly ScriptWorkbenchItem[]>(() => {
    const known = new Set<string>();
    const result: ScriptWorkbenchItem[] = [];
    for (const script of library.scripts) {
      const selection = { owner: WORKBENCH_LOCAL_OWNER, scriptId: script.id };
      result.push({
        selection,
        metadataKey: scriptSelectionKey(selection),
        label: script.name,
        description: script.description ?? "",
        owner:
          library.folders.find((entry) => entry.id === script.folder)?.name ??
          t("workspace.scripts.studio.library.myScripts"),
        folder: script.folder,
        steps: script.steps,
        ...(script.parameters ? { parameters: script.parameters } : {}),
        ...(script.origin ? { origin: script.origin } : {}),
        shortcutId: workbenchLocalShortcutId(script.id),
        local: true,
        readOnly: false,
      });
    }
    for (const template of BUILTIN_SCRIPT_TEMPLATES) {
      const selection = { owner: WORKBENCH_TEMPLATE_OWNER, scriptId: template.id };
      const metadataKey = scriptSelectionKey(selection);
      known.add(metadataKey);
      result.push({
        selection,
        metadataKey,
        label: t(template.labelKey as MessageKey),
        description: t(template.descriptionKey as MessageKey),
        owner: t("workspace.scripts.studio.template.group"),
        folder: "",
        steps: template.steps,
        parameters: template.parameters,
        shortcutId: workbenchTemplateShortcutId(template.id),
        templateId: template.id,
        readOnly: true,
      });
    }
    for (const script of scripts) {
      const localId = localScriptId(script);
      const selection = { owner: script.owner, scriptId: localId };
      const metadataKey = scriptSelectionKey(selection);
      const legacyMetadataKey = scriptSelectionKey({
        owner: script.owner,
        scriptId: script.scriptId,
      });
      const isBuiltin = isBuiltinReadOnlyOwner(script.owner);
      const metadata = isBuiltin
        ? undefined
        : (library.metadata?.[metadataKey] ?? library.metadata?.[legacyMetadataKey]);
      known.add(metadataKey);
      known.add(legacyMetadataKey);
      result.push({
        selection,
        metadataKey,
        label: metadata?.name ?? tRaw(script.label),
        description: script.description ? tRaw(script.description) : "",
        owner: sourceName(script),
        folder: metadata?.folder ?? "",
        script,
        steps: isBuiltin
          ? script.steps
          : (library.drafts[metadataKey] ?? library.drafts[legacyMetadataKey] ?? script.steps),
        ...(script.parameters ? { parameters: script.parameters } : {}),
        shortcutId: script.scriptId,
        readOnly: isBuiltin,
      });
    }
    for (const recipe of recipes) {
      const selection = { owner: recipe.owner, scriptId: recipe.id };
      const metadataKey = scriptSelectionKey(selection);
      const isBuiltin = isBuiltinReadOnlyOwner(recipe.owner);
      const metadata = isBuiltin ? undefined : library.metadata?.[metadataKey];
      if (known.has(scriptSelectionKey(selection))) {
        continue;
      }
      result.push({
        selection,
        metadataKey,
        label: metadata?.name ?? recipeText(recipe, recipe.label),
        description: recipeText(recipe, recipe.description),
        owner: recipe.owner,
        folder: metadata?.folder ?? "",
        steps: isBuiltin ? recipe.steps : (library.drafts[metadataKey] ?? recipe.steps),
        readOnly: isBuiltin,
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
      const key = item.folder || (item.local ? "workbench-local" : item.selection.owner);
      const entries = grouped.get(key) ?? [];
      entries.push(item);
      grouped.set(key, entries);
    }
    return [...grouped.entries()].map(([key, folderItems]) => ({
      key,
      label:
        library.folders.find((entry) => entry.id === key)?.name ?? folderItems[0]?.owner ?? key,
      items: folderItems,
    }));
  }, [items, library, query]);

  const selectedItem = items.find(
    (item) =>
      scriptSelectionKey(item.selection) === activeKey ||
      (item.script &&
        scriptSelectionKey({ owner: item.script.owner, scriptId: item.script.scriptId }) ===
          activeKey),
  );
  const selectedScript = selectedItem?.script
    ? scriptRegistry.list().find((script) => script.id === selectedItem.script?.id)
    : undefined;
  const selectedRecipe = selectedItem ? recipeRegistry.find(selectedItem.metadataKey) : null;
  const localScript = selectedItem?.local
    ? library.scripts.find((entry) => entry.id === selectedItem.selection.scriptId)
    : undefined;
  const isBuiltinReadOnly = selectedItem
    ? !selectedItem.local && isBuiltinReadOnlyOwner(selectedItem.selection.owner)
    : false;
  const baseSteps = isBuiltinReadOnly
    ? (selectedItem?.steps ?? selectedScript?.steps ?? selectedRecipe?.steps)
    : (localScript?.steps ??
      (selectedItem ? library.drafts[selectedItem.metadataKey] : undefined) ??
      selectedScript?.steps ??
      selectedRecipe?.steps);

  const runItem = useCallback(
    (item: ScriptWorkbenchItem, stepsOverride?: readonly ExtensionScriptStep[]) => {
      const effectiveSteps = stepsOverride ?? item.steps;
      if (item.script) {
        const draftOverride =
          !item.readOnly && effectiveSteps !== undefined && effectiveSteps !== item.script.steps
            ? effectiveSteps
            : undefined;
        return runRegisteredScript({
          script: item.script,
          title: t("workspace.scripts.parameters.title", { script: item.label }),
          programOverrideSteps: draftOverride,
        });
      }
      if (!effectiveSteps) {
        return Promise.resolve({ ok: false as const, reason: "Script has no executable steps" });
      }
      return runDeclarativeStepsScript({
        owner: item.selection.owner,
        scriptId: item.selection.scriptId,
        label: item.label,
        steps: effectiveSteps,
        ...(item.parameters ? { parameters: item.parameters } : {}),
        ...(item.origin ? { origin: item.origin } : {}),
      });
    },
    [t],
  );

  // Publish the currently opened script to the global `workspace.scripts.quickRunActive`
  // tracker so `Ctrl+Shift+Enter` runs the live draft both here and on the main chart.
  // Leaving back to the narrow list intentionally retains the most recently edited target.
  useEffect(() => {
    if (!selectedItem) {
      return;
    }
    const targetKey = selectedItem.metadataKey;
    const targetLabel = selectedItem.label;
    const effectiveSteps = baseSteps;
    if (selectedItem.script) {
      const draftSteps =
        !isBuiltinReadOnly &&
        effectiveSteps !== undefined &&
        effectiveSteps !== selectedItem.script.steps
          ? effectiveSteps
          : undefined;
      setActiveWorkbenchScript({
        key: targetKey,
        label: targetLabel,
        shortcutId: selectedItem.shortcutId,
        readOnly: isBuiltinReadOnly,
        registryKey: selectedItem.script.id,
        ...(draftSteps
          ? {
              run: () =>
                runRegisteredScript({
                  script: selectedItem.script!,
                  title: t("workspace.scripts.parameters.title", { script: targetLabel }),
                  programOverrideSteps: draftSteps,
                  notifyOnError: false,
                }),
            }
          : {}),
      });
      return;
    }
    if (effectiveSteps !== undefined) {
      setActiveWorkbenchScript({
        key: targetKey,
        label: targetLabel,
        shortcutId: selectedItem.shortcutId,
        readOnly: isBuiltinReadOnly,
        run: () =>
          runDeclarativeStepsScript({
            owner: selectedItem.selection.owner,
            scriptId: selectedItem.selection.scriptId,
            label: targetLabel,
            steps: effectiveSteps,
            ...(selectedItem.parameters ? { parameters: selectedItem.parameters } : {}),
            ...(selectedItem.origin ? { origin: selectedItem.origin } : {}),
            notifyOnError: false,
          }),
      });
    }
  }, [baseSteps, isBuiltinReadOnly, selectedItem, t]);

  // Guard Inspector collapse/close actions while a step editor card has unapplied changes.
  useEffect(() => {
    if (!selectedItem) {
      return undefined;
    }
    return registerWorkspaceModeLeaveGuard("script-workbench", (proceed) => {
      if (editorDirtyRef.current) {
        pendingLeaveActionRef.current = proceed;
        setBackConfirmOpen(true);
        return false;
      }
      return true;
    });
  }, [selectedItem]);

  // Move focus into the secondary page when it opens so keys never leak to the main chart
  // after the narrow list row unmounts and resets focus to document.body.
  useEffect(() => {
    if (!selectedItem || prompt !== null || backConfirmOpen) {
      return;
    }
    const page = secondaryPageRef.current;
    if (!page || typeof document === "undefined") {
      return;
    }
    if (!page.contains(document.activeElement)) {
      page.focus({ preventScroll: true });
    }
  }, [backConfirmOpen, prompt, selectedItem]);

  // Plain Escape inside the secondary page returns to the narrow list (respecting unsaved edits).
  useEffect(() => {
    if (!selectedItem || prompt !== null || backConfirmOpen) {
      return undefined;
    }
    return registerEscapeHandler(() => {
      requestBackToList();
      return true;
    });
  }, [backConfirmOpen, prompt, requestBackToList, selectedItem]);

  const canonicalKey = selectedItem?.metadataKey ?? activeKey;
  const saveScriptSteps = (next: readonly ExtensionScriptStep[]) => {
    if (!canonicalKey || isBuiltinReadOnly) {
      return;
    }
    saveLibrary(
      localScript
        ? {
            ...library,
            scripts: library.scripts.map((entry) =>
              entry.id === localScript.id ? { ...entry, steps: next } : entry,
            ),
          }
        : { ...library, drafts: { ...library.drafts, [canonicalKey]: next } },
    );
  };
  const editHistory = canonicalKey ? readScriptStepHistory(canonicalKey) : undefined;
  const commitScriptSteps = (next: readonly ExtensionScriptStep[]) => {
    if (!canonicalKey || !baseSteps || isBuiltinReadOnly) {
      return;
    }
    const history = editHistory ?? { undo: [], redo: [] };
    const nextHistory: ScriptStepHistory = {
      undo: [...history.undo, baseSteps],
      redo: [],
    };
    saveScriptSteps(next);
    writeScriptStepHistory(canonicalKey, nextHistory);
    setHistoryRevision((revision) => revision + 1);
  };
  const undoScriptSteps = () => {
    if (
      !canonicalKey ||
      !baseSteps ||
      isBuiltinReadOnly ||
      !editHistory ||
      editHistory.undo.length === 0
    ) {
      return;
    }
    const previous = editHistory.undo.at(-1);
    if (!previous) {
      return;
    }
    const nextHistory: ScriptStepHistory = {
      undo: editHistory.undo.slice(0, -1),
      redo: [...editHistory.redo, baseSteps],
    };
    saveScriptSteps(previous);
    writeScriptStepHistory(canonicalKey, nextHistory);
    setHistoryRevision((revision) => revision + 1);
  };
  const redoScriptSteps = () => {
    if (
      !canonicalKey ||
      !baseSteps ||
      isBuiltinReadOnly ||
      !editHistory ||
      editHistory.redo.length === 0
    ) {
      return;
    }
    const next = editHistory.redo.at(-1);
    if (!next) {
      return;
    }
    const nextHistory: ScriptStepHistory = {
      undo: [...editHistory.undo, baseSteps],
      redo: editHistory.redo.slice(0, -1),
    };
    saveScriptSteps(next);
    writeScriptStepHistory(canonicalKey, nextHistory);
    setHistoryRevision((revision) => revision + 1);
  };
  const forkSelectedScript = () => {
    if (!selectedItem || !baseSteps) {
      return;
    }
    const id = crypto.randomUUID();
    const forkedName = t("workspace.scripts.studio.builtin.forkSuffix", {
      name: selectedItem.label,
    });
    const forkedTemplate = selectedItem.templateId
      ? createForkableScriptTemplate(selectedItem.templateId)
      : undefined;
    const clonedSteps = forkedTemplate ? forkedTemplate.steps : cloneScriptSteps(baseSteps);
    const clonedParameters = forkedTemplate?.parameters
      ? forkedTemplate.parameters
      : selectedItem.parameters
        ? structuredClone(selectedItem.parameters)
        : undefined;
    saveLibrary({
      ...library,
      scripts: [
        ...library.scripts,
        {
          id,
          name: forkedName,
          folder: "",
          steps: clonedSteps,
          ...(clonedParameters ? { parameters: clonedParameters } : {}),
        },
      ],
    });
    openScriptForEditing(scriptSelectionKey({ owner: WORKBENCH_LOCAL_OWNER, scriptId: id }));
  };
  const updateScriptTrigger = (scriptKey: string, triggers: readonly ScriptTriggerDefinition[]) => {
    const nextTriggers = { ...(library.triggers ?? {}) };
    if (triggers.length === 0) {
      delete nextTriggers[scriptKey];
    } else {
      nextTriggers[scriptKey] = triggers;
    }
    saveLibrary({ ...library, triggers: nextTriggers });
  };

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

  const canDeleteSelected = Boolean(localScript && localScript.name.trim().length > 0);
  const modalOpen = prompt !== null && (prompt !== "delete" || canDeleteSelected);
  const applyPrompt = () => {
    const value = name.trim();
    if (prompt === "delete") {
      if (canDeleteSelected && localScript) {
        const deletedKey = scriptSelectionKey({
          owner: WORKBENCH_LOCAL_OWNER,
          scriptId: localScript.id,
        });
        saveLibrary({
          ...library,
          scripts: library.scripts.filter((entry) => entry.id !== localScript.id),
        });
        clearScriptStepHistory(deletedKey);
        clearActiveWorkbenchScript(deletedKey);
        exitSecondaryEditor();
      }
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
      openScriptForEditing(scriptSelectionKey({ owner: WORKBENCH_LOCAL_OWNER, scriptId: id }));
    } else if (prompt === "rename" && selectedItem && !isBuiltinReadOnly) {
      if (localScript) {
        saveLibrary({
          ...library,
          scripts: library.scripts.map((entry) =>
            entry.id === localScript.id ? { ...entry, name: value, folder } : entry,
          ),
        });
      } else {
        saveLibrary({
          ...library,
          metadata: {
            ...library.metadata,
            [selectedItem.metadataKey]: { name: value, folder },
          },
        });
      }
    }
    setPrompt(null);
  };

  const scriptListSection = (
    <section
      className="redux-script-workbench-list redux-script-library-list"
      aria-label={t("workspace.scripts.studio.title")}
    >
      {items.length > 0 && (
        <div className="redux-script-library-toolbar">
          <SearchField
            value={query}
            onChange={setQuery}
            label={t("workspace.scripts.studio.searchPlaceholder")}
            placeholder={t("workspace.scripts.studio.searchPlaceholder")}
          />
        </div>
      )}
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
                      onSelect={() => openScriptForEditing(key)}
                      onRun={() => runItem(item)}
                    />
                  );
                })}
              </TreeFolder>
            );
          })}
        </div>
      ) : items.length > 0 && query.trim().length > 0 ? (
        <EmptyState
          icon="search"
          title={t("workspace.scripts.studio.noMatch")}
          description={t("workspace.scripts.studio.searchPlaceholder")}
        />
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
            setFolder("");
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
  );

  const isExpandedListBrowser = !selectedItem && activeWorkspaceModeId === "script-workbench";
  const canRunSelected = Boolean(selectedItem && (selectedScript || baseSteps !== undefined));

  return (
    <div
      className={`redux-script-workbench${selectedItem ? " is-secondary-page" : isExpandedListBrowser ? " is-expanded-browser" : " is-compact-list"}`}
      data-script-workbench-view={selectedItem ? "editor" : "list"}
    >
      {selectedItem && projection ? (
        <div
          ref={secondaryPageRef}
          className="redux-script-secondary-page"
          data-redux-local-shortcuts="true"
          tabIndex={-1}
        >
          <header className="redux-script-secondary-header redux-script-library-detail-heading">
            <div className="redux-script-secondary-header-main">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="redux-script-library-back"
                data-script-back="true"
                onClick={requestBackToList}
              >
                <Icon name="chevronLeft" size={14} />
                <span>{t("workspace.scripts.studio.library.back")}</span>
              </Button>
              <span className="redux-script-library-name-group">
                <strong className="redux-script-library-name">{selectedItem.label}</strong>
                {isBuiltinReadOnly ? (
                  <span className="redux-script-builtin-badge">
                    {t("workspace.scripts.studio.builtin.badge")}
                  </span>
                ) : (
                  <IconButton
                    icon="pencil"
                    size="small"
                    variant="plain"
                    className="redux-script-library-edit"
                    label={t("workspace.scripts.studio.library.rename")}
                    onClick={() => {
                      setName(selectedItem.label);
                      setFolder(selectedItem.folder);
                      setPrompt("rename");
                    }}
                  />
                )}
              </span>
            </div>

            <div className="redux-script-secondary-header-actions">
              {selectedItem.shortcutId && (
                <div className="redux-script-shortcut-slot" data-script-shortcut-slot="true">
                  <ShortcutBindingControl
                    key={`shortcut:${selectedItem.shortcutId}`}
                    shortcutId={selectedItem.shortcutId}
                    fallbackLabel={selectedItem.label}
                    compact
                    emptyLabel={t("workspace.scripts.studio.shortcut.bind")}
                  />
                </div>
              )}
              <ScriptTriggerConfigControl
                key={`trigger:${selectedItem.metadataKey}`}
                scriptKey={selectedItem.metadataKey}
                triggers={library.triggers?.[selectedItem.metadataKey] ?? selectedScript?.triggers}
                onChange={(nextTriggers) =>
                  updateScriptTrigger(selectedItem.metadataKey, nextTriggers)
                }
              />
              {canRunSelected && (
                <Button
                  type="button"
                  size="sm"
                  variant="solid"
                  className="redux-script-quick-run"
                  data-script-quick-run="true"
                  data-tip-title={t("workspace.scripts.studio.quickRunHint")}
                  onClick={() => void runActiveWorkbenchScript()}
                >
                  <Icon name="playbackPlay" size={14} />
                  <span>{t("workspace.scripts.studio.quickRun")}</span>
                  {quickRunPrimaryBinding ? (
                    <span className="redux-script-quick-run-kbd">
                      <KbdParts stroke={shortcutStroke(quickRunPrimaryBinding)} />
                    </span>
                  ) : (
                    <Kbd
                      className="redux-script-quick-run-kbd"
                      ctrl={!applePlatform}
                      meta={applePlatform}
                      shift
                      keys={[{ label: "Enter" }]}
                    />
                  )}
                </Button>
              )}
              {isBuiltinReadOnly && baseSteps !== undefined && (
                <Button
                  type="button"
                  size="sm"
                  variant="outlined"
                  data-script-fork="true"
                  onClick={forkSelectedScript}
                >
                  <Icon name="copy" size={14} />
                  <span>{t("workspace.scripts.studio.builtin.fork")}</span>
                </Button>
              )}
            </div>
          </header>

          <div className="redux-script-secondary-body">
            {!isBuiltinReadOnly && (
              <aside
                className="redux-script-secondary-palette"
                aria-label={t("workspace.scripts.studio.library.actions")}
              >
                <div className="redux-script-action-host" ref={setActionHost} />
              </aside>
            )}

            <div className="redux-script-secondary-stage">
              {isBuiltinReadOnly && (
                <div className="redux-script-workbench-readonly-bar">
                  <InlineAlert
                    tone="info"
                    role="status"
                    title={t("workspace.scripts.studio.builtin.badge")}
                  >
                    {t("workspace.scripts.studio.builtin.readOnlyHint")}
                  </InlineAlert>
                </div>
              )}
              <ScriptDetails
                key={activeKey ?? "empty"}
                item={selectedItem}
                projection={projection}
                baseSteps={baseSteps}
                language={language}
                validObjectIds={validObjectIds}
                chartLines={chartLines}
                readOnly={isBuiltinReadOnly}
                actionHost={isBuiltinReadOnly ? null : actionHost}
                canUndo={!isBuiltinReadOnly && Boolean(editHistory?.undo.length)}
                canRedo={!isBuiltinReadOnly && Boolean(editHistory?.redo.length)}
                onUndo={undoScriptSteps}
                onRedo={redoScriptSteps}
                onDirtyChange={updateEditorDirty}
                onChange={commitScriptSteps}
              />
            </div>
          </div>
        </div>
      ) : isExpandedListBrowser ? (
        <div className="redux-script-workbench-browser">
          <div className="redux-script-workbench-browser-list">{scriptListSection}</div>
          <div className="redux-script-workbench-browser-empty">
            <EmptyState
              icon="select"
              title={t("workspace.scripts.studio.selectTitle")}
              description={t("workspace.scripts.studio.select")}
              actions={
                <Button
                  type="button"
                  variant="solid"
                  onClick={() => {
                    setName("");
                    setFolder("");
                    setPrompt("script");
                  }}
                >
                  <Icon name="plus" size={14} />
                  <span>{t("workspace.scripts.studio.library.newScript")}</span>
                </Button>
              }
            />
          </div>
        </div>
      ) : (
        scriptListSection
      )}

      <WorkbenchStorageAlerts storageFailed={storageFailed} storageStatus={storageStatus} />

      <Modal
        open={backConfirmOpen}
        role="alertdialog"
        label={t("workspace.scripts.studio.unsaved.title")}
        description={t("workspace.scripts.studio.unsaved.body")}
        onClose={() => {
          pendingLeaveActionRef.current = null;
          setBackConfirmOpen(false);
        }}
        actions={
          <>
            <Button
              type="button"
              variant="outlined"
              onClick={() => {
                pendingLeaveActionRef.current = null;
                setBackConfirmOpen(false);
              }}
            >
              {t("workspace.scripts.studio.unsaved.keep")}
            </Button>
            <Button
              type="button"
              variant="danger"
              data-script-back-discard="true"
              onClick={exitSecondaryEditor}
            >
              {t("workspace.scripts.studio.unsaved.discard")}
            </Button>
          </>
        }
      />

      <Modal
        open={modalOpen}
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
            {prompt === "rename" && canDeleteSelected && (
              <Button variant="danger" className="urgent" onClick={() => setPrompt("delete")}>
                {t("workspace.scripts.studio.library.delete")}
              </Button>
            )}
            <Button variant="outlined" onClick={() => setPrompt(null)}>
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
        {prompt === "delete" && canDeleteSelected && localScript ? (
          <p>{t("workspace.scripts.studio.library.confirmDelete", { name: localScript.name })}</p>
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
  useWorkbenchProjectHydration();
  const library = useSyncExternalStore(
    subscribeScriptLibrary,
    readScriptLibrary,
    readScriptLibrary,
  );
  const storageStatus = useSyncExternalStore(
    subscribeScriptLibrary,
    getScriptLibraryStorageStatus,
    getScriptLibraryStorageStatus,
  );
  const scripts = useSyncExternalStore(
    scriptRegistry.subscribe,
    scriptRegistry.listRecentFirst,
    scriptRegistry.listRecentFirst,
  );
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleLocalScripts = library.scripts.filter((script) =>
    `${script.name} ${script.description ?? ""}`.toLocaleLowerCase().includes(normalizedQuery),
  );
  const visibleScripts = scripts.filter((script) => {
    const label = tRaw(script.label);
    const description = script.description ? tRaw(script.description) : "";
    return `${label} ${description}`.toLocaleLowerCase().includes(normalizedQuery);
  });
  const totalCount = library.scripts.length + scripts.length;
  const visibleCount = visibleLocalScripts.length + visibleScripts.length;
  return (
    <section className="redux-scripts-panel">
      <WorkbenchStorageAlerts storageFailed={false} storageStatus={storageStatus} />
      {totalCount > 0 && (
        <div className="redux-script-toolbar">
          <SearchField
            className="redux-script-studio-search"
            value={query}
            placeholder={t("workspace.scripts.studio.searchPlaceholder")}
            label={t("workspace.scripts.studio.searchPlaceholder")}
            onChange={setQuery}
          />
        </div>
      )}
      {visibleCount > 0 ? (
        <div className="redux-script-list">
          {visibleLocalScripts.map((script) => {
            const folderName =
              library.folders.find((entry) => entry.id === script.folder)?.name ??
              t("workspace.scripts.studio.library.myScripts");
            return (
              <ListRow
                as="div"
                className="redux-script-row"
                key={`${WORKBENCH_LOCAL_OWNER}:${script.id}`}
              >
                <div className="redux-script-main">
                  <strong className="redux-script-title">{script.name}</strong>
                  <small className="redux-script-source">
                    {t("workspace.scripts.source", { source: folderName })}
                  </small>
                </div>
                <IconButton
                  className="redux-script-run"
                  icon="playbackPlay"
                  size="md"
                  variant="ghost"
                  label={t("workspace.scripts.run")}
                  onClick={(event) => {
                    event.stopPropagation();
                    void runDeclarativeStepsScript({
                      owner: WORKBENCH_LOCAL_OWNER,
                      scriptId: script.id,
                      label: script.name,
                      steps: script.steps,
                      ...(script.parameters ? { parameters: script.parameters } : {}),
                      ...(script.origin ? { origin: script.origin } : {}),
                    });
                  }}
                />
              </ListRow>
            );
          })}
          {visibleScripts.map((script) => {
            const localId = localScriptId(script);
            const metadataKey = scriptSelectionKey({ owner: script.owner, scriptId: localId });
            const legacyKey = scriptSelectionKey({
              owner: script.owner,
              scriptId: script.scriptId,
            });
            const draftSteps = isBuiltinReadOnlyOwner(script.owner)
              ? undefined
              : (library.drafts[metadataKey] ?? library.drafts[legacyKey]);
            return (
              <ListRow as="div" className="redux-script-row" key={script.id}>
                <div className="redux-script-main">
                  <strong className="redux-script-title">{tRaw(script.label)}</strong>
                  <small className="redux-script-source">
                    {t("workspace.scripts.source", { source: sourceName(script) })}
                  </small>
                </div>
                <ScriptRunButton
                  script={script}
                  draftSteps={draftSteps}
                  className="redux-script-run"
                />
              </ListRow>
            );
          })}
        </div>
      ) : (
        <div className="redux-scripts-empty">
          {totalCount === 0 ? (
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
