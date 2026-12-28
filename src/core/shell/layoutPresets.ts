/**
 * The layout preset registry: package-contributed arrangements of the shell.
 *
 * A preset is data. It names an ordering for the registered toolbar and rail
 * entries and a bounded scale for each shell region; applying it writes the
 * same layout preferences the interactive layout editor owns. The host keeps
 * the storage, the bounds, and the fallback for entries a preset does not name.
 */
import { ApiProtocolError } from "../contracts/result.ts";
import "../settings/features/layout.ts";
import { PREFERENCE_SECTIONS, readPreference, writePreference } from "../state/preferences.ts";
import { values } from "../state/values.ts";
import type { LayoutSurfaceId } from "./layoutArrangement.ts";
import { commitSurfaceArrangement } from "./layoutArrangementStore.ts";
import { parseLayoutPreset, type LayoutPresetDefinition } from "./layoutPresetSchema.ts";
import { formatScale, LAYOUT_REGIONS, type LayoutRegionId } from "./layoutProportions.ts";

export { parseLayoutPreset } from "./layoutPresetSchema.ts";
export type { LayoutPresetDefinition } from "./layoutPresetSchema.ts";

/** The layout preference key that records the last applied preset. */
export const LAYOUT_PRESET_PREFERENCE_KEY = "preset";

const SURFACES: readonly LayoutSurfaceId[] = ["toolbar", "sidebar"];
const REGIONS: readonly LayoutRegionId[] = [
  "toolbar",
  "statusbar",
  "inspector",
  "sidebar",
  "progress",
];

/** Read-only description of one registered layout preset. */
export interface LayoutPresetInfo {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  /** The package that registered the preset, or `builtin` for a host preset. */
  readonly owner?: string;
}

interface RegisteredLayoutPreset {
  readonly definition: LayoutPresetDefinition;
  readonly owner?: string;
}

const presets = new Map<string, RegisteredLayoutPreset>();
const listeners = new Set<() => void>();

/** Announce that the registered preset set changed. */
function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Summarize one registered preset without exposing its mutable definition. */
function summaryOf(id: string, entry: RegisteredLayoutPreset): LayoutPresetInfo {
  const { name, description } = entry.definition;
  return Object.freeze({
    id,
    name,
    ...(description === undefined ? {} : { description }),
    ...(entry.owner === undefined ? {} : { owner: entry.owner }),
  });
}

/** Every registered preset, built-ins first and then by display name. */
export function layoutPresetInfos(): readonly LayoutPresetInfo[] {
  return Object.freeze(
    [...presets.entries()]
      .sort(
        ([leftId, left], [rightId, right]) =>
          Number(right.owner === "builtin") - Number(left.owner === "builtin") ||
          left.definition.name.localeCompare(right.definition.name) ||
          leftId.localeCompare(rightId),
      )
      .map(([id, entry]) => summaryOf(id, entry)),
  );
}

/** Read one registered preset's public summary. */
export function getLayoutPresetInfo(id: string): LayoutPresetInfo | undefined {
  const entry = presets.get(id);
  return entry === undefined ? undefined : summaryOf(id, entry);
}

/**
 * Register or replace one preset for an owner.
 *
 * A different owner may not replace the id; the returned disposer removes the
 * preset only when this registration is still the installed one. `owner` is
 * omitted for host-owned presets, is the Extension id for Extension presets,
 * and is `theme:<themeId>` for a preset carried by a theme package.
 */
export function registerLayoutPreset(definition: unknown, owner?: string): () => void {
  const parsed = parseLayoutPreset(definition);
  const existing = presets.get(parsed.id);
  if (existing !== undefined && existing.owner !== owner) {
    throw new ApiProtocolError("conflict", `Layout preset id is already registered: ${parsed.id}`);
  }
  const entry: RegisteredLayoutPreset = {
    definition: parsed,
    ...(owner === undefined ? {} : { owner }),
  };
  presets.set(parsed.id, entry);
  notify();
  return () => {
    if (presets.get(parsed.id) === entry) {
      presets.delete(parsed.id);
      notify();
    }
  };
}

/** Observe additions, replacements, and removals of layout presets. */
export function subscribeLayoutPresets(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The id stored as the last applied preset, or null when none was applied. */
export function activeLayoutPreset(): string | null {
  const stored = readPreference<Record<string, unknown>>(PREFERENCE_SECTIONS.layout, {});
  const value = stored[LAYOUT_PRESET_PREFERENCE_KEY];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Apply one registered preset to the saved shell layout.
 *
 * Ordering is written through the same per-surface preference keys the layout
 * editor saves, and scales through the same setting values the splitters and
 * General → Interface rows read. Entries a preset does not name keep the
 * resolver's authored fallback, so installing an unrelated Extension still
 * makes its command reachable.
 */
export function applyLayoutPreset(id: string): void {
  const entry = presets.get(id);
  if (entry === undefined) {
    throw new ApiProtocolError("not_found", `Layout preset is not registered: ${id}`);
  }
  const { arrangement, scales } = entry.definition;
  if (arrangement !== undefined) {
    for (const surface of SURFACES) {
      const surfaceLayout = arrangement[surface];
      if (surfaceLayout !== undefined) {
        commitSurfaceArrangement(surface, { [surface]: surfaceLayout });
      }
    }
  }
  if (scales !== undefined) {
    for (const regionId of REGIONS) {
      const scale = scales[regionId];
      const key = LAYOUT_REGIONS[regionId].key;
      if (scale !== undefined && values.byId.has(key)) {
        values.byId.set(key, formatScale(scale));
      }
    }
  }
  const section = readPreference<Record<string, unknown>>(PREFERENCE_SECTIONS.layout, {});
  writePreference(PREFERENCE_SECTIONS.layout, {
    ...section,
    [LAYOUT_PRESET_PREFERENCE_KEY]: id,
  });
}
