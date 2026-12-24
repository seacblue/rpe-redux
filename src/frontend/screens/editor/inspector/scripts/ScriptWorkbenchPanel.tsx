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
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { useActiveWorkspaceModeId } from "../../workspace/container/workspaceModes.ts";
import { useEditorRuntime } from "../../workspace/runtime/composition/EditorRuntime.tsx";
import { ExtensionScriptList } from "./ExtensionScriptList.tsx";
import { MacroRecorderPanel } from "../../../global/sections/macroRecorder/MacroRecorderPanel.tsx";
import { ScriptBlockEditor } from "./ScriptBlockEditor.tsx";
import { ScriptI18nEditor } from "./ScriptI18nEditor.tsx";
import { ScriptI18nEditorProvider } from "./scriptI18nContext.ts";
import { displayScriptText, rawScriptText, setScriptCatalogText } from "./scriptI18nModel.ts";
import { ShortcutBindingControl } from "../../../settings/shortcuts/ShortcutBindingControl.tsx";
import {
  getScriptLibraryTree,
  subscribeScriptLibraryTree,
  updateScriptLibraryScriptProgram,
} from "./scriptLibraryTree.ts";
import {
  closeScriptWorkbench,
  MACRO_RECORDER_WORKBENCH_ID,
  openScriptWorkbench,
  subscribeWorkbenchScript,
  workbenchScriptId,
} from "./scriptWorkbenchSelection.ts";
import {
  listScriptWorkbenchItems,
  localScriptRecordId,
  type ScriptWorkbenchItem,
} from "./scriptWorkbenchItems.ts";
import { renameScriptParameterReferences } from "./scriptParameterModel.ts";
import {
  clearMacroScriptInsertionContext,
  getMacroScriptInsertionContext,
  registerMacroScriptInsertionHandler,
} from "./macroScriptBridge.ts";

/** Expanded read-only detail page matching the historical workbench shell. */
function ScriptSecondaryPage({
  script,
  steps,
  onChange,
  onChangeParameters,
  onRenameParameter,
  editableI18n,
  onChangeTranslations,
}: {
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
}) {
  const { t, language } = useTranslation();
  const runtime = useEditorRuntime();
  const [detailView, setDetailView] = useState<"flow" | "i18n">("flow");
  const sourceLanguage = script.sourceLanguage;
  const translations = useMemo(() => script.translations ?? {}, [script.translations]);
  const editingLanguage: Language = language === "zh" ? "zh" : "en";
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
          </span>
        </div>
        <div className="redux-script-secondary-header-actions">
          <ShortcutBindingControl
            shortcutId={script.shortcutId}
            fallbackLabel={script.label}
            compact
          />
        </div>
      </header>
      <div
        className="redux-script-detail-tabs"
        role="tablist"
        aria-label={t("workspace.scripts.i18n.tabs" as never)}
      >
        <Button
          type="button"
          role="tab"
          size="sm"
          density="compact"
          variant={detailView === "flow" ? "solid" : "ghost"}
          aria-selected={detailView === "flow"}
          data-script-detail-tab="flow"
          onClick={() => setDetailView("flow")}
        >
          {t("workspace.scripts.i18n.tabFlow" as never)}
        </Button>
        <Button
          type="button"
          role="tab"
          size="sm"
          density="compact"
          variant={detailView === "i18n" ? "solid" : "ghost"}
          aria-selected={detailView === "i18n"}
          data-script-detail-tab="i18n"
          onClick={() => setDetailView("i18n")}
        >
          {t("workspace.scripts.i18n.tabText" as never)}
        </Button>
      </div>
      {detailView === "i18n" ? (
        <ScriptI18nEditor
          scriptId={script.id}
          nameKey={script.nameKey}
          descriptionKey={script.descriptionKey}
          sourceLanguage={sourceLanguage}
          translations={translations}
          steps={steps}
          editable={editableI18n}
          onChangeTranslations={(next) => onChangeTranslations?.(next)}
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
    </div>
  );
}

/** Render the restored recorder inside the same secondary page as scripts. */
function MacroRecorderSecondaryPage() {
  const { t } = useTranslation();
  const runtime = useEditorRuntime();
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
            <strong className="redux-script-library-name">
              {t("editorPanels.macroRecorder.title")}
            </strong>
          </span>
        </div>
      </header>
      <div className="redux-script-secondary-body">
        <div className="redux-script-secondary-stage">
          <MacroRecorderPanel />
        </div>
      </div>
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
  const [draftSteps, setDraftSteps] = useState<ReadonlyMap<string, readonly ExtensionScriptStep[]>>(
    () => new Map(),
  );
  const draftStepsRef = useRef(draftSteps);
  const itemsRef = useRef<readonly ScriptWorkbenchItem[]>([]);
  const macroRecorderSelected = selectedId === MACRO_RECORDER_WORKBENCH_ID;
  useEffect(() => {
    return registerMacroScriptInsertionHandler(({ steps: recorded }) => {
      const context = getMacroScriptInsertionContext();
      if (!context) {
        return { ok: false, insertedCount: 0, reason: "No script insertion cursor is active" };
      }
      const liveSteps = (() => {
        const item = itemsRef.current.find((candidate) => candidate.id === context.scriptId);
        return draftStepsRef.current.get(context.scriptId) ?? item?.steps ?? [];
      })();
      const inserted = context.insert(recorded, liveSteps);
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
      const localId = localScriptRecordId(context.scriptId, getScriptLibraryTree());
      if (localId) {
        updateScriptLibraryScriptProgram(localId, { steps: inserted.steps });
      } else {
        setDraftSteps((current) => {
          const next = new Map(current);
          next.set(context.scriptId, inserted.steps);
          return next;
        });
      }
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
    return listScriptWorkbenchItems(
      scripts,
      tRaw,
      t("workspace.scripts.studio.library.myScripts"),
      t("workspace.scripts.studio.library.builtin"),
    );
  }, [language, scripts, t, tRaw]);
  useEffect(() => {
    draftStepsRef.current = draftSteps;
    itemsRef.current = items;
  }, [draftSteps, items]);
  const selected = items.find((script) => script.id === selectedId) ?? null;
  if (expanded && macroRecorderSelected) {
    return (
      <div className="redux-script-workbench is-secondary-page" data-script-workbench-view="macro">
        <MacroRecorderSecondaryPage />
      </div>
    );
  }
  if (expanded && selected) {
    const localId = localScriptRecordId(selected.id, localTree);
    const steps = localId ? selected.steps : (draftSteps.get(selected.id) ?? selected.steps);
    return (
      <div className="redux-script-workbench is-secondary-page" data-script-workbench-view="editor">
        <ScriptSecondaryPage
          key={selected.id}
          script={selected}
          steps={steps}
          onChange={(nextSteps) => {
            if (localId) {
              updateScriptLibraryScriptProgram(localId, { steps: nextSteps });
            } else {
              setDraftSteps((current) => {
                const next = new Map(current);
                next.set(selected.id, nextSteps);
                return next;
              });
            }
          }}
          onChangeParameters={
            localId
              ? (nextSchema) => {
                  updateScriptLibraryScriptProgram(localId, {
                    parameters: nextSchema ?? null,
                  });
                }
              : undefined
          }
          onRenameParameter={
            localId
              ? (oldName, newName, nextSchema) => {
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
              : undefined
          }
          editableI18n={localId !== null}
          onChangeTranslations={
            localId
              ? (next) => {
                  updateScriptLibraryScriptProgram(localId, { translations: next });
                }
              : undefined
          }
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
        />
      </div>
    </div>
  );
}
