/**
 * The single Scripts inspector page and its expanded read-only workbench.
 *
 * The compact list expands into the same page, where choosing a row replaces
 * the split browser with its historical flow canvas. Execution and local
 * editing stay outside this view; ScriptBlockEditor renders each script's
 * structured steps in read-only mode.
 */
import { useMemo, useSyncExternalStore } from "react";
import { scriptRegistry } from "../../../../../core/extensions/scripts.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { useActiveWorkspaceModeId } from "../../workspace/container/workspaceModes.ts";
import { useEditorRuntime } from "../../workspace/runtime/composition/EditorRuntime.tsx";
import { ExtensionScriptList } from "./ExtensionScriptList.tsx";
import { ScriptBlockEditor } from "./ScriptBlockEditor.tsx";
import { getScriptLibraryTree, subscribeScriptLibraryTree } from "./scriptLibraryTree.ts";
import {
  closeScriptWorkbench,
  openScriptWorkbench,
  subscribeWorkbenchScript,
  workbenchScriptId,
} from "./scriptWorkbenchSelection.ts";
import { listScriptWorkbenchItems, type ScriptWorkbenchItem } from "./scriptWorkbenchItems.ts";

/** Expanded read-only detail page matching the historical workbench shell. */
function ScriptSecondaryPage({ script }: { script: ScriptWorkbenchItem }) {
  const { t, language } = useTranslation();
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
            <strong className="redux-script-library-name">{script.label}</strong>
          </span>
        </div>
      </header>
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
                    <ScriptBlockEditor
                      steps={script.steps}
                      language={language}
                      readOnly
                      parameters={script.parameters}
                    />
                  </div>
                </section>
              </div>
            </section>
          </section>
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
  const items = useMemo(() => {
    void language;
    return listScriptWorkbenchItems(
      scripts,
      localTree,
      tRaw,
      t("workspace.scripts.studio.library.myScripts"),
    );
  }, [language, localTree, scripts, t, tRaw]);
  const selected = items.find((script) => script.id === selectedId) ?? null;
  if (expanded && selected) {
    return (
      <div className="redux-script-workbench is-secondary-page" data-script-workbench-view="editor">
        <ScriptSecondaryPage script={selected} />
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
