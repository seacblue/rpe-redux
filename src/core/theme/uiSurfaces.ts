/**
 * Host-published shell surface variants selected by a theme package.
 *
 * Every field is host vocabulary: the parser opens only the options a matching
 * host variant can actually render and rejects the whole surface recipe when a
 * variant, display option, item override, or frame setting is unsupported.
 */
import { isSafeIdentifier } from "../utils/safeIdentifier.ts";
import { record } from "../utils/guards.ts";

/** Shell regions that publish host-implemented surface variants. */
export const THEME_UI_SURFACE_REGIONS = ["toolbar", "sidebar", "inspector"] as const;
export type ThemeUiSurfaceRegion = (typeof THEME_UI_SURFACE_REGIONS)[number];

/** How an action or navigation entry presents its authored label. */
export const THEME_UI_SURFACE_LABELS = ["show", "hidden", "tooltip"] as const;
export type ThemeUiSurfaceLabels = (typeof THEME_UI_SURFACE_LABELS)[number];

/** How the toolbar exposes field editors. */
export const THEME_UI_SURFACE_FIELDS = ["inline", "popover"] as const;
export type ThemeUiSurfaceFields = (typeof THEME_UI_SURFACE_FIELDS)[number];

/** Orientation of the rules a surface draws between groups. */
export const THEME_UI_SURFACE_DIVIDERS = ["horizontal", "vertical"] as const;
export type ThemeUiSurfaceDividers = (typeof THEME_UI_SURFACE_DIVIDERS)[number];

/** How a surface handles entries that exceed its visible track. */
export const THEME_UI_SURFACE_OVERFLOW = ["scroll", "more-menu"] as const;
export type ThemeUiSurfaceOverflow = (typeof THEME_UI_SURFACE_OVERFLOW)[number];

/** How the toolbar hosts the shared transport card. */
export const THEME_UI_SURFACE_TRANSPORT = ["inline", "separate", "detached"] as const;
export type ThemeUiSurfaceTransport = (typeof THEME_UI_SURFACE_TRANSPORT)[number];

/** How the left rail sizes entries: authored widths or one square cell each. */
export const THEME_UI_SURFACE_CELLS = ["auto", "single"] as const;
export type ThemeUiSurfaceCells = (typeof THEME_UI_SURFACE_CELLS)[number];

/** Per-entry presentation override, keyed by a registered toolbar or sidebar id. */
export const THEME_UI_ITEM_DISPLAYS = ["icon", "label", "icon-label", "auto"] as const;
export type ThemeUiItemDisplay = (typeof THEME_UI_ITEM_DISPLAYS)[number];

/** Toolbar-only per-entry override with an optional forced cell count. */
export interface ThemeUiToolbarItemOverride {
  readonly display?: ThemeUiItemDisplay;
  readonly cells?: number;
}

/** A toolbar entry override is either its display string or a detailed object. */
export type ThemeUiToolbarItem = ThemeUiItemDisplay | ThemeUiToolbarItemOverride;

/** Container the floating inspector frame is clamped against. */
export const THEME_UI_FRAME_BOUNDS = ["viewport", "workspace"] as const;
export type ThemeUiFrameBounds = (typeof THEME_UI_FRAME_BOUNDS)[number];

/** Display recipe shared by toolbar and sidebar variants that implement it. */
export interface ThemeUiSurfaceDisplay {
  readonly labels?: ThemeUiSurfaceLabels;
  readonly fields?: ThemeUiSurfaceFields;
  readonly dividers?: ThemeUiSurfaceDividers;
  readonly overflow?: ThemeUiSurfaceOverflow;
  readonly transport?: ThemeUiSurfaceTransport;
  readonly cells?: ThemeUiSurfaceCells;
}

/** Toolbar recipe: top row shell or a vertical left tool rail. */
export interface ThemeUiToolbarSurface {
  readonly variant?: "top" | "left-rail";
  readonly display?: ThemeUiSurfaceDisplay;
  readonly items?: Readonly<Record<string, ThemeUiToolbarItem>>;
}

/** Sidebar recipe: compact right rail or a horizontal top navigation bar. */
export interface ThemeUiSidebarSurface {
  readonly variant?: "right-rail" | "top-bar";
  readonly display?: ThemeUiSurfaceDisplay;
  readonly items?: Readonly<Record<string, ThemeUiItemDisplay>>;
}

