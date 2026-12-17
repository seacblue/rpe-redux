/**
 * Clipboard shortcut declarations.
 *
 * The bindings live beside the clipboard operations they call; the shortcut
 * catalog gathers them with the other editor commands.
 */
import type { EditorShortcutDefinition } from "../shortcuts/declarations.ts";

// ------------------------------------------------------------------ shortcuts

/**
 * The clipboard keys belong to the operations they call.
 *
 * `Delete` removes the selected objects; the context-menu delete uses the same
 * action.
 */
export const clipboardShortcuts: readonly EditorShortcutDefinition[] = [
  {
    id: "edit.copy",
    category: "editor.clipboard",
    title: "shortcuts.editor.copy",
    scope: "editor",
    defaults: [{ key: "C", modifiers: ["CTRL"] }],
  },
  {
    id: "edit.copy.allLayers",
    category: "editor.clipboard",
    title: "shortcuts.editor.copyAllLayers",
    scope: "editor",
    defaults: [{ key: "C", modifiers: ["CTRL", "SHIFT"] }],
  },
  {
    id: "edit.cut",
    category: "editor.clipboard",
    title: "shortcuts.editor.cut",
    scope: "editor",
    defaults: [{ key: "X", modifiers: ["CTRL"] }],
  },
  {
    id: "edit.paste",
    category: "editor.clipboard",
    title: "shortcuts.editor.paste",
    scope: "editor",
    defaults: [{ key: "V", modifiers: ["CTRL"] }],
  },
  {
    id: "edit.paste.keepTime",
    category: "editor.clipboard",
    title: "shortcuts.editor.keepTimePaste",
    keywords: "shortcuts.keywords.keepTimePaste",
    scope: "editor",
    defaults: [{ key: "V", modifiers: ["CTRL", "SHIFT"] }],
  },
  {
    id: "edit.paste.mirror",
    category: "editor.clipboard",
    title: "shortcuts.editor.mirrorPaste",
    keywords: "shortcuts.keywords.mirrorPaste",
    scope: "editor",
    defaults: [{ key: "B", modifiers: ["CTRL"] }],
  },
  {
    id: "edit.paste.keepTimeMirror",
    category: "editor.clipboard",
    title: "shortcuts.editor.keepTimeMirrorPaste",
    keywords: "shortcuts.keywords.keepTimeMirrorPaste",
    scope: "editor",
    // RPE's combined modifier; the editor can bind it from the shortcut editor.
    defaults: [],
  },
  {
    id: "edit.clipboard.jumpStart",
    category: "editor.clipboard",
    title: "shortcuts.editor.clipboardJumpStart",
    keywords: "shortcuts.keywords.clipboardJumpStart",
    scope: "editor",
    // The CLI and settings page can assign a key; navigation stays unbound by
    // default so the left-hand editing layout is unchanged.
    defaults: [],
  },
  {
    id: "edit.clipboard.jumpEnd",
    category: "editor.clipboard",
    title: "shortcuts.editor.clipboardJumpEnd",
    keywords: "shortcuts.keywords.clipboardJumpEnd",
    scope: "editor",
    defaults: [],
  },
  {
    id: "edit.clipboard.clear",
    category: "editor.clipboard",
    title: "shortcuts.editor.clearClipboard",
    scope: "editor",
    defaults: [{ key: "DELETE", modifiers: ["CTRL", "SHIFT"] }],
  },
  {
    id: "edit.delete",
    category: "editor.editing",
    title: "shortcuts.editor.delete",
    scope: "editor",
    defaults: [{ key: "D" }, { key: "DELETE" }],
  },
];
