/**
 * Searchable, foldered Scripts tree for standalone scripts.
 *
 * Every runnable script comes from the standalone script registry; local
 * scripts carry their persisted folder id so the tree can group them. Folders
 * and user-created entries live in the script library store.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { scriptRegistry } from "../../../../../core/scripts/scriptRegistry.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../../../../core/state/preferences.ts";
import { isRecord } from "../../../../../core/utils/guards.ts";
import { useTranslation } from "../../../../../i18n/react.ts";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { IconButton } from "../../../../../design/components/button/IconButton.tsx";
import { EmptyState } from "../../../../../design/components/empty-state/EmptyState.tsx";
import { FieldRow } from "../../../../../design/components/field/FieldRow.tsx";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { Input } from "../../../../../design/components/input/Input.tsx";
import { SearchField } from "../../../../../design/components/input/SearchField.tsx";
import { ListRow } from "../../../../../design/components/list/ListRow.tsx";
import { Popconfirm } from "../../../../../design/components/popconfirm/Popconfirm.tsx";
import { reportValidationIssues } from "../../../../../design/patterns/validationFeedback.ts";
import { TreeFolder } from "../../../../../design/patterns/tree/TreeFolder.tsx";
import { ScriptRowActionMenu, type ScriptRowMenuState } from "./ScriptRowActionMenu.tsx";
import {
  createScriptLibraryFolder,
  createScriptLibraryScript,
  deleteScriptLibraryScript,
  getScriptLibraryTree,
  renameScriptLibraryScript,
  scriptLibraryNameIssue,
  subscribeScriptLibraryTree,
} from "./scriptLibraryTree.ts";
import {
  ScriptTreeCreatePrompt,
  type ScriptTreeCreateKind,
  type ScriptTreeCreatePromptState,
} from "./ScriptTreeCreatePrompt.tsx";
import {
  appendTemplateWorkbenchItems,
  buildScriptTreeGroups,
  listScriptWorkbenchItems,
  LOCAL_ROOT_GROUP_ID,
  localLibraryScript,
  localScriptRecordId,
  nextScriptName,
  type ScriptTreeGroup,
  type ScriptWorkbenchItem,
} from "./scriptWorkbenchItems.ts";
import { resolveScriptUiText } from "./scriptFallbackText.ts";
import { closeScriptWorkbench, workbenchScriptId } from "./scriptWorkbenchSelection.ts";
import {
  clearMacroScriptInsertionContext,
  getMacroScriptInsertionContext,
} from "./macroScriptBridge.ts";

const EXPANDED_FOLDERS_KEY = "scripts.expandedFolders";

function readExpandedFolders(): Set<string> {
  const stored = isRecord(preferences.read<unknown>(PREFERENCE_SECTIONS.values, null))
    ? (preferences.read<Record<string, unknown>>(PREFERENCE_SECTIONS.values, {})[
        EXPANDED_FOLDERS_KEY
      ] ?? null)
    : null;
  return new Set(
    Array.isArray(stored)
      ? stored.filter((entry): entry is string => typeof entry === "string")
      : [],
  );
}

function writeExpandedFolders(expanded: ReadonlySet<string>): void {
  const stored = preferences.read<unknown>(PREFERENCE_SECTIONS.values, null);
  preferences.write(PREFERENCE_SECTIONS.values, {
    ...(isRecord(stored) ? stored : {}),
    [EXPANDED_FOLDERS_KEY]: [...expanded],
  });
}

function nameIssueMessageKey(kind: ScriptTreeCreateKind, issue: "empty" | "duplicate") {
  if (kind === "folder") {
    return issue === "empty"
      ? ("editorPanels.scripts.folderNameRequired" as const)
      : ("editorPanels.scripts.duplicateFolderName" as const);
  }
  return issue === "empty"
    ? ("editorPanels.scripts.scriptNameRequired" as const)
    : ("editorPanels.scripts.duplicateScriptName" as const);
}

interface ScriptListProps {
  selectedId?: string | null;
  onOpen(script: ScriptWorkbenchItem): void;
  /** Optional host-level delete coordinator (closes workbench and clears panel drafts). */
  onDeleteScript?(scriptId: string): void;
}

