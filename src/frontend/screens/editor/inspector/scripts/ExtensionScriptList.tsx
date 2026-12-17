/**
 * Foldered, single-line list of Extension-provided scripts.
 *
 * The compact and expanded views of the Scripts page share this list, so both
 * group scripts by their owning Extension and expose only the name on each row.
 */
import { useMemo, useState, useSyncExternalStore } from "react";
import { resolveExtensionText } from "../../../../../core/extensions/i18n.ts";
import {
  scriptRegistry,
  type ExtensionScriptSnapshot,
} from "../../../../../core/extensions/scripts.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { SearchField } from "../../../../../design/components/input/SearchField.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { TreeFolder } from "../../../../../design/patterns/tree/TreeFolder.tsx";
import { openSettings } from "../../../settings/settingsWindowController.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../../../../core/state/preferences.ts";
import { isRecord } from "../../../../../core/utils/guards.ts";

const EXPANDED_FOLDERS_KEY = "scripts.expandedFolders";

/** Read persisted folder disclosure; absent or malformed data means all folders are folded. */
function readExpandedFolders(): Set<string> {
  const values = preferences.read<unknown>(PREFERENCE_SECTIONS.values, null);
  if (!isRecord(values)) {
    return new Set();
  }
  const stored = values[EXPANDED_FOLDERS_KEY];
  return new Set(
    Array.isArray(stored)
      ? stored.filter((entry): entry is string => typeof entry === "string")
      : [],
  );
}

/** Persist only Scripts folder disclosure without touching other values-section keys. */
function writeExpandedFolders(expanded: ReadonlySet<string>): void {
  const stored = preferences.read<unknown>(PREFERENCE_SECTIONS.values, null);
  const values = isRecord(stored) ? stored : {};
  preferences.write(PREFERENCE_SECTIONS.values, {
    ...values,
    [EXPANDED_FOLDERS_KEY]: [...expanded],
  });
}

/** Extension definition id without the registry owner prefix required by the parameter host. */
export function definitionId(script: ExtensionScriptSnapshot): string {
  const prefix = `${script.owner}:`;
  return script.id.startsWith(prefix) ? script.id.slice(prefix.length) : script.id;
}

/** Localized name of the Extension that owns this script. */
export function scriptOwnerName(script: ExtensionScriptSnapshot): string {
  return (
    resolveExtensionText(script.owner, script.manifest.translations, { key: "name" }) ||
    script.manifest.name ||
    script.owner
  );
}

interface ExtensionScriptListProps {
  selectedId?: string | null;
  onOpen(script: ExtensionScriptSnapshot): void;
}

/** Search, foldered list, and per-row quick-run action for Extension scripts. */
export function ExtensionScriptList({ selectedId = null, onOpen }: ExtensionScriptListProps) {
  const { t, tRaw, language } = useTranslation();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(readExpandedFolders);
  const scripts = useSyncExternalStore(
    scriptRegistry.subscribe,
    scriptRegistry.list,
    scriptRegistry.list,
  );
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const groups = useMemo(() => {
    // `language` repaints translated labels resolved outside the host catalog.
    void language;
    const grouped = new Map<
      string,
      { id: string; label: string; scripts: ExtensionScriptSnapshot[] }
    >();
    for (const script of scripts) {
      const label = tRaw(script.label);
      const description = script.description ? tRaw(script.description) : "";
      const owner = scriptOwnerName(script);
      if (!`${label} ${description} ${owner}`.toLocaleLowerCase().includes(normalizedQuery)) {
        continue;
      }
      const group = grouped.get(script.owner) ?? { id: script.owner, label: owner, scripts: [] };
      group.scripts.push(script);
      grouped.set(script.owner, group);
    }
    return [...grouped.values()];
  }, [language, normalizedQuery, scripts, tRaw]);

  return (
    <>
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
      {groups.length > 0 ? (
        <div className="redux-script-list" role="tree">
          {groups.map((group) => (
            <TreeFolder
              key={group.id}
              label={group.label}
              count={group.scripts.length}
              folded={normalizedQuery.length === 0 && !expanded.has(group.id)}
              reserveDragSpace={false}
              className="redux-script-folder"
              rowsClassName="redux-script-folder-rows"
              expandLabel={t("common.action.expand")}
              collapseLabel={t("common.action.collapse")}
              onToggle={() =>
                setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(group.id)) {
                    next.delete(group.id);
                  } else {
                    next.add(group.id);
                  }
                  writeExpandedFolders(next);
                  return next;
                })
              }
            >
              {group.scripts.map((script) => {
                const label = tRaw(script.label);
                return (
                  <ListRow
                    as="div"
                    className="redux-script-row"
                    key={script.id}
                    role="treeitem"
                    selected={selectedId === script.id}
                    aria-selected={selectedId === script.id}
                    tabIndex={0}
                    data-extension-script-id={script.id}
                    onClick={() => onOpen(script)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onOpen(script);
                      }
                    }}
                  >
                    <strong className="redux-script-title">{label}</strong>
                  </ListRow>
                );
              })}
            </TreeFolder>
          ))}
        </div>
      ) : scripts.length === 0 ? (
        <div className="redux-scripts-empty">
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
        </div>
      ) : (
        <div className="redux-scripts-empty">
          <EmptyState
            icon="search"
            title={t("workspace.scripts.noMatch")}
            description={t("workspace.scripts.searchPlaceholder")}
          />
        </div>
      )}
    </>
  );
}
