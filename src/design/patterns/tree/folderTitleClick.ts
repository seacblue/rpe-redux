/** Folder title clicks fold normally and use Ctrl-click for group selection. */
export interface FolderTitleClickEvent {
  ctrlKey: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

/** Apply one title click without allowing the shared heading to handle it again. */
export function handleFolderTitleClick(
  event: FolderTitleClickEvent,
  onToggle: () => void,
  onSelect: () => void,
): void {
  event.stopPropagation();
  if (event.ctrlKey) {
    event.preventDefault();
    onSelect();
    return;
  }
  onToggle();
}
