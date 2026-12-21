/** The two built-in themes offered by the first-run setup wizard. */
import type { Theme } from "../../core/theme/themes.ts";

/** Theme ids offered by the second first-run step. */
export const FIRST_RUN_THEMES = ["dark", "rpe-classic"] as const;

/** A theme choice the setup wizard can persist. */
export type FirstRunTheme = (typeof FIRST_RUN_THEMES)[number];

/** Coerce an existing selection to one of the two wizard choices. */
export function firstRunThemeFor(theme: Theme): FirstRunTheme {
  return theme === "rpe-classic" ? "rpe-classic" : "dark";
}
