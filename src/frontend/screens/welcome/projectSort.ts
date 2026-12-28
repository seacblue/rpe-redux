/**
 * The home project's sort field and direction.
 *
 * Sorting belongs to the user rather than to a chart, so it survives reopening
 * the app beside the other welcome-screen preferences.
 */
import type {
  DocumentSortDirection,
  DocumentSortField,
} from "../../../core/global/documentStore/client.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../../core/state/preferences.ts";

/** The field and direction the sidecar uses for the home project listing. */
export interface ProjectSort {
  field: DocumentSortField;
  direction: DocumentSortDirection;
}

const FIELDS: readonly DocumentSortField[] = ["updated", "created", "name", "composer", "charter"];

/** Text fields read naturally A–Z; timestamps read newest first. */
export function defaultProjectDirection(field: DocumentSortField): DocumentSortDirection {
  return field === "updated" || field === "created" ? "desc" : "asc";
}

/** Narrows a stored value to a known sort field, defaulting to `updated`. */
function fieldOf(value: unknown): DocumentSortField {
  return FIELDS.includes(value as DocumentSortField) ? (value as DocumentSortField) : "updated";
}

/** Reads the welcome preference record, or an empty object. */
function welcomeRecord(): Record<string, unknown> {
  const value = preferences.read<unknown>(PREFERENCE_SECTIONS.welcome, null);
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** Read the persisted sort, falling back to the modified timestamp. */
export function getProjectSort(): ProjectSort {
  const record = welcomeRecord();
  const field = fieldOf(record.projectSort);
  const direction =
    record.projectSortDirection === "asc" || record.projectSortDirection === "desc"
      ? record.projectSortDirection
      : defaultProjectDirection(field);
  return { field, direction };
}

/** Persist the selected sort beside the other home-screen preferences. */
export function setProjectSort(sort: ProjectSort): void {
  preferences.write(PREFERENCE_SECTIONS.welcome, {
    ...welcomeRecord(),
    projectSort: sort.field,
    projectSortDirection: sort.direction,
  });
}
