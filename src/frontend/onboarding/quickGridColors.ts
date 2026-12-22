/** First-run grid color presets offered after the basic parameters and theme steps. */
import {
  normalizeTimelineGridColorPreset,
  type TimelineGridColorPreset,
} from "../../core/settings/timelineGridColors.ts";

export const FIRST_RUN_GRID_COLOR_PRESETS = ["classic", "rpe-classic"] as const;

export type FirstRunGridColorPreset = TimelineGridColorPreset;

/** Default the choice to the user's currently stored grid preset. */
export function firstRunGridPresetFor(value: unknown): FirstRunGridColorPreset {
  return normalizeTimelineGridColorPreset(value);
}
