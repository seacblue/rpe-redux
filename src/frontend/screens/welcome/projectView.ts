/**
 * The home project's presentation mode.
 *
 * It belongs to the user rather than to a chart, so it survives reopening the
 * app and lives in the welcome preference section beside the other home-screen
 * choices.
 */
import { PREFERENCE_SECTIONS, preferences } from "../../../core/state/preferences.ts";

/** How the chart project arranges its entries. */
export type ProjectView = "list" | "grid";

/** Reads the stored view mode, defaulting to the list. */
function normalize(value: unknown): ProjectView {
  if (!value || typeof value !== "object") {
    return "list";
  }
  return (value as { projectView?: unknown }).projectView === "grid" ? "grid" : "list";
}

/** Returns the persisted project view mode. */
export function getProjectView(): ProjectView {
  return normalize(preferences.read(PREFERENCE_SECTIONS.welcome, null));
}

/** Persists the view mode beside the other welcome preferences. */
export function setProjectView(view: ProjectView): void {
  const current = preferences.read<unknown>(PREFERENCE_SECTIONS.welcome, null);
  const record = current && typeof current === "object" ? (current as Record<string, unknown>) : {};
  preferences.write(PREFERENCE_SECTIONS.welcome, { ...record, projectView: view });
}
