/**
 * Focus classification helpers for the shortcut dispatcher.
 *
 * These checks use only a small surface of a DOM target, so every member is
 * optional. Real event targets, elements, and hand-written test doubles can all
 * be passed in.
 */
export interface ShortcutTarget {
  isContentEditable?: boolean;
  type?: string;
  closest?: (selector: string) => ShortcutTarget | null;
  blur?: () => void;
}

/** Whether the target accepts free text, including textareas and role=textbox. */
export function isTextEntry(target: ShortcutTarget | null | undefined): boolean {
  if (
    target?.isContentEditable ||
    target?.closest?.('textarea,[contenteditable="true"],[role="textbox"]')
  ) {
    return true;
  }
  const input = target?.closest?.("input");
  return Boolean(
    input &&
    !["button", "submit", "reset", "checkbox", "radio", "range", "file", "color"].includes(
      input.type ?? "",
    ),
  );
}

/** Whether the target is a text-entry field whose keystrokes are literal typing. */
export function isTypingText(target: ShortcutTarget | null | undefined): boolean {
  if (
    target?.isContentEditable ||
    target?.closest?.('textarea,[contenteditable="true"],[role="textbox"]')
  ) {
    return true;
  }
  const input = target?.closest?.("input");
  return Boolean(
    input && ["text", "search", "url", "email", "password", "tel"].includes(input.type ?? ""),
  );
}

/** Native dialogs and their ARIA equivalents own Tab traversal. */
export function isDialogSurface(target: ShortcutTarget | null | undefined): boolean {
  return Boolean(target?.closest?.('dialog[open],[role="dialog"],[role="listbox"]'));
}

/**
 * Whether focus sits on a surface that owns the keyboard outright.
 *
 * Dialogs, ARIA dialogs, and comboboxes pause the workspace and editor scopes.
 * Listboxes do the same while they are pickers: an open list owns arrow and
 * Space selection. A listbox that marks itself as inline is part of its page
 * instead, so a focused row cannot swallow transport keys such as Space.
 * Controls that declare `data-owns-shortcut-keys` (a compact field trigger that
 * opens a dialog) also keep their native Enter/Space activation while focused.
 * Inside an Extension surface, interactive form controls also block global
 * shortcuts without bypassing the picker listbox and combobox guards.
 */
export function isShortcutBlockingSurface(target: ShortcutTarget | null | undefined): boolean {
  if (target?.closest?.('dialog[open],[role="dialog"]')) {
    return true;
  }
  // Inspector controls own their local field order, including the Tab route
  // between form fields and resource rows. The page scope itself must remain a
  // transparent keyboard target: after a chart edit the Inspector may hold
  // focus while Arrow/Q/R/Ctrl+Z still belong to the editor. Only block real
  // controls inside the page so their native activation and roving keys win.
  if (
    target?.closest?.(".inspector") &&
    target?.closest?.(
      'button,input,select,textarea,a[href],[contenteditable="true"],[role="button"],[role="checkbox"],[role="radio"]',
    )
  ) {
    return true;
  }
  if (target?.closest?.("[data-owns-shortcut-keys]")) {
    return true;
  }
  if (target?.closest?.('[role="listbox"]:not([data-inline-shortcut-surface])')) {
    return true;
  }
  if (target?.closest?.('[role="combobox"]')) {
    return true;
  }
  if (target?.closest?.("[data-redux-extension-scope]")) {
    return Boolean(target.closest('input,select,textarea,button,[contenteditable="true"]'));
  }
  return false;
}

/** Drops focus from buttons and selects so a shortcut does not re-trigger them. */
export function releaseShortcutFocus(target: ShortcutTarget | null | undefined): void {
  if (target?.closest?.("[data-redux-extension-scope]")) {
    return;
  }
  if (!isTypingText(target) && target?.closest?.("input,select,button")) {
    target.blur?.();
  }
}

/**
 * Whether a focus event names the window itself.
 *
 * A capture-phase listener on the window also receives `blur` from focused
 * child controls. Held keyboard input must survive those element-level moves.
 */
export function isWindowBlur(target: EventTarget | null, windowTarget: EventTarget): boolean {
  return target === windowTarget;
}
