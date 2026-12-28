/**
 * Owns the shortcut API anyone outside the app sees.
 *
 * Registration and explicit triggering stay on the shortcut seam; binding values
 * remain owned by the registry and are not a second dynamic public API.
 *
 * Minimal usage:
 * ```js
 * redux.shortcuts.registerCategory({ id: "plugin", title: "Plugin", order: 900 });
 * redux.shortcuts.registerShortcut({
 *   id: "plugin.ping",
 *   category: "plugin",
 *   title: "Plugin ping",
 *   scope: "app",
 *   defaults: [{ key: "P", modifiers: ["CTRL"] }],
 * });
 * ```
 */
import { shortcutRegistry } from "../shortcuts/registry.ts";
import type { ShortcutCategory, ShortcutDefinition } from "../shortcuts/types.ts";

/** Shortcut categories and definitions exposed to plugins. */
export const shortcuts = Object.freeze({
  /** Add a shortcut-editor category; returns its disposer. */
  registerCategory: (category: ShortcutCategory) => shortcutRegistry.registerCategory(category),
  /** Declare a shortcut and its default bindings; returns its disposer. */
  registerShortcut: (definition: ShortcutDefinition) =>
    shortcutRegistry.registerShortcut(definition),
  /** Trigger one registered command by id; returns false when it cannot run. */
  trigger: (id: string, input?: unknown) => shortcutRegistry.trigger(id, input),
});

export type { ShortcutCategory, ShortcutDefinition, ShortcutDisposer } from "../shortcuts/types.ts";
