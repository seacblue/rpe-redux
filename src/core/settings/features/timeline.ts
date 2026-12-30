/**
 * The Editor settings category: timeline layout and wheel, pointer aids, event
 * rendering, and beat-line appearance.
 *
 * The category is the task-oriented home for interaction while editing. Visual
 * defaults for judge lines and notes live under Appearance so they remain
 * global to the chart renderer.
 */
import { settingsRegistry } from "../settings.ts";
import type { SettingDefinition } from "../types.ts";
import type { SettingsNavigation } from "../types.ts";
import {
  TIMELINE_GRID_COLORS,
  TIMELINE_GRID_HIGHLIGHT_COLOR,
  TIMELINE_VERTICAL_GRID_COLORS,
  timelineGridColorKey,
  timelineGridHighlightColorKey,
  timelineVerticalGridColorKey,
} from "../timelineGridColors.ts";
import {
  EXCLUSIVE_TIMELINE_WIDTH_MAX,
  EXCLUSIVE_TIMELINE_WIDTH_MIN,
  MULTI_LINE_WINDOW_WIDTH_DEFAULT,
  MULTI_LINE_WINDOW_WIDTH_MAX,
  MULTI_LINE_WINDOW_WIDTH_MIN,
} from "../../edit/timeline/timelineCoordinates.ts";
import { DEFAULT_NOTE_OVERLAP_THRESHOLD } from "../../edit/timeline/noteOverlap.ts";

const EditorSettingsNavigation: SettingsNavigation = {
  key: "editor",
  label: "settings.category.editor.label",
  icon: "pencil",
  order: 30,
};

const EditorSettingsSubPages: SettingsNavigation[] = [
  {
    key: "editor.timeline",
    parent: "editor",
    label: "settings.group.timeline",
    icon: "clock",
    order: 10,
  },
  {
    key: "editor.pointer",
    parent: "editor",
    label: "settings.group.pointer",
    icon: "select",
    order: 20,
  },
  {
    key: "editor.events",
    parent: "editor",
    label: "settings.group.events",
    icon: "bezier",
    order: 30,
  },
  {
    key: "editor.beat-lines",
    parent: "editor",
    label: "settings.group.beatLines",
    icon: "grid",
    order: 40,
  },
];

const TIMELINE_SUBDIVISION_COLORS: SettingDefinition[] = TIMELINE_GRID_COLORS.map(
  ([denominator, defaultColor, label]) => ({
    key: timelineGridColorKey(denominator),
    navigation: "editor.beat-lines",
    group: "settings.group.beatLines",
    label: label as SettingDefinition["label"],
    control: "color",
    default: defaultColor,
  }),
);

/** Selects the timeline grid palette independently of the interface theme. */
const TIMELINE_GRID_COLOR_PRESET: SettingDefinition = {
  key: "timeline-grid-color-preset",
  navigation: "editor.beat-lines",
  group: "settings.group.beatLines",
  label: "settings.field.timeline-grid-color-preset.label",
  keywords: "settings.keywords.timeline-grid-color-preset",
  control: "select",
  default: "classic",
  options: [
    {
      value: "classic",
      label: "settings.option.timeline-grid-color-preset.classic",
    },
    {
      value: "rpe-classic",
      label: "settings.option.timeline-grid-color-preset.rpeClassic",
    },
  ],
};

const TIMELINE_VERTICAL_COLORS: SettingDefinition[] = TIMELINE_VERTICAL_GRID_COLORS.map(
  ([role, defaultColor, label, description]) => ({
    key: timelineVerticalGridColorKey(role),
    navigation: "editor.beat-lines",
    group: "settings.group.beatLines",
    label: label as SettingDefinition["label"],
    description: description as SettingDefinition["description"],
    control: "color",
    default: defaultColor,
  }),
);

