/**
 * Frontend-facing timeline grid color preset state.
 *
 * The preset is independent of the interface theme. Unmodified grid color rows
 * derive from the selected preset; changing it clears per-row overrides so all
 * colors move together. A user-edited row remains an explicit override until
 * the preset changes or that row is reset.
 */
import {
  TIMELINE_GRID_COLORS,
  normalizeTimelineGridColorPreset,
  timelineGridColorKey,
  timelineGridPresetColor,
  type TimelineGridColorPreset,
} from "../../../core/settings/timelineGridColors.ts";
import "../../../core/settings/features/index.ts";
import { values } from "../../../core/state/values.ts";

export const TIMELINE_GRID_COLOR_PRESET_KEY = "timeline-grid-color-preset";

/** Read the persisted preset, normalizing missing or stale values to classic. */
export function storedTimelineGridColorPreset(): TimelineGridColorPreset {
  return normalizeTimelineGridColorPreset(values.byId.get(TIMELINE_GRID_COLOR_PRESET_KEY));
}

/** The preset-backed default for one timeline grid color row, or undefined. */
export function timelineGridPresetDefault(
  key: string,
  preset: TimelineGridColorPreset = storedTimelineGridColorPreset(),
): string | undefined {
  const entry = TIMELINE_GRID_COLORS.find(
    ([denominator]) => timelineGridColorKey(denominator) === key,
  );
  return entry ? timelineGridPresetColor(preset, entry[0]) : undefined;
}

/** Drop every per-row override so the preset's colors take effect. */
export function resetTimelineGridColorOverrides(): void {
  for (const [denominator] of TIMELINE_GRID_COLORS) {
    const key = timelineGridColorKey(denominator);
    if (values.byId.has(key)) {
      values.byId.reset(key);
    }
  }
}

/** Commit a preset choice and clear row overrides; used by onboarding and tests. */
export function applyTimelineGridColorPreset(preset: TimelineGridColorPreset): void {
  resetTimelineGridColorOverrides();
  values.byId.setUser(TIMELINE_GRID_COLOR_PRESET_KEY, preset);
}

let appliedPreset: TimelineGridColorPreset | null = null;

/**
 * Clear row overrides when another writer changes the preset while the editor
 * is running. The first observation only records the startup preset.
 */
export function syncTimelineGridColorPresetOverrides(): void {
  const current = storedTimelineGridColorPreset();
  const previous = appliedPreset;
  appliedPreset = current;
  if (previous !== null && previous !== current) {
    resetTimelineGridColorOverrides();
  }
}