/** Frame options for the host-owned floating inspector. */
export interface ThemeUiInspectorFrame {
  readonly handle?: boolean;
  readonly resizable?: boolean;
  readonly bounds?: ThemeUiFrameBounds;
}

/** Inspector recipe: docked column or a floating draggable frame. */
export interface ThemeUiInspectorSurface {
  readonly variant?: "docked" | "floating";
  readonly frame?: ThemeUiInspectorFrame;
}

/** Host-implemented shell surface variants; omitted fields keep the authored surface. */
export interface ThemeUiSurfaces {
  readonly toolbar?: ThemeUiToolbarSurface;
  readonly sidebar?: ThemeUiSidebarSurface;
  readonly inspector?: ThemeUiInspectorSurface;
}

interface SurfaceCapability {
  readonly labels?: readonly ThemeUiSurfaceLabels[];
  readonly fields?: readonly ThemeUiSurfaceFields[];
  readonly dividers?: readonly ThemeUiSurfaceDividers[];
  readonly overflow?: readonly ThemeUiSurfaceOverflow[];
  readonly transport?: readonly ThemeUiSurfaceTransport[];
  readonly cells?: readonly ThemeUiSurfaceCells[];
  readonly items?: boolean;
  readonly itemCells?: boolean;
  readonly frame?: boolean;
}

const ALL_LABELS: readonly ThemeUiSurfaceLabels[] = ["show", "hidden", "tooltip"];

/**
 * Options each host variant implements. A recipe naming an option outside its
 * matching variant's entry rejects the whole `ui.surfaces` contribution.
 */
const SURFACE_CAPABILITIES = {
  toolbar: {
    top: {
      labels: ALL_LABELS,
      fields: ["inline"],
      dividers: ["vertical"],
      overflow: ["scroll"],
      transport: ["inline", "detached"],
      items: true,
      itemCells: false,
    },
    "left-rail": {
      labels: ALL_LABELS,
      fields: ["inline", "popover"],
      dividers: ["horizontal"],
      overflow: ["scroll"],
      transport: ["inline", "separate", "detached"],
      cells: ["auto", "single"],
      items: true,
      itemCells: true,
    },
  },
  sidebar: {
    "right-rail": {
      labels: ["hidden", "tooltip"],
      dividers: ["horizontal"],
      overflow: ["scroll"],
      items: false,
    },
    "top-bar": {
      labels: ALL_LABELS,
      dividers: ["vertical"],
      overflow: ["scroll", "more-menu"],
      items: true,
    },
  },
  inspector: {
    docked: { frame: false },
    floating: { frame: true },
  },
} as const satisfies Record<ThemeUiSurfaceRegion, Record<string, SurfaceCapability>>;

const SURFACE_VARIANTS = {
  toolbar: { values: ["top", "left-rail"], fallback: "top" },
  sidebar: { values: ["right-rail", "top-bar"], fallback: "right-rail" },
  inspector: { values: ["docked", "floating"], fallback: "docked" },
} as const;

const DISPLAY_KEYS = ["labels", "fields", "dividers", "overflow", "transport"] as const;
const TOOLBAR_DISPLAY_KEYS = [...DISPLAY_KEYS, "cells"] as const;
const FRAME_KEYS = ["handle", "resizable", "bounds"] as const;
const MAX_ITEM_OVERRIDES = 64;
const MAX_ITEM_CELLS = 16;

