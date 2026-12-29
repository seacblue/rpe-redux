/**
 * Searchable, foldered Scripts tree for standalone scripts.
 *
 * Every runnable script comes from the standalone script registry; local
 * scripts carry their persisted folder id so the tree can group them. Folders
 * and user-created entries live in the script library store.
 */
import { useMemo, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from "react";
import { scriptRegistry } from "../../../../../core/scripts/scriptRegistry.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../../../../core/state/preferences.ts";
import { isRecord } from "../../../../../core/utils/guards.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { SearchField } from "../../../../../design/components/input/SearchField.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { TreeFolder } from "../../../../../design/patterns/tree/TreeFolder.tsx";
import {
  createScriptLibraryFolder,
  createScriptLibraryScript,
  getScriptLibraryTree,
  scriptLibraryNameIssue,
  subscribeScriptLibraryTree,
  type ScriptLibraryTree,
} from "./scriptLibraryTree.ts";
import {
  ScriptTreeCreatePrompt,
  type ScriptTreeCreateKind,
  type ScriptTreeCreatePromptState,
} from "./ScriptTreeCreatePrompt.tsx";
import { listScriptWorkbenchItems, type ScriptWorkbenchItem } from "./scriptWorkbenchItems.ts";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";

const EXPANDED_FOLDERS_KEY = "scripts.expandedFolders";
const LOCAL_ROOT_GROUP_ID = "local-root";
const BUILTIN_GROUP_ID = "builtin-scripts";

/** Read persisted tree disclosure without treating malformed data as open. */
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

/** Persist disclosure while retaining every sibling values-section setting. */
function writeExpandedFolders(expanded: ReadonlySet<string>): void {
  const stored = preferences.read<unknown>(PREFERENCE_SECTIONS.values, null);
  const values = isRecord(stored) ? stored : {};
  preferences.write(PREFERENCE_SECTIONS.values, {
    ...values,
    [EXPANDED_FOLDERS_KEY]: [...expanded],
  });
}

interface ScriptTreeGroup {
  readonly id: string;
  /** Key persisted in the disclosure preference. */
  readonly expansionId: string;
  readonly label: string;
  readonly scripts: ScriptWorkbenchItem[];
  readonly local: boolean;
  readonly folderId?: string;
}

interface ScriptListProps {
  selectedId?: string | null;
  onOpen(script: ScriptWorkbenchItem): void;
}

/** Group a name case-insensitively within the target folder. */
function sameScriptName(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase();
}

/** Produce a default name that will not collide with an existing script row. */
function nextScriptName(tree: ScriptLibraryTree, folderId: string, base: string): string {
  const targetFolderId = tree.folders.some((folder) => folder.id === folderId) ? folderId : "";
  const names = tree.scripts
    .filter((script) => script.folderId === targetFolderId)
    .map((script) => script.name);
  if (!names.some((name) => sameScriptName(name, base))) {
    return base;
  }
  let index = 2;
  while (names.some((name) => sameScriptName(name, `${base} ${index}`))) {
    index += 1;
  }
  return `${base} ${index}`;
}

/** Search, foldered list, and persistent local add actions for standalone scripts. */
export function ExtensionScriptList({ selectedId = null, onOpen }: ScriptListProps) {
  const { t, tRaw, language } = useTranslation();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(readExpandedFolders);
  const [selectedFolderId, setSelectedFolderId] = useState("");
  const [createPrompt, setCreatePrompt] = useState<ScriptTreeCreatePromptState | null>(null);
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
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const myScriptsLabel = t("workspace.scripts.studio.library.myScripts");
  const builtinLabel = t("workspace.scripts.studio.library.builtin");
  const currentFolderId = localTree.folders.some((folder) => folder.id === selectedFolderId)
    ? selectedFolderId
    : "";
  const createPromptIncomplete =
    createPrompt !== null &&
    scriptLibraryNameIssue(
      createPrompt.kind,
      createPrompt.value,
      createPrompt.folderId,
      localTree,
    ) !== null;

  const groups = useMemo(() => {
    // `language` repaints translated labels resolved outside the host catalog.
    void language;
    const pageMatches = (value: string): boolean =>
      normalizedQuery.length === 0 || value.toLocaleLowerCase().includes(normalizedQuery);
    const itemMatches = (item: ScriptWorkbenchItem): boolean =>
      pageMatches(`${item.label} ${item.description ?? ""}`);

    const items = listScriptWorkbenchItems(scripts, tRaw, myScriptsLabel, builtinLabel);
    const localItems = items.filter(
      (item) => item.local && localTree.scripts.some((script) => script.id === item.id),
    );
    const next: ScriptTreeGroup[] = [];

    const rootItems = localItems.filter((item) => (item.folderId ?? "") === "");
    const rootFolderMatches = pageMatches(myScriptsLabel);
    const visibleRootItems = rootItems.filter((item) => rootFolderMatches || itemMatches(item));
    if (visibleRootItems.length > 0) {
      next.push({
        id: LOCAL_ROOT_GROUP_ID,
        expansionId: LOCAL_ROOT_GROUP_ID,
        label: myScriptsLabel,
        scripts: visibleRootItems,
        local: true,
        folderId: "",
      });
    }

    for (const folder of localTree.folders) {
      const folderItems = localItems.filter((item) => item.folderId === folder.id);
      const folderMatches = pageMatches(folder.name);
      const visibleItems = folderItems.filter((item) => folderMatches || itemMatches(item));
      if (normalizedQuery.length === 0 || folderMatches || visibleItems.length > 0) {
        next.push({
          id: `local-folder:${folder.id}`,
          expansionId: `local-folder:${folder.id}`,
          label: folder.name,
          scripts: visibleItems,
          local: true,
          folderId: folder.id,
        });
      }
    }

    const builtinItems = items.filter((item) => !localItems.includes(item));
    if (builtinItems.length > 0) {
      next.push({
        id: BUILTIN_GROUP_ID,
        expansionId: BUILTIN_GROUP_ID,
        label: builtinLabel,
        scripts: builtinItems.filter(itemMatches),
        local: false,
      });
    }
    return next;
  }, [builtinLabel, language, localTree, myScriptsLabel, normalizedQuery, scripts, tRaw]);

  const hasLibraryEntries =
    scripts.length > 0 || localTree.folders.length > 0 || localTree.scripts.length > 0;

  /** Toggle one folder and persist the next disclosure set. */
  const toggleGroup = (group: ScriptTreeGroup): void => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(group.expansionId)) {
        next.delete(group.expansionId);
      } else {
        next.add(group.expansionId);
      }
      writeExpandedFolders(next);
      return next;
    });
  };

  /** Open a folder after a creation so the new row is immediately visible. */
  const expandGroup = (expansionId: string): void => {
    setExpanded((current) => {
      if (current.has(expansionId)) {
        return current;
      }
      const next = new Set(current);
      next.add(expansionId);
      writeExpandedFolders(next);
      return next;
    });
  };

  /** Open the anchored naming prompt for a folder or script. */
  const beginCreate = (
    kind: ScriptTreeCreateKind,
    event: ReactMouseEvent<HTMLButtonElement>,
  ): void => {
    setCreatePrompt({
      kind,
      anchor: event.currentTarget,
      value:
        kind === "script"
          ? nextScriptName(localTree, currentFolderId, t("editorPanels.scripts.untitled"))
          : "",
      folderId: currentFolderId,
    });
  };

  /** Close the prompt and return no further state. */
  const cancelCreate = (): void => {
    setCreatePrompt(null);
  };

  /** Validate and persist the named local folder or script. */
  const confirmCreate = (): void => {
    if (!createPrompt) {
      return;
    }
    const issue = scriptLibraryNameIssue(
      createPrompt.kind,
      createPrompt.value,
      createPrompt.folderId,
      localTree,
    );
    if (issue) {
      const error =
        createPrompt.kind === "folder"
          ? t(
              issue === "empty"
                ? "editorPanels.scripts.folderNameRequired"
                : "editorPanels.scripts.duplicateFolderName",
            )
          : t(
              issue === "empty"
                ? "editorPanels.scripts.scriptNameRequired"
                : "editorPanels.scripts.duplicateScriptName",
            );
      setCreatePrompt({
        ...createPrompt,
        error,
      });
      return;
    }
    const name = createPrompt.value.trim();
    if (createPrompt.kind === "folder") {
      const folder = createScriptLibraryFolder(name);
      setSelectedFolderId(folder.id);
      expandGroup(`local-folder:${folder.id}`);
    } else {
      const targetFolderId = localTree.folders.some((folder) => folder.id === createPrompt.folderId)
        ? createPrompt.folderId
        : "";
      createScriptLibraryScript(name, targetFolderId);
      setSelectedFolderId(targetFolderId);
      expandGroup(targetFolderId ? `local-folder:${targetFolderId}` : LOCAL_ROOT_GROUP_ID);
    }
    setQuery("");
    setCreatePrompt(null);
  };

  return (
    <div className="redux-script-browser">
      {hasLibraryEntries && (
        <div className="redux-script-toolbar">
          <SearchField
            className="redux-script-studio-search"
            value={query}
            placeholder={t("workspace.scripts.searchPlaceholder")}
            label={t("workspace.scripts.searchPlaceholder")}
            clearLabel={t("editorPanels.scripts.clearSearch")}
            onChange={setQuery}
          />
        </div>
      )}
      {groups.length > 0 ? (
        <div className="redux-script-list" role="tree">
          {groups.map((group) => {
            const isSelected = group.local && group.folderId === currentFolderId;
            return (
              <TreeFolder
                key={group.id}
                label={group.label}
                count={group.scripts.length}
                selected={isSelected}
                folded={normalizedQuery.length === 0 && !expanded.has(group.expansionId)}
                reserveDragSpace={false}
                className="redux-script-folder"
                rowsClassName="redux-script-folder-rows"
                expandLabel={t("common.action.expand")}
                collapseLabel={t("common.action.collapse")}
                onToggle={() => toggleGroup(group)}
                onFolderClick={() => toggleGroup(group)}
                onSelectName={
                  group.local ? () => setSelectedFolderId(group.folderId ?? "") : undefined
                }
                onHeaderClick={
                  group.local ? () => setSelectedFolderId(group.folderId ?? "") : undefined
                }
                data-script-group={group.id}
                data-local-folder-id={group.local ? group.folderId : undefined}
              >
                {group.scripts.map((script) => (
                  <ListRow
                    as="button"
                    type="button"
                    className="redux-script-row"
                    key={script.id}
                    role="treeitem"
                    selected={selectedId === script.id}
                    aria-selected={selectedId === script.id}
                    data-script-id={script.id}
                    data-local-script-id={script.local ? script.id : undefined}
                    onClick={() => onOpen(script)}
                  >
                    <strong className="redux-script-title">{script.label}</strong>
                  </ListRow>
                ))}
              </TreeFolder>
            );
          })}
        </div>
      ) : hasLibraryEntries ? (
        <div className="redux-scripts-empty">
          <EmptyState
            icon="search"
            title={t("workspace.scripts.noMatch")}
            description={t("editorPanels.scripts.noMatchDescription")}
          />
        </div>
      ) : (
        <div className="redux-scripts-empty">
          <EmptyState
            icon="extension"
            title={t("editorPanels.scripts.emptyTitle")}
            description={t("editorPanels.scripts.empty")}
          />
        </div>
      )}
      <FooterBar variant="compact" className="redux-script-tree-footer">
        <Button
          type="button"
          variant="solid"
          block
          data-script-action="new-script"
          onClick={(event) => beginCreate("script", event)}
        >
          <Icon name="plus" size={14} />
          <span className="redux-button-label">
            {t("workspace.scripts.studio.library.newScript")}
          </span>
        </Button>
        <FooterActions className="redux-script-tree-footer-actions">
          <Button
            type="button"
            variant="outlined"
            data-script-action="new-folder"
            onClick={(event) => beginCreate("folder", event)}
          >
            <Icon name="plus" size={14} />
            <span className="redux-button-label">
              {t("workspace.scripts.studio.library.newFolder")}
            </span>
          </Button>
        </FooterActions>
      </FooterBar>
      <ScriptTreeCreatePrompt
        prompt={createPrompt}
        incomplete={createPromptIncomplete}
        onValueChange={(value) =>
          setCreatePrompt((current) =>
            current ? { ...current, value, error: undefined } : current,
          )
        }
        onCancel={cancelCreate}
        onConfirm={confirmCreate}
      />
    </div>
  );
}
