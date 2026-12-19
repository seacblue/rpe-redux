/**
 * Presentation rules for the home project's detail column.
 *
 * The column is permanent: it shows the selected chart when that selection is
 * still in the current list, and the borderless welcome panel otherwise.
 * Keeping it mounted through loading, empty, and failed reads gives the project
 * one stable width instead of collapsing to a single column after the first read.
 */
import type { ProjectEntry } from "./projectEntries.ts";

/** Which surface the detail column should show for the current project. */
export type ProjectDetailState = "prompt" | "detail";

/**
 * Resolves a selection key against the current list.
 *
 * A null key or a stale key resolves to null: selection never falls back to
 * the first chart, because an implied selection would make the detail pane look
 * like loaded content the user never chose.
 */
export function resolveProjectSelection(
  entries: readonly ProjectEntry[],
  selectedKey: string | null,
): ProjectEntry | null {
  if (selectedKey === null) {
    return null;
  }
  return entries.find((entry) => entry.key === selectedKey) ?? null;
}

/**
 * The permanent detail column shows the welcome panel until a current entry is
 * selected.
 *
 * The column never hides, including for an empty project, so the page keeps
 * its two-column frame from the first paint through every read phase.
 */
export function projectDetailState(
  entries: readonly ProjectEntry[],
  selected: ProjectEntry | null,
): ProjectDetailState {
  return selected !== null && entries.some((entry) => entry.key === selected.key)
    ? "detail"
    : "prompt";
}

/**
 * Resolves the selection after a project card interaction.
 *
 * An explicit click on the already selected chart clears the selection, which
 * returns the detail column to its welcome panel. A context-menu interaction
 * never toggles: right-clicking the same chart keeps it selected.
 */
export function nextProjectSelection(
  currentKey: string | null,
  key: string,
  preview: boolean,
): string | null {
  return preview && currentKey === key ? null : key;
}

/** A real entry is the only object export, delete, and open may act on. */
export function canOperateOnProjectEntry(entry: ProjectEntry | null): entry is ProjectEntry {
  return entry !== null;
}
