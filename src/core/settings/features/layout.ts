/**
 * General → Interface rows for the shell's panel sizes.
 *
 * A row stores one unitless scale factor, shown as a percentage: 100% is the
 * authored desktop size. The panel and everything drawn inside it grow together,
 * and a bigger window gives its extra room to the canvas. The same definition
 * drives the drag seam beside the workspace.
 */
import { settingsRegistry } from "../settings.ts";
import type { SettingDefinition } from "../types.ts";
import { LAYOUT_REGIONS, LAYOUT_SIDEBAR_HIDDEN_KEY } from "../../shell/layoutProportions.ts";

// One percentage point per slider step keeps every whole percent reachable.
const STEP = 0.01;

const LayoutSettings: SettingDefinition[] = [
  {
    key: LAYOUT_SIDEBAR_HIDDEN_KEY,
    navigation: "general.interface",
    group: "settings.group.layout",
    label: "settings.field.layout-sidebar-hidden.label",
    keywords: "settings.keywords.layout-sidebar-hidden",
    control: "toggle",
    default: false,
  },
  {
    key: LAYOUT_REGIONS.toolbar.key,
    navigation: "general.interface",
    group: "settings.group.layout",
    label: "settings.field.layout-toolbar-scale.label",
    keywords: "settings.keywords.layout-toolbar-scale",
    control: "range",
    default: LAYOUT_REGIONS.toolbar.defaultScale,
    min: LAYOUT_REGIONS.toolbar.minScale,
    max: LAYOUT_REGIONS.toolbar.maxScale,
    step: STEP,
    percentage: true,
  },
  {
    key: LAYOUT_REGIONS.statusbar.key,
    navigation: "general.interface",
    group: "settings.group.layout",
    label: "settings.field.layout-statusbar-scale.label",
    keywords: "settings.keywords.layout-statusbar-scale",
    control: "range",
    default: LAYOUT_REGIONS.statusbar.defaultScale,
    min: LAYOUT_REGIONS.statusbar.minScale,
    max: LAYOUT_REGIONS.statusbar.maxScale,
    step: STEP,
    percentage: true,
  },
  {
    key: LAYOUT_REGIONS.inspector.key,
    navigation: "general.interface",
    group: "settings.group.layout",
    label: "settings.field.layout-inspector-scale.label",
    keywords: "settings.keywords.layout-inspector-scale",
    control: "range",
    default: LAYOUT_REGIONS.inspector.defaultScale,
    min: LAYOUT_REGIONS.inspector.minScale,
    max: LAYOUT_REGIONS.inspector.maxScale,
    step: STEP,
    percentage: true,
  },
  {
    key: LAYOUT_REGIONS.sidebar.key,
    navigation: "general.interface",
    group: "settings.group.layout",
    label: "settings.field.layout-sidebar-scale.label",
    keywords: "settings.keywords.layout-sidebar-scale",
    control: "range",
    default: LAYOUT_REGIONS.sidebar.defaultScale,
    min: LAYOUT_REGIONS.sidebar.minScale,
    max: LAYOUT_REGIONS.sidebar.maxScale,
    step: STEP,
    percentage: true,
  },
  {
    key: LAYOUT_REGIONS.progress.key,
    navigation: "general.interface",
    group: "settings.group.layout",
    label: "settings.field.layout-progress-scale.label",
    keywords: "settings.keywords.layout-progress-scale",
    control: "range",
    default: LAYOUT_REGIONS.progress.defaultScale,
    min: LAYOUT_REGIONS.progress.minScale,
    max: LAYOUT_REGIONS.progress.maxScale,
    step: STEP,
    percentage: true,
  },
];

settingsRegistry.registerSettings(LayoutSettings);