const TimelineSettingsSchema: SettingDefinition[] = [
  {
    key: "timeline-exclusive-width",
    navigation: "editor.timeline",
    group: "settings.group.timelineLayout",
    label: "settings.field.timeline-exclusive-width.label",
    keywords: "settings.keywords.timeline-exclusive-width",
    control: "range",
    default: 75,
    min: EXCLUSIVE_TIMELINE_WIDTH_MIN,
    max: EXCLUSIVE_TIMELINE_WIDTH_MAX,
    step: 1,
  },
  {
    key: "timeline-stretch-bar-enabled",
    navigation: "editor.timeline",
    group: "settings.group.timelineLayout",
    label: "settings.field.timeline-stretch-bar-enabled.label",
    keywords: "settings.keywords.timeline-stretch-bar-enabled",
    control: "toggle",
    default: true,
  },
  {
    key: "timeline-scrubber-waveform-enabled",
    navigation: "editor.timeline",
    group: "settings.group.timelineLayout",
    label: "settings.field.timeline-scrubber-waveform-enabled.label",
    keywords: "settings.keywords.timeline-scrubber-waveform-enabled",
    control: "toggle",
    default: false,
  },
  {
    key: "multi-edit-history-limit",
    navigation: "editor.timeline",
    group: "settings.group.timelineLayout",
    label: "settings.field.multi-edit-history-limit.label",
    control: "number",
    default: 100,
    min: 10,
    max: 100,
    step: 10,
  },
  {
    key: "multi-line-merge-notes",
    navigation: "editor.timeline",
    group: "settings.group.timelineLayout",
    label: "settings.field.multi-line-merge-notes.label",
    keywords: "settings.keywords.multi-line-merge-notes",
    control: "toggle",
    default: true,
  },
  {
    key: "multi-line-note-line-numbers",
    navigation: "editor.timeline",
    group: "settings.group.timelineLayout",
    label: "settings.field.multi-line-note-line-numbers.label",
    keywords: "settings.keywords.multi-line-note-line-numbers",
    control: "toggle",
    default: true,
    enabledWhen: { key: "multi-line-merge-notes", equals: true },
  },
  {
    key: "timeline-undo-jump",
    navigation: "editor.timeline",
    group: "settings.group.timelineLayout",
    label: "settings.field.timeline-undo-jump.label",
    keywords: "settings.keywords.timeline-undo-jump",
    control: "toggle",
    default: false,
  },
  {
    key: "scroll-speed",
    navigation: "editor.timeline",
    group: "settings.group.wheel",
    label: "settings.field.scroll-speed.label",
    keywords: "settings.keywords.scroll-speed",
    control: "range",
    default: 5,
    min: 0.1,
    max: 100,
    step: 0.1,
  },
  {
    key: "scroll-acceleration",
    navigation: "editor.timeline",
    group: "settings.group.wheel",
    label: "settings.field.scroll-acceleration.label",
    description: "settings.field.scroll-acceleration.description",
    keywords: "settings.keywords.scroll-acceleration",
    control: "toggle",
    default: false,
  },
  {
    key: "key-press-label-enabled",
    navigation: "editor.pointer",
    group: "settings.group.pointer",
    label: "settings.field.key-press-label-enabled.label",
    keywords: "settings.keywords.key-press-label-enabled",
    control: "toggle",
    default: false,
  },
  {
    key: "mouse-trail-enabled",
    navigation: "editor.pointer",
    group: "settings.group.pointer",
    label: "settings.field.mouse-trail-enabled.label",
    keywords: "settings.keywords.mouse-trail-enabled",
    control: "toggle",
    default: false,
  },
  {
    key: "hover-guides-enabled",
    navigation: "editor.pointer",
    group: "settings.group.pointer",
    label: "settings.field.hover-guides-enabled.label",
    keywords: "settings.keywords.hover-guides-enabled",
    control: "toggle",
    default: true,
  },
  {
    key: "nearby-guides-only-enabled",
    navigation: "editor.pointer",
    group: "settings.group.pointer",
    label: "settings.field.nearby-guides-only-enabled.label",
    keywords: "settings.keywords.nearby-guides-only-enabled",
    control: "toggle",
    default: false,
  },
  {
    key: "timeline-density-bars-enabled",
    navigation: "editor.timeline",
    group: "settings.group.overview",
    label: "settings.field.timeline-density-bars-enabled.label",
    keywords: "settings.keywords.timeline-density-bars-enabled",
    control: "toggle",
    default: true,
  },
  {
    key: "timeline-overview-strip-width",
    navigation: "editor.timeline",
    group: "settings.group.overview",
    label: "settings.field.timeline-overview-strip-width.label",
    keywords: "settings.keywords.timeline-overview-strip-width",
    control: "range",
    default: 24,
    min: 8,
    max: 48,
    step: 1,
    enabledWhen: { key: "timeline-density-bars-enabled", equals: true },
  },
  {
    key: "timeline-hover-preview-enabled",
    navigation: "editor.timeline",
    group: "settings.group.overview",
    label: "settings.field.timeline-hover-preview-enabled.label",
    keywords: "settings.keywords.timeline-hover-preview-enabled",
    control: "toggle",
    default: false,
    enabledWhen: { key: "timeline-density-bars-enabled", equals: true },
  },
  {
    key: "timeline-clipboard-range-bars-enabled",
    navigation: "editor.timeline",
    group: "settings.group.overview",
    label: "settings.field.timeline-clipboard-ghost-enabled.label",
    keywords: "settings.keywords.timeline-clipboard-ghost-enabled",
    control: "toggle",
    default: true,
    enabledWhen: { key: "timeline-density-bars-enabled", equals: true },
  },
  {
    key: "timeline-clipboard-ghost-opacity",
    navigation: "editor.timeline",
    group: "settings.group.overview",
    label: "settings.field.timeline-clipboard-ghost-opacity.label",
    keywords: "settings.keywords.timeline-clipboard-ghost-opacity",
    control: "range",
    default: 0.2,
    min: 0,
    max: 1,
    step: 0.01,
    percentage: true,
    enabledWhen: { key: "timeline-clipboard-range-bars-enabled", equals: true },
  },
  {
    key: "note-nearby-merge-enabled",
    navigation: "editor.timeline",
    group: "settings.group.noteOverlap",
    label: "settings.field.note-nearby-merge-enabled.label",
    keywords: "settings.keywords.note-nearby-merge-enabled",
    control: "toggle",
    default: true,
  },
  {
    key: "note-overlap-threshold",
    navigation: "editor.timeline",
    group: "settings.group.noteOverlap",
    label: "settings.field.note-merge-distance.label",
    description: "settings.field.note-merge-distance.description",
    keywords: "settings.keywords.note-merge-distance",
    control: "number",
    default: DEFAULT_NOTE_OVERLAP_THRESHOLD,
    min: 0,
    max: 1350,
    step: 1,
    enabledWhen: { key: "note-nearby-merge-enabled", equals: true },
  },
  {
    key: "multi-line-window-width",
    navigation: "editor.events",
    group: "settings.group.timelineEvents",
    label: "settings.field.multi-line-window-width.label",
    keywords: "settings.keywords.multi-line-window-width",
    control: "range",
    default: MULTI_LINE_WINDOW_WIDTH_DEFAULT,
    min: MULTI_LINE_WINDOW_WIDTH_MIN,
    max: MULTI_LINE_WINDOW_WIDTH_MAX,
    step: 0.01,
  },
  TIMELINE_GRID_COLOR_PRESET,
  ...TIMELINE_SUBDIVISION_COLORS,
  ...TIMELINE_VERTICAL_COLORS,
  {
    key: timelineGridHighlightColorKey(),
    navigation: "editor.beat-lines",
    group: "settings.group.beatLines",
    label: TIMELINE_GRID_HIGHLIGHT_COLOR[1],
    description: TIMELINE_GRID_HIGHLIGHT_COLOR[2],
    control: "color",
    default: TIMELINE_GRID_HIGHLIGHT_COLOR[0],
  },
];
settingsRegistry.registerNavigations([EditorSettingsNavigation, ...EditorSettingsSubPages]);
settingsRegistry.registerSettings(TimelineSettingsSchema);