type ScriptRowOverlayState =
  | ScriptRowMenuState
  | {
      readonly kind: "rename";
      readonly scriptId: string;
      readonly folderId: string;
      readonly anchor: HTMLElement;
      readonly value: string;
      readonly error?: string;
    }
  | {
      readonly kind: "delete";
      readonly scriptId: string;
      readonly name: string;
      readonly anchor: HTMLElement;
    };

/** Search, foldered list, and persistent local add actions for standalone scripts. */
export function ExtensionScriptList({
  selectedId = null,
  onOpen,
  onDeleteScript,
}: ScriptListProps) {
  const { t, tRaw, language } = useTranslation();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(readExpandedFolders);
  const [selectedFolderId, setSelectedFolderId] = useState("");
  const [createPrompt, setCreatePrompt] = useState<ScriptTreeCreatePromptState | null>(null);
  const [rowOverlay, setRowOverlay] = useState<ScriptRowOverlayState | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameConfirmRef = useRef<HTMLButtonElement>(null);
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
  const templateLabel = resolveScriptUiText(
    tRaw,
    "workspace.scripts.studio.template.group",
    "Reference templates",
    "范例模板",
    undefined,
    language,
  );
  const currentFolderId = localTree.folders.some((folder) => folder.id === selectedFolderId)
    ? selectedFolderId
    : "";
  const renamePrompt = rowOverlay?.kind === "rename" ? rowOverlay : null;
  const deletePrompt = rowOverlay?.kind === "delete" ? rowOverlay : null;
  const createPromptIncomplete =
    createPrompt !== null &&
    scriptLibraryNameIssue(
      createPrompt.kind,
      createPrompt.value,
      createPrompt.folderId,
      localTree,
    ) !== null;
  const renamePromptIncomplete =
    renamePrompt !== null &&
    scriptLibraryNameIssue(
      "script",
      renamePrompt.value,
      renamePrompt.folderId,
      localTree,
      renamePrompt.scriptId,
    ) !== null;

  const renameScriptId = renamePrompt?.scriptId ?? null;
  useEffect(() => {
    if (!renameScriptId) {
      return;
    }
    const timer = window.setTimeout(() => {
      renameInputRef.current?.focus({ preventScroll: true });
      if (typeof renameInputRef.current?.select === "function") {
        renameInputRef.current.select();
      }
    }, 40);
    return () => window.clearTimeout(timer);
  }, [renameScriptId]);

  useEffect(() => {
    if (!renamePrompt?.error) {
      return;
    }
    reportValidationIssues(renameConfirmRef.current, [
      { control: renameInputRef.current, message: renamePrompt.error },
    ]);
  }, [renamePrompt]);

  const items = useMemo(() => {
    void language;
    const registered = listScriptWorkbenchItems(
      scripts,
      tRaw,
      myScriptsLabel,
      builtinLabel,
      localTree,
    );
    return appendTemplateWorkbenchItems(registered, tRaw, templateLabel, language);
  }, [builtinLabel, language, localTree, myScriptsLabel, scripts, tRaw, templateLabel]);

  const groups = useMemo(
    () =>
      buildScriptTreeGroups(
        items,
        localTree,
        normalizedQuery,
        myScriptsLabel,
        builtinLabel,
        templateLabel,
      ),
    [builtinLabel, items, localTree, myScriptsLabel, normalizedQuery, templateLabel],
  );

  const hasLibraryEntries =
    items.length > 0 || localTree.folders.length > 0 || localTree.scripts.length > 0;

  /** Update and persist the expanded folder disclosure set. */
  const updateExpanded = (mutate: (next: Set<string>) => boolean): void => {
    setExpanded((current) => {
      const next = new Set(current);
      if (!mutate(next)) {
        return current;
      }
      writeExpandedFolders(next);
      return next;
    });
  };

  const toggleGroup = (group: ScriptTreeGroup): void => {
    updateExpanded((next) => {
      if (next.has(group.expansionId)) {
        next.delete(group.expansionId);
      } else {
        next.add(group.expansionId);
      }
      return true;
    });
  };

  const expandGroup = (expansionId: string): void => {
    updateExpanded((next) => {
      if (next.has(expansionId)) {
        return false;
      }
      next.add(expansionId);
      return true;
    });
  };

  /** Open the anchored naming prompt for a folder or script. */
  const beginCreate = (
    kind: ScriptTreeCreateKind,
    event: ReactMouseEvent<HTMLButtonElement>,
  ): void => {
    setRowOverlay(null);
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

  const beginRename = (scriptId: string, anchor: HTMLElement): void => {
    const record = localLibraryScript(scriptId, localTree);
    if (!record) {
      return;
    }
    setCreatePrompt(null);
    setRowOverlay({
      kind: "rename",
      scriptId: record.id,
      folderId: record.folderId,
      anchor,
      value: record.name,
    });
  };

  const confirmRename = (): void => {
    if (!renamePrompt) {
      return;
    }
    if (!localLibraryScript(renamePrompt.scriptId, localTree)) {
      setRowOverlay(null);
      return;
    }
    const issue = scriptLibraryNameIssue(
      "script",
      renamePrompt.value,
      renamePrompt.folderId,
      localTree,
      renamePrompt.scriptId,
    );
    if (issue) {
      setRowOverlay({ ...renamePrompt, error: t(nameIssueMessageKey("script", issue)) });
      return;
    }
    renameScriptLibraryScript(renamePrompt.scriptId, renamePrompt.value.trim());
    setRowOverlay(null);
  };

  const beginDelete = (script: ScriptWorkbenchItem, anchor: HTMLElement): void => {
    if (!script.local || localScriptRecordId(script.id, localTree) === null) {
      return;
    }
    setCreatePrompt(null);
    setRowOverlay({ kind: "delete", scriptId: script.id, name: script.label, anchor });
  };

  const confirmDelete = (): void => {
    if (!deletePrompt) {
      return;
    }
    const targetId = deletePrompt.scriptId;
    if (getMacroScriptInsertionContext()?.scriptId === targetId) {
      clearMacroScriptInsertionContext();
    }
    if (onDeleteScript) {
      onDeleteScript(targetId);
    } else {
      if (workbenchScriptId() === targetId) {
        closeScriptWorkbench(null);
      }
      deleteScriptLibraryScript(targetId);
    }
    setRowOverlay(null);
  };

  const toggleRowMenu = (scriptId: string, event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    const anchor = event.currentTarget;
    const rowElement = anchor.closest<HTMLElement>(".redux-script-row") ?? anchor;
    setCreatePrompt(null);
    setRowOverlay((current) =>
      current?.kind === "menu" && current.scriptId === scriptId && !current.pointer
        ? null
        : { kind: "menu", scriptId, anchor, rowElement },
    );
  };

  const openRowContextMenu = (
    script: ScriptWorkbenchItem,
    event: ReactMouseEvent<HTMLElement>,
  ): void => {
    event.preventDefault();
    setCreatePrompt(null);
    const rowElement = event.currentTarget;
    const hasPointer =
      Number.isFinite(event.clientX) &&
      Number.isFinite(event.clientY) &&
      (event.clientX > 0 || event.clientY > 0);
    setRowOverlay({
      kind: "menu",
      scriptId: script.id,
      anchor: rowElement,
      rowElement,
      ...(hasPointer ? { pointer: { x: event.clientX, y: event.clientY } } : {}),
    });
  };

  const handleRowKeyDown = (
    script: ScriptWorkbenchItem,
    canManage: boolean,
    event: ReactKeyboardEvent<HTMLElement>,
  ): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      if (event.target === event.currentTarget) {
        event.preventDefault();
        onOpen(script);
      }
      return;
    }
    if (!canManage) {
      return;
    }
    if (event.key === "F2") {
      event.preventDefault();
      beginRename(script.id, event.currentTarget);
    } else if (event.key === "Delete") {
      event.preventDefault();
      beginDelete(script, event.currentTarget);
    }
  };

  const rawRowMenu =
    rowOverlay?.kind === "menu" && localScriptRecordId(rowOverlay.scriptId, localTree) !== null
      ? rowOverlay
      : null;
  const activeMenuItem = rawRowMenu
    ? (items.find((item) => item.id === rawRowMenu.scriptId && item.local) ?? null)
    : null;
  const activeRowMenu = activeMenuItem ? rawRowMenu : null;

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
      setCreatePrompt({ ...createPrompt, error: t(nameIssueMessageKey(createPrompt.kind, issue)) });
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
                {group.scripts.map((script) => {
                  const canManage =
                    script.local && localScriptRecordId(script.id, localTree) !== null;
                  const titleId = `redux-script-row-title-${script.id}`;
                  return (
                    <ListRow
                      as="div"
                      className="redux-script-row"
                      key={script.id}
                      role="treeitem"
                      tabIndex={0}
                      selected={selectedId === script.id}
                      aria-selected={selectedId === script.id}
                      aria-labelledby={titleId}
                      data-script-id={script.id}
                      data-local-script-id={canManage ? script.id : undefined}
                      onClick={() => {
                        if (rowOverlay?.kind === "menu") {
                          setRowOverlay(null);
                        }
                        onOpen(script);
                      }}
                      onContextMenu={
                        canManage ? (event) => openRowContextMenu(script, event) : undefined
                      }
                      onKeyDown={(event) => handleRowKeyDown(script, canManage, event)}
                    >
                      <strong id={titleId} className="redux-script-title">
                        {script.label}
                      </strong>
                      {canManage ? (
                        <IconButton
                          icon="more"
                          size="small"
                          compact
                          className="redux-script-row-menu"
                          data-script-action="row-menu"
                          label={t("workspace.welcome.moreMenu")}
                          aria-haspopup="menu"
                          aria-expanded={activeRowMenu?.scriptId === script.id}
                          onClick={(event) => toggleRowMenu(script.id, event)}
                        />
                      ) : null}
                    </ListRow>
                  );
                })}
              </TreeFolder>
            );
          })}
        </div>
      ) : (
        <div className="redux-scripts-empty">
          <EmptyState
            icon={hasLibraryEntries ? "search" : "extension"}
            title={t(
              hasLibraryEntries ? "workspace.scripts.noMatch" : "editorPanels.scripts.emptyTitle",
            )}
            description={t(
              hasLibraryEntries
                ? "editorPanels.scripts.noMatchDescription"
                : "editorPanels.scripts.empty",
            )}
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
        onCancel={() => setCreatePrompt(null)}
        onConfirm={confirmCreate}
      />
      <ScriptRowActionMenu
        menu={activeRowMenu}
        onClose={() => setRowOverlay(null)}
        onRename={() => {
          if (activeRowMenu) {
            activeRowMenu.rowElement.focus({ preventScroll: true });
            beginRename(activeRowMenu.scriptId, activeRowMenu.rowElement);
          }
        }}
        onDelete={() => {
          if (activeRowMenu && activeMenuItem) {
            activeRowMenu.rowElement.focus({ preventScroll: true });
            beginDelete(activeMenuItem, activeRowMenu.rowElement);
          }
        }}
      />
      <Popconfirm
        open={renamePrompt !== null}
        anchor={renamePrompt?.anchor ?? null}
        title={t("workspace.scripts.studio.library.rename")}
        confirmLabel={t("common.action.confirm")}
        confirmRef={renameConfirmRef}
        confirmIncomplete={Boolean(renamePrompt && (renamePromptIncomplete || renamePrompt.error))}
        onCancel={() => setRowOverlay(null)}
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
                setRowOverlay((current) =>
                  current?.kind === "rename"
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
                  setRowOverlay(null);
                }
              }}
            />
          )}
        />
      </Popconfirm>
      <Popconfirm
        open={deletePrompt !== null}
        anchor={deletePrompt?.anchor ?? null}
        title={t("workspace.scripts.studio.library.delete")}
        description={
          deletePrompt
            ? t("workspace.scripts.studio.library.confirmDelete", { name: deletePrompt.name })
            : undefined
        }
        confirmLabel={t("common.action.delete")}
        destructive
        onCancel={() => setRowOverlay(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
