/**
 * One collapsible judge-line folder shared by the toolbar picker and multi-line
 * pane. It reuses the Inspector line tree's folder primitive so disclosure,
 * icon, title, spacing, and guide geometry stay on one visual contract while
 * retaining the selector's batch-selection behavior.
 */
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { Button } from "../../../../design/components/button/Button.tsx";
import { TreeFolder } from "../../../../design/patterns/tree/TreeFolder.tsx";
import { useTranslation } from "../../../../i18n/react.ts";
import { handleFolderTitleClick } from "../../../../design/patterns/tree/folderTitleClick.ts";

export interface LineSelectionFolderProps {
  name: string;
  folded: boolean;
  all: boolean;
  /** Number of selected rows, used only to distinguish all/some/none. */
  picked: number;
  groupAction: string;
  onToggle(): void;
  onSelect(): void;
  children: ReactNode;
}

/** A selector folder with the Inspector tree's anatomy and batch-select name. */
export function LineSelectionFolder({
  name,
  folded,
  all,
  picked,
  groupAction,
  onToggle,
  onSelect,
  children,
}: LineSelectionFolderProps) {
  const { t } = useTranslation();
  /** Toggle the folder immediately from its disclosure control. */
  const toggleFolder = () => {
    onToggle();
  };
  /** Route ordinary title clicks to disclosure and Ctrl-clicks to group selection. */
  const handleTitleClick = (event: ReactMouseEvent<HTMLButtonElement>) =>
    handleFolderTitleClick(event, onToggle, onSelect);
  return (
    <TreeFolder
      label={name}
      className="line-folder line-selection-folder"
      selected={all}
      folded={folded}
      headerClassName="line-folder-header"
      bodyClassName="line-folder-body"
      rowsClassName="line-folder-rows line-selection-children"
      reserveDragSpace={false}
      icon="folder"
      name={
        <Button
          type="button"
          variant="plain"
          className="redux-tree-folder-name line-selection-group-name"
          aria-label={groupAction}
          aria-pressed={all}
          data-tip-desc={groupAction}
          onClick={handleTitleClick}
        >
          {name}
        </Button>
      }
      onToggle={toggleFolder}
      onFolderClick={onToggle}
      expandLabel={t("chrome.toolbar.lineSelectionExpand", { name })}
      collapseLabel={t("chrome.toolbar.lineSelectionCollapse", { name })}
      data-state={all ? "all" : picked > 0 ? "some" : "none"}
    >
      {children}
    </TreeFolder>
  );
}
