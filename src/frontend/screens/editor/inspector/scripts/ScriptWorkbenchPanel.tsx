/**
 * The single Scripts inspector page and its expanded read-only workbench.
 *
 * The compact list expands into the same page, where choosing a row replaces
 * the split browser with its historical flow canvas. Declarative Steps keep
 * their existing editor, while source-backed external code remains a separate
 * editable projection for local scripts.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ExtensionParameterSchema } from "../../../../../core/scripts/parameters.ts";
import type { ExtensionScriptStep } from "../../../../../core/scripts/steps.ts";
import type { ExtensionText, ExtensionTranslations } from "../../../../../core/scripts/i18n.ts";
import { scriptRegistry } from "../../../../../core/scripts/scriptRegistry.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import type { Language } from "../../../../../i18n/index.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { Popconfirm } from "../../../../../design/components/popconfirm/Popconfirm.tsx";
import { Segmented } from "../../../../../design/components/segmented/Segmented.tsx";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
import { useActiveWorkspaceModeId } from "../../workspace/container/workspaceModes.ts";
import { useEditorRuntime } from "../../workspace/runtime/composition/EditorRuntime.tsx";
import { ExtensionScriptList } from "./ExtensionScriptList.tsx";
import { requestParameterValues } from "./ParameterForm.tsx";
import { resolveScriptUiText } from "./scriptFallbackText.ts";
import { ScriptPreviewSummary } from "./ScriptPreviewSummary.tsx";
import { ScriptBlockEditor } from "./ScriptBlockEditor.tsx";
import { ScriptI18nEditor } from "./ScriptI18nEditor.tsx";
import { ScriptI18nEditorProvider } from "./scriptI18nContext.ts";
import { displayScriptText, rawScriptText, setScriptCatalogText } from "./scriptI18nModel.ts";
import {
  deleteScriptLibraryScript,
  getScriptLibraryTree,
  renameScriptLibraryScript,
  scriptLibraryNameIssue,
  subscribeScriptLibraryTree,
  updateScriptLibraryScriptProgram,
  type ScriptLibraryTree,
} from "./scriptLibraryTree.ts";
import {
  closeScriptWorkbench,
  openScriptWorkbench,
  subscribeWorkbenchScript,
  workbenchScriptId,
} from "./scriptWorkbenchSelection.ts";
import {
  appendTemplateWorkbenchItems,
  cloneTemplateToLibrary,
  listScriptWorkbenchItems,
  localLibraryScript,
  localScriptRecordId,
  workbenchItemToSnapshot,
  type ScriptWorkbenchItem,
} from "./scriptWorkbenchItems.ts";
import { renameScriptParameterReferences } from "./scriptParameterModel.ts";
import {
  clearMacroScriptInsertionContext,
  getMacroScriptInsertionContext,
  registerMacroScriptInsertionHandler,
} from "./macroScriptBridge.ts";

interface SecondaryRenamePromptState {
  readonly anchor: HTMLElement;
  readonly value: string;
  readonly error?: string;
}

/** Expanded script workbench detail page supporting local management and read-only inspection. */
function ScriptSecondaryPage({
  localId,
  localTree,
  script,
  steps,
  onChange,
  onChangeParameters,
  onRenameParameter,
  editableI18n,
  onChangeTranslations,
  onSetSourceLanguage,
  onRename,
  onDelete,
}: {
  localId: string | null;
  localTree: ScriptLibraryTree;
  script: ScriptWorkbenchItem;
  steps: readonly ExtensionScriptStep[];
  onChange(steps: readonly ExtensionScriptStep[]): void;
  onChangeParameters?: (schema: ExtensionParameterSchema | undefined) => void;
  onRenameParameter?: (
    oldName: string,
    newName: string,
    nextSchema: ExtensionParameterSchema,
  ) => void;
  editableI18n: boolean;
  onChangeTranslations?: (next: ExtensionTranslations) => void;
  onSetSourceLanguage?: (language: Language) => void;
  onRename?: (name: string) => void;
  onDelete?: () => void;
}) {
  const { t, tRaw, language } = useTranslation();
  const runtime = useEditorRuntime();
  const [detailView, setDetailView] = useState<"flow" | "i18n">("flow");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [addedLanguages, setAddedLanguages] = useState<readonly Language[]>([]);
  const [renamePrompt, setRenamePrompt] = useState<SecondaryRenamePromptState | null>(null);
  const [deleteAnchor, setDeleteAnchor] = useState<HTMLElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameConfirmRef = useRef<HTMLButtonElement>(null);
  const localRecord = localId ? localLibraryScript(localId, localTree) : undefined;
  const sourceLanguage = script.sourceLanguage;
  const translations = useMemo(() => script.translations ?? {}, [script.translations]);
  const editingLanguage: Language = language === "zh" ? "zh" : "en";
  const handleAddLanguage = useCallback((nextLanguage: Language) => {
    setAddedLanguages((current) =>
      current.includes(nextLanguage) ? current : [...current, nextLanguage],
    );
  }, []);
  const renamePromptIncomplete =
    localId !== null &&
    renamePrompt !== null &&
    scriptLibraryNameIssue(
      "script",
      renamePrompt.value,
      localRecord?.folderId ?? script.folderId ?? "",
      localTree,
      localId,
    ) !== null;

  const renameOpen = renamePrompt !== null;
  useEffect(() => {
    if (!renameOpen) {
      return;
    }
    const timer = window.setTimeout(() => {
      renameInputRef.current?.focus({ preventScroll: true });
      if (typeof renameInputRef.current?.select === "function") {
        renameInputRef.current.select();
      }
    }, 40);
    return () => window.clearTimeout(timer);
  }, [renameOpen]);

  useEffect(() => {
    if (!renamePrompt?.error) {
      return;
    }
    reportValidationIssues(renameConfirmRef.current, [
      {
        control: renameInputRef.current,
        message: renamePrompt.error,
      },
    ]);
  }, [renamePrompt]);

  const beginRename = (anchor: HTMLElement): void => {
    if (localId === null || !onRename) {
      return;
    }
    setDeleteAnchor(null);
    setRenamePrompt({
      anchor,
      value: localRecord?.name ?? script.label,
    });
  };

  const confirmRename = (): void => {
    if (localId === null || !renamePrompt || !onRename) {
      setRenamePrompt(null);
      return;
    }
    const issue = scriptLibraryNameIssue(
      "script",
      renamePrompt.value,
      localRecord?.folderId ?? script.folderId ?? "",
      localTree,
      localId,
    );
    if (issue) {
      setRenamePrompt({
        ...renamePrompt,
        error: t(
          issue === "empty"
            ? "editorPanels.scripts.scriptNameRequired"
            : "editorPanels.scripts.duplicateScriptName",
        ),
      });
      return;
    }
    onRename(renamePrompt.value.trim());
    setRenamePrompt(null);
  };

  const beginDelete = (anchor: HTMLElement): void => {
    if (localId === null || !onDelete) {
      return;
    }
    setRenamePrompt(null);
    setDeleteAnchor(anchor);
  };

  const confirmDelete = (): void => {
    setDeleteAnchor(null);
    onDelete?.();
  };

  const hasParameters = Boolean(
    script.parameters && Object.keys(script.parameters.parameters).length > 0,
  );
  const previewSnapshot = useMemo(
    () =>
      workbenchItemToSnapshot({
        ...script,
        steps,
      }),
    [script, steps],
  );

  const executeScript = useCallback(
    async (explicitValues?: Readonly<Record<string, unknown>>) => {
      if (applying) {
        return;
      }
      setApplying(true);
      try {
        if (scriptRegistry.hasScript(script.id)) {
          await scriptRegistry.run(script.id, explicitValues);
        } else {
          const tempDispose = scriptRegistry.register(
            {
              id: script.id,
              label: script.label,
              ...(script.description === undefined ? {} : { description: script.description }),
              ...(script.parameters === undefined ? {} : { parameters: script.parameters }),
              steps,
              builtin: true,
            },
            { shortcut: false },
          );
          try {
            await scriptRegistry.run(script.id, explicitValues);
          } finally {
            tempDispose();
          }
        }
        setPreviewOpen(false);
      } finally {
        setApplying(false);
      }
    },
    [applying, script, steps],
  );

  const openParameterizedPreview = useCallback(async () => {
    if (!script.parameters) {
      return;
    }
    const collected = await requestParameterValues({
      owner: "scripts",
      scriptId: script.id,
      schema: script.parameters,
      ...(script.translations === undefined ? {} : { translations: script.translations }),
      previewScript: previewSnapshot,
      submitLabel: resolveScriptUiText(
        tRaw,
        "workspace.scripts.studio.action.apply",
        "Apply",
        "应用",
        undefined,
        language,
      ),
      title: script.label,
    });
    if (collected !== null) {
      await executeScript(collected);
    }
  }, [executeScript, language, previewSnapshot, script, tRaw]);

  const handleDryRunClick = (): void => {
    if (hasParameters) {
      void openParameterizedPreview();
      return;
    }
    setPreviewOpen((open) => !open);
  };

  const handleApplyClick = (): void => {
    if (hasParameters) {
      void openParameterizedPreview();
      return;
    }
    void executeScript();
  };

  const handleForkTemplate = (): void => {
    const forked = cloneTemplateToLibrary(script, "", localTree);
    openScriptWorkbench({ id: forked.id }, runtime);
  };

  const resolveText = useCallback(
    (value: ExtensionText, targetLanguage = editingLanguage): string =>
      displayScriptText(translations, sourceLanguage, value, targetLanguage),
    [editingLanguage, sourceLanguage, translations],
  );
  const i18nContext = useMemo(
    () => ({
      editable: editableI18n,
      sourceLanguage,
      editingLanguage,
      translations,
      rawText: (key: string, targetLanguage = editingLanguage): string =>
        rawScriptText(translations, targetLanguage, key) ?? "",
      resolveText,
      setText: (key: string, text: string, targetLanguage = editingLanguage): void => {
        if (!editableI18n || !onChangeTranslations) {
          return;
        }
        const next = setScriptCatalogText(translations, targetLanguage, key, text);
        if (next !== translations) {
          onChangeTranslations(next);
        }
      },
    }),
    [
      editableI18n,
      editingLanguage,
      onChangeTranslations,
      resolveText,
      sourceLanguage,
      translations,
    ],
  );
  return (
    <div className="redux-script-secondary-page" data-redux-local-shortcuts="true" tabIndex={-1}>
      <header className="redux-script-secondary-header redux-script-library-detail-heading">
        <div className="redux-script-secondary-header-main">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="redux-script-library-back"
            onClick={() => closeScriptWorkbench(runtime)}
          >
            <Icon name="chevronLeft" size={14} />
            <span>{t("workspace.scripts.studio.library.back")}</span>
          </Button>
          <span className="redux-script-library-name-group">
            <strong className="redux-script-library-name">{script.label}</strong>
            {localId !== null && onRename ? (
              <IconButton
                icon="pencil"
                size="small"
                className="redux-script-library-edit"
                data-script-action="rename-script"
                label={t("workspace.scripts.studio.library.rename")}
                onClick={(event) => beginRename(event.currentTarget)}
              />
            ) : null}
          </span>
        </div>
        <div className="redux-script-secondary-header-actions">
          {script.template ? (
            <Button
              type="button"
              size="sm"
              variant="outlined"
              data-script-action="fork-template"
              onClick={handleForkTemplate}
            >
              <Icon name="plus" size={14} />
              <span>
                {resolveScriptUiText(
                  tRaw,
                  "workspace.scripts.studio.builtin.fork",
                  "Duplicate as my script",
                  "复制为我的脚本",
                  undefined,
                  language,
                )}
              </span>
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outlined"
            data-script-action="dry-run-script"
            disabled={applying}
            onClick={handleDryRunClick}
          >
            <span>
              {resolveScriptUiText(
                tRaw,
                "workspace.scripts.studio.action.dryRun",
                "Dry run",
                "试运行",
                undefined,
                language,
              )}
            </span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="solid"
            data-script-action="apply-script"
            disabled={applying}
            onClick={handleApplyClick}
          >
            <span>
              {resolveScriptUiText(
                tRaw,
                "workspace.scripts.studio.action.apply",
                "Apply",
                "应用",
                undefined,
                language,
              )}
            </span>
          </Button>
          {localId !== null && onDelete ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              iconText
              data-script-action="delete-script"
              onClick={(event) => beginDelete(event.currentTarget)}
            >
              <Icon name="trash" size={14} />
              <span>{t("workspace.scripts.studio.library.delete")}</span>
            </Button>
          ) : null}
          <Segmented
            className="redux-script-detail-view-switch"
            ariaLabel={t("workspace.scripts.i18n.tabs" as never)}
            value={detailView}
            options={[
              { value: "flow", label: t("workspace.scripts.i18n.tabFlow" as never) },
              { value: "i18n", label: t("workspace.scripts.i18n.tabText" as never) },
            ]}
            onChange={(next) => setDetailView(next)}
          />
        </div>
      </header>
      {previewOpen && !hasParameters && (
        <div className="redux-script-workbench-readonly-bar">
          <ScriptPreviewSummary
            script={previewSnapshot}
            enabled
            applying={applying}
            onApply={() => void executeScript()}
            onClose={() => setPreviewOpen(false)}
          />
        </div>
      )}
      {detailView === "i18n" ? (
        <ScriptI18nEditor
          scriptId={script.id}
          nameKey={script.nameKey}
          descriptionKey={script.descriptionKey}
          sourceLanguage={sourceLanguage}
          translations={translations}
          steps={steps}
          editable={editableI18n}
          addedLanguages={addedLanguages}
          onAddLanguage={handleAddLanguage}
          onChangeTranslations={(next) => onChangeTranslations?.(next)}
          onSetSourceLanguage={onSetSourceLanguage}
        />
      ) : (
        <div className="redux-script-secondary-body">
          <div className="redux-script-secondary-stage">
            <section
              className="redux-script-workbench-details"
              aria-label={t("workspace.scripts.studio.details")}
            >
              <section
                className="redux-script-workbench-preview"
                aria-label={t("workspace.scripts.studio.blocks")}
              >
                <div className="redux-script-workbench-editor-shell">
                  <section className="redux-script-workbench-canvas-area">
                    <div className="redux-script-workbench-canvas">
                      <ScriptI18nEditorProvider value={i18nContext}>
                        <ScriptBlockEditor
                          key={script.id}
                          scriptId={script.id}
                          steps={steps}
                          language={language}
                          readOnly={localId === null}
                          parameters={script.parameters}
                          onChangeParameters={onChangeParameters}
                          onRenameParameter={onRenameParameter}
                          onChange={onChange}
                        />
                      </ScriptI18nEditorProvider>
                    </div>
                  </section>
                </div>
              </section>
            </section>
          </div>
        </div>
      )}
      <Popconfirm
        open={renamePrompt !== null}
        anchor={renamePrompt?.anchor ?? null}
        title={t("workspace.scripts.studio.library.rename")}
        confirmLabel={t("common.action.confirm")}
        confirmRef={renameConfirmRef}
        confirmIncomplete={Boolean(renamePrompt && (renamePromptIncomplete || renamePrompt.error))}
        onCancel={() => setRenamePrompt(null)}
        onConfirm={confirmRename}
      >
        <FieldRow
          density="compact"
          label={t("editorPanels.scripts.scriptName")}
          control={(id) => (
            <Input
              id={id}
              ref={renameInputRef}
              type="text"
              aria-invalid={Boolean(renamePrompt?.error) || undefined}
              data-autofocus="true"
              data-script-rename-input="true"
              value={renamePrompt?.value ?? ""}
              onChange={(event) =>
                setRenamePrompt((current) =>
                  current
                    ? { ...current, value: event.currentTarget.value, error: undefined }
                    : current,
                )
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  confirmRename();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setRenamePrompt(null);
                }
              }}
            />
          )}
        />
      </Popconfirm>
      <Popconfirm
        open={deleteAnchor !== null}
        anchor={deleteAnchor}
        title={t("workspace.scripts.studio.library.delete")}
        description={t("workspace.scripts.studio.library.confirmDelete", { name: script.label })}
        confirmLabel={t("common.action.delete")}
        destructive
        onCancel={() => setDeleteAnchor(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

/** Compact Scripts list and expanded workbench detail sharing one page id. */
export function ScriptWorkbenchPanel() {
  const { t, tRaw, language } = useTranslation();
  const runtime = useEditorRuntime();
  const expanded = useActiveWorkspaceModeId() === "scripts";
  const scripts = useSyncExternalStore(
    scriptRegistry.subscribe,
    scriptRegistry.list,
    scriptRegistry.list,
  );
  const localTree = useSyncExternalStore(
    subscribeScriptLibraryTree,
    getScriptLibraryTree,
    getScriptLibraryTree,
  );
  const selectedId = useSyncExternalStore(
    subscribeWorkbenchScript,
    workbenchScriptId,
    workbenchScriptId,
  );
  const itemsRef = useRef<readonly ScriptWorkbenchItem[]>([]);

  const handleDeleteLocalScript = useCallback(
    (scriptId: string): void => {
      if (getMacroScriptInsertionContext()?.scriptId === scriptId) {
        clearMacroScriptInsertionContext();
      }
      if (workbenchScriptId() === scriptId) {
        closeScriptWorkbench(runtime);
      }
      deleteScriptLibraryScript(scriptId);
    },
    [runtime],
  );

  useEffect(() => {
    return registerMacroScriptInsertionHandler(({ steps: recorded }) => {
      const context = getMacroScriptInsertionContext();
      if (!context) {
        return { ok: false, insertedCount: 0, reason: "No script insertion cursor is active" };
      }
      const localId = localScriptRecordId(context.scriptId, getScriptLibraryTree());
      const item = itemsRef.current.find((candidate) => candidate.id === context.scriptId);
      if (!localId || !item || item.builtin || !item.local) {
        clearMacroScriptInsertionContext();
        return {
          ok: false,
          insertedCount: 0,
          reason: "The target script is no longer editable",
        };
      }
      const inserted = context.insert(recorded, item.steps);
      clearMacroScriptInsertionContext();
      if (inserted.insertedCount === 0) {
        openScriptWorkbench({ id: context.scriptId }, runtime);
        return {
          ok: false,
          insertedCount: 0,
          skippedCount: inserted.skippedCount,
          reason: "The recording has no declarative script nodes",
        };
      }
      updateScriptLibraryScriptProgram(localId, { steps: inserted.steps });
      openScriptWorkbench({ id: context.scriptId }, runtime);
      return {
        ok: true,
        insertedCount: inserted.insertedCount,
        skippedCount: inserted.skippedCount,
      };
    });
  }, [runtime]);
  const items = useMemo(() => {
    void language;
    const registered = listScriptWorkbenchItems(
      scripts,
      tRaw,
      t("workspace.scripts.studio.library.myScripts"),
      t("workspace.scripts.studio.library.builtin"),
      localTree,
    );
    const templateGroupLabel = resolveScriptUiText(
      tRaw,
      "workspace.scripts.studio.template.group",
      "Reference templates",
      "范例模板",
      undefined,
      language,
    );
    return appendTemplateWorkbenchItems(registered, tRaw, templateGroupLabel, language);
  }, [language, localTree, scripts, t, tRaw]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  const selected = items.find((script) => script.id === selectedId) ?? null;
  if (expanded && selected) {
    const localId = selected.local ? localScriptRecordId(selected.id, localTree) : null;
    const isLiveLocal = (id: string): boolean =>
      localScriptRecordId(id, getScriptLibraryTree()) !== null;
    return (
      <div className="redux-script-workbench is-secondary-page" data-script-workbench-view="editor">
        <ScriptSecondaryPage
          key={selected.id}
          localId={localId}
          localTree={localTree}
          script={selected}
          steps={selected.steps}
          onChange={(nextSteps) => {
            if (localId && isLiveLocal(localId)) {
              updateScriptLibraryScriptProgram(localId, { steps: nextSteps });
            }
          }}
          onChangeParameters={
            localId
              ? (nextSchema) => {
                  if (isLiveLocal(localId)) {
                    updateScriptLibraryScriptProgram(localId, {
                      parameters: nextSchema ?? null,
                    });
                  }
                }
              : undefined
          }
          onRenameParameter={
            localId
              ? (oldName, newName, nextSchema) => {
                  if (isLiveLocal(localId)) {
                    const renamedSteps = renameScriptParameterReferences(
                      selected.steps,
                      oldName,
                      newName,
                    );
                    updateScriptLibraryScriptProgram(localId, {
                      parameters: nextSchema,
                      steps: renamedSteps,
                    });
                  }
                }
              : undefined
          }
          editableI18n={localId !== null}
          onChangeTranslations={
            localId
              ? (next) => {
                  if (isLiveLocal(localId)) {
                    updateScriptLibraryScriptProgram(localId, { translations: next });
                  }
                }
              : undefined
          }
          onSetSourceLanguage={
            localId
              ? (nextLanguage) => {
                  if (isLiveLocal(localId)) {
                    updateScriptLibraryScriptProgram(localId, { sourceLanguage: nextLanguage });
                  }
                }
              : undefined
          }
          onRename={
            localId
              ? (name) => {
                  if (isLiveLocal(localId)) {
                    renameScriptLibraryScript(localId, name);
                  }
                }
              : undefined
          }
          onDelete={localId ? () => handleDeleteLocalScript(localId) : undefined}
        />
      </div>
    );
  }
  if (expanded) {
    return (
      <div className="redux-script-workbench is-expanded-browser" data-script-workbench-view="list">
        <div className="redux-script-workbench-browser">
          <div className="redux-script-workbench-browser-list">
            <ExtensionScriptList
              selectedId={null}
              onOpen={(script) => openScriptWorkbench(script, runtime)}
              onDeleteScript={handleDeleteLocalScript}
            />
          </div>
          <div className="redux-script-workbench-browser-empty">
            <EmptyState
              icon="select"
              title={t("editorPanels.scripts.workbench.selectTitle")}
              description={t("editorPanels.scripts.workbench.select")}
            />
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="redux-script-workbench is-compact-list" data-script-workbench-view="list">
      <div className="redux-script-workbench-list">
        <ExtensionScriptList
          selectedId={selectedId}
          onOpen={(script) => openScriptWorkbench(script, runtime)}
          onDeleteScript={handleDeleteLocalScript}
        />
      </div>
    </div>
  );
}