/** Read one optional string enum member or reject an unknown value. */
function readEnum<T extends string>(
  input: Record<string, unknown>,
  key: string,
  allowed: readonly T[] | undefined,
): T | undefined | null {
  const value = input[key];
  if (value === undefined) {
    return undefined;
  }
  if (!allowed) {
    return null;
  }
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

/** Read one optional boolean member or reject a non-boolean value. */
function readBoolean(input: Record<string, unknown>, key: string): boolean | undefined | null {
  const value = input[key];
  if (value === undefined) {
    return undefined;
  }
  return typeof value === "boolean" ? value : null;
}

/** Parse and capability-check the shared `display` recipe. */
function parseDisplay(
  value: unknown,
  capability: SurfaceCapability,
): ThemeUiSurfaceDisplay | undefined | null {
  if (value === undefined) {
    return undefined;
  }
  const input = record(value);
  if (
    !input ||
    Object.keys(input).some((key) => !(TOOLBAR_DISPLAY_KEYS as readonly string[]).includes(key))
  ) {
    return null;
  }
  const labels = readEnum(input, "labels", capability.labels);
  const fields = readEnum(input, "fields", capability.fields);
  const dividers = readEnum(input, "dividers", capability.dividers);
  const overflow = readEnum(input, "overflow", capability.overflow);
  const transport = readEnum(input, "transport", capability.transport);
  const cells = readEnum(input, "cells", capability.cells);
  if (
    labels === null ||
    fields === null ||
    dividers === null ||
    overflow === null ||
    transport === null ||
    cells === null
  ) {
    return null;
  }
  const display: ThemeUiSurfaceDisplay = {
    ...(labels !== undefined ? { labels } : {}),
    ...(fields !== undefined ? { fields } : {}),
    ...(dividers !== undefined ? { dividers } : {}),
    ...(overflow !== undefined ? { overflow } : {}),
    ...(transport !== undefined ? { transport } : {}),
    ...(cells !== undefined ? { cells } : {}),
  };
  return Object.keys(display).length ? display : undefined;
}

/** Parse bounded per-entry display overrides keyed by registered entry ids. */
function parseItems(
  value: unknown,
  capability: SurfaceCapability,
): Readonly<Record<string, ThemeUiItemDisplay>> | undefined | null {
  if (value === undefined) {
    return undefined;
  }
  if (!capability.items) {
    return null;
  }
  const input = record(value);
  if (!input) {
    return null;
  }
  const keys = Object.keys(input);
  if (keys.length > MAX_ITEM_OVERRIDES) {
    return null;
  }
  const items: Record<string, ThemeUiItemDisplay> = {};
  for (const key of keys) {
    if (!isSafeIdentifier(key)) {
      return null;
    }
    const mode = input[key];
    if (typeof mode !== "string" || !(THEME_UI_ITEM_DISPLAYS as readonly string[]).includes(mode)) {
      return null;
    }
    items[key] = mode as ThemeUiItemDisplay;
  }
  return items;
}

/** Parse toolbar item overrides, including the host-only width override. */
function parseToolbarItems(
  value: unknown,
  capability: SurfaceCapability,
): Readonly<Record<string, ThemeUiToolbarItem>> | undefined | null {
  if (value === undefined) {
    return undefined;
  }
  if (!capability.items) {
    return null;
  }
  const input = record(value);
  if (!input) {
    return null;
  }
  const keys = Object.keys(input);
  if (keys.length > MAX_ITEM_OVERRIDES) {
    return null;
  }
  const items: Record<string, ThemeUiToolbarItem> = {};
  for (const key of keys) {
    if (!isSafeIdentifier(key)) {
      return null;
    }
    const raw = input[key];
    if (typeof raw === "string") {
      if (!(THEME_UI_ITEM_DISPLAYS as readonly string[]).includes(raw)) {
        return null;
      }
      items[key] = raw as ThemeUiItemDisplay;
      continue;
    }
    const override = record(raw);
    if (
      !override ||
      Object.keys(override).length === 0 ||
      Object.keys(override).some((name) => name !== "display" && name !== "cells")
    ) {
      return null;
    }
    const display = readEnum(override, "display", THEME_UI_ITEM_DISPLAYS);
    const cells = override.cells;
    if (display === null) {
      return null;
    }
    if (
      cells !== undefined &&
      (!capability.itemCells ||
        typeof cells !== "number" ||
        !Number.isInteger(cells) ||
        cells < 1 ||
        cells > MAX_ITEM_CELLS)
    ) {
      return null;
    }
    items[key] = {
      ...(display !== undefined ? { display } : {}),
      ...(cells !== undefined ? { cells: cells as number } : {}),
    };
  }
  return items;
}

/** Parse the floating inspector's frame recipe; docked inspectors reject it. */
function parseFrame(
  value: unknown,
  capability: SurfaceCapability,
): ThemeUiInspectorFrame | undefined | null {
  if (value === undefined) {
    return undefined;
  }
  if (!capability.frame) {
    return null;
  }
  const input = record(value);
  if (
    !input ||
    Object.keys(input).some((key) => !(FRAME_KEYS as readonly string[]).includes(key))
  ) {
    return null;
  }
  const handle = readBoolean(input, "handle");
  const resizable = readBoolean(input, "resizable");
  const bounds = readEnum(input, "bounds", THEME_UI_FRAME_BOUNDS);
  if (handle === null || resizable === null || bounds === null) {
    return null;
  }
  const frame: ThemeUiInspectorFrame = {
    ...(handle !== undefined ? { handle } : {}),
    ...(resizable !== undefined ? { resizable } : {}),
    ...(bounds !== undefined ? { bounds } : {}),
  };
  return Object.keys(frame).length ? frame : undefined;
}

/** Parse the toolbar recipe against the options the selected variant supports. */
function parseToolbarSurface(value: unknown): ThemeUiToolbarSurface | null {
  if (value === undefined) {
    return {};
  }
  const input = record(value);
  if (!input || Object.keys(input).some((key) => !["variant", "display", "items"].includes(key))) {
    return null;
  }
  const variant = readEnum(input, "variant", SURFACE_VARIANTS.toolbar.values);
  if (variant === null) {
    return null;
  }
  const capability = SURFACE_CAPABILITIES.toolbar[variant ?? "top"];
  const display = parseDisplay(input.display, capability);
  const items = parseToolbarItems(input.items, capability);
  if (display === null || items === null) {
    return null;
  }
  if (variant === "left-rail") {
    const cells = display?.cells ?? "single";
    if (cells === "single" && display?.fields === "inline") {
      return null;
    }
    if (
      cells === "single" &&
      display?.transport !== undefined &&
      display.transport !== "detached"
    ) {
      return null;
    }
  }
  return {
    ...(variant !== undefined ? { variant } : {}),
    ...(display !== undefined ? { display } : {}),
    ...(items !== undefined ? { items } : {}),
  };
}

/** Parse the sidebar recipe against the options the selected variant supports. */
function parseSidebarSurface(value: unknown): ThemeUiSidebarSurface | null {
  if (value === undefined) {
    return {};
  }
  const input = record(value);
  if (!input || Object.keys(input).some((key) => !["variant", "display", "items"].includes(key))) {
    return null;
  }
  const variant = readEnum(input, "variant", SURFACE_VARIANTS.sidebar.values);
  if (variant === null) {
    return null;
  }
  const capability = SURFACE_CAPABILITIES.sidebar[variant ?? "right-rail"];
  const display = parseDisplay(input.display, capability);
  const items = parseItems(input.items, capability);
  if (display === null || items === null) {
    return null;
  }
  return {
    ...(variant !== undefined ? { variant } : {}),
    ...(display !== undefined ? { display } : {}),
    ...(items !== undefined ? { items } : {}),
  };
}

/** Parse the inspector recipe, including the floating frame options. */
function parseInspectorSurface(value: unknown): ThemeUiInspectorSurface | null {
  if (value === undefined) {
    return {};
  }
  const input = record(value);
  if (!input || Object.keys(input).some((key) => !["variant", "frame"].includes(key))) {
    return null;
  }
  const variant = readEnum(input, "variant", SURFACE_VARIANTS.inspector.values);
  if (variant === null) {
    return null;
  }
  const capability = SURFACE_CAPABILITIES.inspector[variant ?? "docked"];
  const frame = parseFrame(input.frame, capability);
  if (frame === null) {
    return null;
  }
  return {
    ...(variant !== undefined ? { variant } : {}),
    ...(frame !== undefined ? { frame } : {}),
  };
}

/**
 * Parse the optional `ui.surfaces` contribution.
 *
 * An absent or empty object returns `{}` so the authored shell stays untouched.
 * Unknown regions, keys, variants, invalid display values, item overrides for
 * regions that do not render entries, or frame settings on a docked inspector
 * return `null`, which rejects the containing package.
 */
export function parseThemeUiSurfaces(value: unknown): ThemeUiSurfaces | null {
  if (value === undefined) {
    return {};
  }
  const input = record(value);
  if (!input) {
    return null;
  }
  if (
    Object.keys(input).some((key) => !(THEME_UI_SURFACE_REGIONS as readonly string[]).includes(key))
  ) {
    return null;
  }
  const toolbar = parseToolbarSurface(input.toolbar);
  const sidebar = parseSidebarSurface(input.sidebar);
  const inspector = parseInspectorSurface(input.inspector);
  if (!toolbar || !sidebar || !inspector) {
    return null;
  }
  return {
    ...(input.toolbar !== undefined ? { toolbar } : {}),
    ...(input.sidebar !== undefined ? { sidebar } : {}),
    ...(input.inspector !== undefined ? { inspector } : {}),
  };
}
