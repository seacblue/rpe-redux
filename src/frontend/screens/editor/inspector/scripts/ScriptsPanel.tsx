/** Renders the runnable script list and the separate inspection workbench. */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Modal } from "../../../../../design/components/modal/Modal.tsx";
import {
  getScriptLibraryStorageStatus,
  readScriptLibrary,
  subscribeOpenWorkbenchScript,
  subscribeScriptLibrary,
  WORKBENCH_LOCAL_OWNER,
  workbenchLocalScriptKey,
  writeScriptLibrary,
  type ScriptLibraryState,
} from "./scriptLibrary.ts";
import {
  localScriptId,
  ScriptRunButton,
  useWorkbenchProjectHydration,
  WorkbenchHeaderRunButton,
  WorkbenchStorageAlerts,
} from "./WorkbenchScriptRunButton.tsx";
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
import type { ExtensionScriptStep } from "../../../../../core/extensions/steps.ts";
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

/** A list entry can come from either registry, while keeping one stable identity. */
interface ScriptWorkbenchItem {
  readonly selection: ScriptSelection;
  readonly metadataKey: string;
  readonly label: string;
  readonly description: string;
  readonly owner: string;
  readonly folder: string;
  readonly script?: ExtensionScriptSnapshot;
  readonly local?: boolean;
}

/** Keeps one local undo branch for the declarative steps of one script. */
interface ScriptStepHistory {
  undo: (readonly ExtensionScriptStep[])[];
  redo: (readonly ExtensionScriptStep[])[];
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

/** Shows the selected script and distinguishes declarative Steps from opaque code. */
function ScriptDetails({
  item,
  projection,
  baseSteps,
  language,
  validObjectIds,
  actionHost,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onChange,
}: {
  item: ScriptWorkbenchItem | undefined;
  projection: ScriptProjection | undefined;
  baseSteps?: readonly ExtensionScriptStep[];
  language: string;
  validObjectIds: ReadonlySet<ChartObjectId>;
  actionHost: HTMLElement | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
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
                  canUndo={canUndo}
                  canRedo={canRedo}
                  onUndo={onUndo}
                  onRedo={onRedo}
                  onChange={onChange}
                />
              </div>
            </section>
          </div>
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
export function ScriptStudioPanel() {
  const { t, tRaw, language } = useTranslation();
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
  const [runError, setRunError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [actionHost, setActionHost] = useState<HTMLDivElement | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<"script" | "folder" | "rename" | "delete" | null>(null);
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [scriptHistory, setScriptHistory] = useState(() => new Map<string, ScriptStepHistory>());
  useWorkbenchProjectHydration();
  useEffect(
    () =>
      subscribeOpenWorkbenchScript((scriptId) => {
        setRunError(null);
        setSelectedKey(scriptSelectionKey({ owner: WORKBENCH_LOCAL_OWNER, scriptId }));
      }),
    [],
  );
  const saveLibrary = (next: ScriptLibraryState) => {
    setStorageFailed(!writeScriptLibrary(next));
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
    const localSnapshots = new Map(
      scripts
        .filter((script) => script.owner === WORKBENCH_LOCAL_OWNER)
        .map((script) => [script.scriptId, script] as const),
    );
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
        script: localSnapshots.get(script.id),
        local: true,
      });
    }
    for (const script of scripts) {
      if (script.owner === WORKBENCH_LOCAL_OWNER) {
        continue;
      }
      const selection = { owner: script.owner, scriptId: script.scriptId };
      const metadataKey = scriptSelectionKey(selection);
      const metadata = library.metadata?.[metadataKey];
      known.add(scriptSelectionKey(selection));
      known.add(scriptSelectionKey({ owner: script.owner, scriptId: localScriptId(script) }));
      result.push({
        selection,
        metadataKey,
        label: metadata?.name ?? tRaw(script.label),
        description: script.description ? tRaw(script.description) : "",
        owner: sourceName(script),
        folder: metadata?.folder ?? "",
        script,
      });
    }
    for (const recipe of recipes) {
      const selection = { owner: recipe.owner, scriptId: recipe.id };
      const metadataKey = scriptSelectionKey(selection);
      const metadata = library.metadata?.[metadataKey];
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
      const key = item.folder || (item.local ? WORKBENCH_LOCAL_OWNER : item.selection.owner);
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
  const selectedItem = items.find((item) => scriptSelectionKey(item.selection) === activeKey);
  const selectedScript = selectedItem?.local
    ? scriptRegistry
        .list()
        .find((script) => script.id === workbenchLocalScriptKey(selectedItem.selection.scriptId))
    : selectedItem?.script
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
  const saveScriptSteps = (next: readonly ExtensionScriptStep[]) => {
    if (!activeKey) {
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
        : { ...library, drafts: { ...library.drafts, [activeKey]: next } },
    );
  };
  const editHistory = activeKey ? scriptHistory.get(activeKey) : undefined;
  const commitScriptSteps = (next: readonly ExtensionScriptStep[]) => {
    if (!activeKey || !baseSteps) {
      return;
    }
    const history = editHistory ?? { undo: [], redo: [] };
    const nextHistory: ScriptStepHistory = {
      undo: [...history.undo, baseSteps].slice(-100),
      redo: [],
    };
    saveScriptSteps(next);
    setScriptHistory((current) => new Map(current).set(activeKey, nextHistory));
  };
  const undoScriptSteps = () => {
    if (!activeKey || !baseSteps || !editHistory || editHistory.undo.length === 0) {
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
    setScriptHistory((current) => new Map(current).set(activeKey, nextHistory));
  };
  const redoScriptSteps = () => {
    if (!activeKey || !baseSteps || !editHistory || editHistory.redo.length === 0) {
      return;
    }
    const next = editHistory.redo.at(-1);
    if (!next) {
      return;
    }
    const nextHistory: ScriptStepHistory = {
      undo: [...editHistory.undo, baseSteps].slice(-100),
      redo: editHistory.redo.slice(0, -1),
    };
    saveScriptSteps(next);
    setScriptHistory((current) => new Map(current).set(activeKey, nextHistory));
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
      setSelectedKey(scriptSelectionKey({ owner: WORKBENCH_LOCAL_OWNER, scriptId: id }));
    } else if (prompt === "rename" && selectedItem) {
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
  return (
    <div className="redux-script-workbench">
      <InspectorPageSplit
        className="redux-script-inspector-split"
        topLabel={t("workspace.scripts.studio.title")}
        bottomLabel={t("workspace.scripts.studio.details")}
        top={
          selectedItem ? (
            <section className="redux-script-workbench-list redux-script-workbench-detail-list">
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
                </span>
                <WorkbenchHeaderRunButton
                  localScript={localScript}
                  selectedScript={selectedScript}
                  draftSteps={activeKey ? library.drafts[activeKey] : undefined}
                  onError={setRunError}
                />
              </div>
              {runError && (
                <p role="alert" className="redux-script-library-alert">
                  {t("workspace.scripts.studio.library.runFailed", { reason: runError })}
                </p>
              )}
              <div className="redux-script-action-host" ref={setActionHost} />
            </section>
          ) : (
            <section className="redux-script-workbench-list redux-script-library-list">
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
            canUndo={Boolean(editHistory?.undo.length)}
            canRedo={Boolean(editHistory?.redo.length)}
            onUndo={undoScriptSteps}
            onRedo={redoScriptSteps}
            onChange={commitScriptSteps}
          />
        }
      />
      <WorkbenchStorageAlerts storageFailed={storageFailed} storageStatus={storageStatus} />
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
  useWorkbenchProjectHydration();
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
      {scripts.length > 0 && (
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
