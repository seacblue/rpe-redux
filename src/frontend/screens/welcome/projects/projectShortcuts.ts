/**
 * Home-project navigation shortcuts.
 *
 * Q selects the previous visible chart and E the next. They are app-scoped
 * because the home screen has no editor workspace, and they stay inert while a
 * dialog, menu, control popup, or text field owns the keyboard.
 */
import { SHORTCUT_CATEGORIES } from "../../../../core/shortcuts/categories.ts";
import { shortcutRegistry } from "../../../../core/shortcuts/registry.ts";
import type { ShortcutContext, ShortcutDisposer } from "../../../../core/shortcuts/types.ts";

/** Stable ids so the shortcut editor can rebind both commands. */
export const LIBRARY_SHORTCUT_IDS = Object.freeze({
  previous: "project.previous",
  next: "project.next",
  seekBackward: "project.seekBackward",
  seekForward: "project.seekForward",
});

/** The list walk the two bindings invoke. */
export interface ProjectShortcutHandlers {
  previous(): void;
  next(): void;
}

/** The two home-preview transport actions bound to the horizontal arrows. */
export interface ProjectPreviewShortcutHandlers {
  seekBackward(): void;
  seekForward(): void;
}

let projectCategoryUsers = 0;
let ownedProjectCategoryDisposer: ShortcutDisposer | null = null;

/** Shares the workspace category between the project list and preview transport. */
function acquireProjectCategory(): { id: string; release(): void } {
  if (
    projectCategoryUsers === 0 &&
    !shortcutRegistry.hasCategory(SHORTCUT_CATEGORIES.workspace.id)
  ) {
    ownedProjectCategoryDisposer = shortcutRegistry.registerCategory(
      SHORTCUT_CATEGORIES.workspace,
    ).dispose;
  }
  projectCategoryUsers += 1;
  return {
    id: SHORTCUT_CATEGORIES.workspace.id,
    release: () => {
      projectCategoryUsers = Math.max(0, projectCategoryUsers - 1);
      if (projectCategoryUsers === 0) {
        ownedProjectCategoryDisposer?.();
        ownedProjectCategoryDisposer = null;
      }
    },
  };
}

/** Whether a home shortcut may claim the current keyboard event. */
function projectShortcutAvailable(context: ShortcutContext): boolean {
  return context.atHome && !context.textEntry && context.surface === null;
}

/** Registers Q/E beside the other workspace commands; returns their disposer. */
export function registerProjectShortcuts(handlers: ProjectShortcutHandlers): ShortcutDisposer {
  const category = acquireProjectCategory();
  const disposePrevious = shortcutRegistry.registerShortcut({
    id: LIBRARY_SHORTCUT_IDS.previous,
    category: category.id,
    title: "shortcuts.project.previous",
    defaults: [{ key: "Q" }],
    scope: "app",
    // The editor uses Q for placing a Tap; the two never run together, and the
    // shortcut editor should not call the pair a mistake.
    shared: true,
    when: projectShortcutAvailable,
    run: () => handlers.previous(),
  });
  const disposeNext = shortcutRegistry.registerShortcut({
    id: LIBRARY_SHORTCUT_IDS.next,
    category: category.id,
    title: "shortcuts.project.next",
    defaults: [{ key: "E" }],
    scope: "app",
    shared: true,
    when: projectShortcutAvailable,
    run: () => handlers.next(),
  });
  return () => {
    disposePrevious();
    disposeNext();
    category.release();
  };
}

/** Registers five-second preview seeking beside the home-project commands. */
export function registerProjectPreviewShortcuts(
  handlers: ProjectPreviewShortcutHandlers,
): ShortcutDisposer {
  const category = acquireProjectCategory();
  const disposeBackward = shortcutRegistry.registerShortcut({
    id: LIBRARY_SHORTCUT_IDS.seekBackward,
    category: category.id,
    title: "shortcuts.project.seekBackward",
    defaults: [{ key: "ArrowLeft" }],
    scope: "app",
    shared: true,
    when: projectShortcutAvailable,
    run: () => handlers.seekBackward(),
  });
  const disposeForward = shortcutRegistry.registerShortcut({
    id: LIBRARY_SHORTCUT_IDS.seekForward,
    category: category.id,
    title: "shortcuts.project.seekForward",
    defaults: [{ key: "ArrowRight" }],
    scope: "app",
    shared: true,
    when: projectShortcutAvailable,
    run: () => handlers.seekForward(),
  });
  return () => {
    disposeBackward();
    disposeForward();
    category.release();
  };
}
