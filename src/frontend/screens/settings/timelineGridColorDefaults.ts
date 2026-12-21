/**
 * Theme-backed defaults for the timeline's beat/subdivision line colors.
 *
 * Most themes keep the editor's own colour table. RPE Classic is calibrated to
 * its palette instead: full-beat lines are red and every subdivision or
 * fallback line is green. A user-chosen colour remains an explicit override in
 * the settings store.
 */
import {
  TIMELINE_GRID_COLORS,
  timelineGridColorKey,
  type TimelineGridDenominator,
} from "../../../core/settings/timelineGridColors.ts";
import { PREFERENCE_SECTIONS, preferences } from "../../../core/state/preferences.ts";

/** Themes whose timeline grid defaults follow their palette tokens. */
const PALETTE_GRID_THEMES: ReadonlySet<string> = new Set(["rpe-classic"]);

/** Read the stored theme id without loading the browser-only theme registry. */
function storedThemeId(): string {
  const value = preferences.read(PREFERENCE_SECTIONS.appearance, "dark");
  return typeof value === "string" ? value : "dark";
}

/** RPE Classic's palette values for the timeline grid rows. */
const RPE_CLASSIC_GRID_DEFAULTS: Readonly<Record<TimelineGridDenominator, string>> = {
  "1": "#c80000",
  "2": "#00c800",
  "3": "#00c800",
  "4": "#00c800",
  "6": "#00c800",
  "8": "#00c800",
  "12": "#00c800",
  "16": "#00c800",
  default: "#00c800",
};

/** Whether a setting key is one of the timeline grid-colour rows. */
export function isTimelineGridColorKey(key: string): boolean {
  return TIMELINE_GRID_COLORS.some(([denominator]) => timelineGridColorKey(denominator) === key);
}

/** Whether the active theme supplies defaults for timeline grid-colour rows. */
export function usesThemeTimelineGridColors(
  key: string,
  themeId: string = storedThemeId(),
): boolean {
  return PALETTE_GRID_THEMES.has(themeId) && isTimelineGridColorKey(key);
}

/** The active theme's colour for one timeline grid-colour setting, when themed. */
export function timelineGridThemeDefault(
  key: string,
  themeId: string = storedThemeId(),
): string | undefined {
  if (!usesThemeTimelineGridColors(key, themeId)) {
    return undefined;
  }
  const entry = TIMELINE_GRID_COLORS.find(
    ([denominator]) => timelineGridColorKey(denominator) === key,
  );
  return entry ? RPE_CLASSIC_GRID_DEFAULTS[entry[0]] : undefined;
}
