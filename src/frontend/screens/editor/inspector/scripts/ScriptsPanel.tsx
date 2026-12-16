/**
 * Lists registered Extension scripts in the Scripts inspector and runs them.
 *
 * Parameterized scripts ask through the shared Extension parameter dialog, then
 * execute exactly as the toolbar Extension picker does. No local script editor
 * or Workbench-owned script store exists here.
 */
import { useState, useSyncExternalStore } from "react";
import {
  scriptRegistry,
  type ExtensionScriptSnapshot,
} from "../../../../../core/extensions/scripts.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { SearchField } from "../../../../../design/components/input/SearchField.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { openSettings } from "../../../settings/settingsWindowController.ts";
import { rememberedOrDefaultParameterValues, requestParameterValues } from "./ParameterForm.tsx";

/** Extension definition id without the registry owner prefix required by the parameter host. */
function definitionId(script: ExtensionScriptSnapshot): string {
  const prefix = `${script.owner}:`;
  return script.id.startsWith(prefix) ? script.id.slice(prefix.length) : script.id;
}

/** Run one registered Extension script, collecting parameter values when its schema requires them. */
function runExtensionScript(
  script: ExtensionScriptSnapshot,
  label: string,
  t: ReturnType<typeof useTranslation>["t"],
): void {
  if (!script.parameters) {
    void scriptRegistry.run(script.id);
    return;
  }
  const scriptId = definitionId(script);
  void requestParameterValues({
    owner: script.owner,
    scriptId,
    schema: script.parameters,
    translations: script.manifest.translations,
    initialValues: rememberedOrDefaultParameterValues(script.owner, scriptId, script.parameters),
    title: t("workspace.scripts.parameters.title", { script: label }),
  }).then((values) => {
    if (values) {
      void scriptRegistry.run(script.id, values);
    }
  });
}

/** Inspector panel listing runnable Extension-provided scripts. */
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
      {scripts.length > 0 && (
        <div className="redux-script-toolbar">
          <SearchField
            className="redux-script-studio-search"
            value={query}
            placeholder={t("workspace.scripts.searchPlaceholder")}
            label={t("workspace.scripts.searchPlaceholder")}
            onChange={setQuery}
          />
        </div>
      )}
      {visibleScripts.length > 0 ? (
        <div className="redux-script-list">
          {visibleScripts.map((script) => {
            const label = tRaw(script.label);
            return (
              <ListRow as="div" className="redux-script-row" key={script.id}>
                <div className="redux-script-main">
                  <strong className="redux-script-title">{label}</strong>
                  {script.description && (
                    <small className="redux-script-source">{tRaw(script.description)}</small>
                  )}
                </div>
                <IconButton
                  className="redux-script-run"
                  icon="playbackPlay"
                  size="md"
                  variant="ghost"
                  label={t("workspace.scripts.run")}
                  onClick={(event) => {
                    event.stopPropagation();
                    runExtensionScript(script, label, t);
                  }}
                />
              </ListRow>
            );
          })}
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
              title={t("workspace.scripts.noMatch")}
              description={t("workspace.scripts.searchPlaceholder")}
            />
          )}
        </div>
      )}
    </section>
  );
}
