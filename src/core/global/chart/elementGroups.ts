/**
 * Flat editor-owned folders for chart elements that are not judge lines.
 *
 * RPE has a native judge-line group model but no equivalent noise-area or media
 * folder fields. These names are therefore kept in Redux-owned chart extension
 * fields, while each element carries the same numeric `Group` convention used
 * by judge lines. Missing metadata reads as one implicit default folder.
 */
import type { Chart } from "./chart.ts";

/** Chart collections that support editor-owned folders. */
export type ElementGroupKind = "noiseAreas" | "mediaElements";

type ElementGroupField = "reduxNoiseAreaGroups" | "reduxMediaElementGroups";

const GROUP_NAME_FORBIDDEN = /[，,()（）]/gu;

function groupField(kind: ElementGroupKind): ElementGroupField {
  return kind === "noiseAreas" ? "reduxNoiseAreaGroups" : "reduxMediaElementGroups";
}

/** Return declared folder names; absent metadata means one unnamed folder. */
export function elementGroupNames(chart: Chart | undefined, kind: ElementGroupKind): string[] {
  const value = chart?.[groupField(kind)];
  if (!Array.isArray(value)) {
    return [""];
  }
  return value.map((name) => String(name ?? "").trim());
}

/** Resolve an element's folder index, falling back to the first folder. */
export function elementGroupIndex(element: { Group?: unknown } | undefined): number {
  const value = Number(element?.Group ?? 0);
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

/** Normalize one editor-owned folder name and reject names already in use. */
export function sanitizeElementGroupName(value: string, occupied: readonly string[] = []): string {
  const safe = value.replace(GROUP_NAME_FORBIDDEN, "").trim();
  if (!safe) {
    return "";
  }
  const occupiedKeys = new Set(occupied.map((entry) => entry.trim().toLocaleLowerCase()));
  if (!occupiedKeys.has(safe.toLocaleLowerCase())) {
    return safe;
  }
  let suffix = 2;
  let candidate = `${safe} ${suffix}`;
  while (occupiedKeys.has(candidate.toLocaleLowerCase())) {
    suffix += 1;
    candidate = `${safe} ${suffix}`;
  }
  return candidate;
}

/** Return the chart with one editor-owned folder renamed in place. */
export function renameElementGroup(
  chart: Chart,
  kind: ElementGroupKind,
  group: number,
  name: string,
): Chart {
  const field = groupField(kind);
  const names = elementGroupNames(chart, kind);
  if (!Number.isInteger(group) || group < 0 || group >= names.length) {
    throw new Error("Element folder index is out of range.");
  }
  const safe = sanitizeElementGroupName(
    name,
    names.filter((unused, index) => index !== group),
  );
  if (!safe) {
    throw new Error("Element folder name is required.");
  }
  if (safe === names[group]) {
    return chart;
  }
  const nextNames = [...names];
  nextNames[group] = safe;
  return { ...chart, [field]: nextNames };
}

/** Return the chart with one newly appended, uniquely named element folder. */
export function addElementGroup(chart: Chart, kind: ElementGroupKind, name: string): Chart {
  const field = groupField(kind);
  const names = elementGroupNames(chart, kind);
  const base = name.replace(GROUP_NAME_FORBIDDEN, "").trim() || `Folder ${names.length + 1}`;
  const candidate = sanitizeElementGroupName(base, names);
  return { ...chart, [field]: [...names, candidate] };
}
