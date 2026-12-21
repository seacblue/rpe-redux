/**
 * The theme's declarative UI layer.
 *
 * A theme may replace a published slot or component anatomy with a tree built
 * from host primitives. The tree is data: it names layout, text, icons, and
 * bound item fields, but carries no HTML, CSS, URLs, components, or handlers.
 * `frontend/platform/themeUi.tsx` renders it with the design system.
 */
import { isPackageName, type PackageName } from "../utils/packageName.ts";
import { isSafeIdentifier } from "../utils/safeIdentifier.ts";
import { record } from "../utils/guards.ts";

/** Slots a theme may replace wholesale. */
export const THEME_UI_SLOTS = ["inspector.empty", "statusbar.info", "statusbar.actions"] as const;
export type ThemeUiSlotId = (typeof THEME_UI_SLOTS)[number];

/** Design components whose content anatomy a theme may replace. */
export const THEME_UI_COMPONENTS = [
  "railItem",
  "menuTrigger",
  "windowControl",
  "toolbarAction",
  "inspectorHeader",
] as const;
export type ThemeUiComponentId = (typeof THEME_UI_COMPONENTS)[number];

/** Stable shell regions that may receive a non-interactive theme layer. */
export const THEME_UI_REGIONS = [
  "titlebar",
  "toolbar",
  "transport",
  "workspace",
  "inspector",
  "sidebar",
  "statusbar",
] as const;
export type ThemeUiRegionId = (typeof THEME_UI_REGIONS)[number];

/** Regions whose original host parts can be arranged by a layout policy today. */
export const THEME_UI_POLICY_REGIONS = [
  "titlebar",
  "toolbar",
  "transport",
  "workspace",
  "inspector",
  "sidebar",
  "statusbar",
] as const;
export type ThemeUiPolicyRegionId = (typeof THEME_UI_POLICY_REGIONS)[number];

/** Node kinds the host renderer understands. */
export const THEME_UI_NODE_KINDS = [
  "stack",
  "surface",
  "floating",
  "handle",
  "part",
  "text",
  "badge",
  "icon",
  "dot",
  "divider",
  "spacer",
  "action",
  "repeat",
] as const;
export type ThemeUiNodeKind = (typeof THEME_UI_NODE_KINDS)[number];

export const THEME_UI_DIRECTIONS = ["row", "column"] as const;
export type ThemeUiDirection = (typeof THEME_UI_DIRECTIONS)[number];
export const THEME_UI_GAPS = ["none", "xs", "sm", "md", "lg"] as const;
export type ThemeUiGap = (typeof THEME_UI_GAPS)[number];
export const THEME_UI_ALIGNS = ["start", "center", "end", "stretch"] as const;
export type ThemeUiAlign = (typeof THEME_UI_ALIGNS)[number];
export const THEME_UI_JUSTIFIES = ["start", "center", "end", "between"] as const;
export type ThemeUiJustify = (typeof THEME_UI_JUSTIFIES)[number];
export const THEME_UI_PADDINGS = ["none", "sm", "md", "lg"] as const;
export type ThemeUiPadding = (typeof THEME_UI_PADDINGS)[number];
export const THEME_UI_TEXT_SIZES = ["caption", "label", "body", "heading"] as const;
export type ThemeUiTextSize = (typeof THEME_UI_TEXT_SIZES)[number];
export const THEME_UI_ICON_SIZES = ["sm", "md", "lg"] as const;
export type ThemeUiIconSize = (typeof THEME_UI_ICON_SIZES)[number];
export const THEME_UI_TONES = ["default", "muted", "accent", "danger"] as const;
export type ThemeUiTone = (typeof THEME_UI_TONES)[number];
export const THEME_UI_WEIGHTS = ["normal", "strong"] as const;
export type ThemeUiWeight = (typeof THEME_UI_WEIGHTS)[number];
export const THEME_UI_VARIANTS = ["plain", "outlined", "solid", "raised", "glass"] as const;
export type ThemeUiVariant = (typeof THEME_UI_VARIANTS)[number];
export const THEME_UI_SHAPES = ["square", "soft", "round", "pill"] as const;
export type ThemeUiShape = (typeof THEME_UI_SHAPES)[number];
export const THEME_UI_CONDITIONS = [
  "always",
  "active",
  "inactive",
  "expanded",
  "collapsed",
  "hasStatus",
  "noStatus",
  "actionable",
  "inert",
] as const;
export type ThemeUiCondition = (typeof THEME_UI_CONDITIONS)[number];
export const THEME_UI_BINDINGS = ["label", "icon", "statusDot", "active"] as const;
export type ThemeUiBinding = (typeof THEME_UI_BINDINGS)[number];
export const THEME_UI_POSITIONS = ["flow", "relative", "absolute"] as const;
export type ThemeUiPosition = (typeof THEME_UI_POSITIONS)[number];
export const THEME_UI_LAYERS = ["base", "raised", "top"] as const;
export type ThemeUiLayer = (typeof THEME_UI_LAYERS)[number];

/** One host-rendered node in a theme UI tree. */
export interface ThemeUiNode {
  kind: ThemeUiNodeKind;
  children?: readonly ThemeUiNode[];
  template?: ThemeUiNode;
  /** Literal text, or a language map; bound `label` wins when declared. */
  text?: PackageName;
  /** A design-system icon name. Bound `icon` wins when declared. */
  icon?: string;
  bind?: ThemeUiBinding;
  direction?: ThemeUiDirection;
  gap?: ThemeUiGap;
  align?: ThemeUiAlign;
  justify?: ThemeUiJustify;
  columns?: 1 | 2 | 3 | 4;
  span?: 1 | 2 | 3 | 4;
  wrap?: boolean;
  padding?: ThemeUiPadding;
  size?: ThemeUiTextSize;
  iconSize?: ThemeUiIconSize;
  tone?: ThemeUiTone;
  weight?: ThemeUiWeight;
  variant?: ThemeUiVariant;
  shape?: ThemeUiShape;
  when?: ThemeUiCondition;
  items?: "sidebarItems" | "statusItems";
  /** Placement inside the binding surface; coordinates and sizes are bounded percentages. */
  position?: ThemeUiPosition;
  left?: number;
  top?: number;
  right?: number;
  bottom?: number;
  width?: number;
  height?: number;
  rotate?: number;
  opacity?: number;
  layer?: ThemeUiLayer;
  /** Host region part rendered at this position by a layout policy. */
  part?: string;
}

/** The declarative UI a package contributes. */
export interface ThemeUi {
  slots: Readonly<Partial<Record<ThemeUiSlotId, ThemeUiNode>>>;
  components: Readonly<Partial<Record<ThemeUiComponentId, ThemeUiNode>>>;
  /** Decorative layers positioned over stable host surfaces; host controls stay present. */
  regions: Readonly<Partial<Record<ThemeUiRegionId, ThemeUiNode>>>;
  /** Layout policies that arrange registered host parts inside a region. */
  policies: Readonly<Partial<Record<ThemeUiPolicyRegionId, ThemeUiNode>>>;
  /** Host-implemented surface variants chosen by the theme. */
  surfaces?: ThemeUiSurfaces;
}

/** Host-published shell surface variants; omitted fields keep the authored surface. */
export interface ThemeUiSurfaces {
  readonly toolbar?: { readonly variant?: "top" | "left-rail" };
  readonly sidebar?: { readonly variant?: "right-rail" | "top-bar" };
  readonly inspector?: { readonly variant?: "docked" | "floating" };
}

/** The empty contribution used by packages without a UI tree. */
export const EMPTY_THEME_UI: ThemeUi = Object.freeze({
  slots: Object.freeze({}),
  components: Object.freeze({}),
  regions: Object.freeze({}),
  policies: Object.freeze({}),
});

const MAX_UI_NODES = 128;
const MAX_UI_DEPTH = 8;
const MAX_UI_CHILDREN = 16;
const MAX_TEXT_LANGUAGES = 32;
const NODE_KEYS: ReadonlySet<string> = new Set([
  "kind",
  "children",
  "template",
  "text",
  "icon",
  "bind",
  "direction",
  "gap",
  "align",
  "justify",
  "columns",
  "span",
  "wrap",
  "padding",
  "size",
  "iconSize",
  "tone",
  "weight",
  "variant",
  "shape",
  "when",
  "items",
  "position",
  "left",
  "top",
  "right",
  "bottom",
  "width",
  "height",
  "rotate",
  "opacity",
  "layer",
  "part",
]);
const CONTAINER_KINDS: ReadonlySet<ThemeUiNodeKind> = new Set(["stack", "surface", "floating"]);

/** Read one member of a closed enum, applying the default when absent. */
function uiEnum<T extends string>(
  input: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  fallback: T | undefined,
): T | undefined | null {
  const value = input[key];
  if (value === undefined) {
    return fallback;
  }
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

/** Accept a bounded integer in a closed range. */
function uiInteger(
  input: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): number | undefined | null {
  const value = input[key];
  if (value === undefined) {
    return undefined;
  }
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : null;
}

/** True when a language map is bounded and contains only valid text. */
function isThemedText(value: unknown): value is PackageName {
  if (!isPackageName(value)) {
    return false;
  }
  return typeof value === "string" || Object.keys(value).length <= MAX_TEXT_LANGUAGES;
}

/** Parse one node against the depth, child, and total-node budgets. */
function parseNode(
  value: unknown,
  context: "slot" | "component" | "region" | "policy",
  depth: number,
  budget: { count: number },
  inRepeat = false,
): ThemeUiNode | null {
  if (depth > MAX_UI_DEPTH || budget.count >= MAX_UI_NODES) {
    return null;
  }
  const input = record(value);
  if (!input || Object.keys(input).some((key) => !NODE_KEYS.has(key))) {
    return null;
  }
  const kind = uiEnum(input, "kind", THEME_UI_NODE_KINDS, undefined);
  if (!kind) {
    return null;
  }
  if (context === "component" && (kind === "action" || kind === "repeat")) {
    return null;
  }
  // Region layers decorate stable host surfaces; host controls remain the only
  // interactive content there, so actions and item repeats are rejected.
  if (context === "region" && (kind === "action" || kind === "repeat")) {
    return null;
  }
  if (context === "policy" && (kind === "action" || kind === "repeat")) {
    return null;
  }
  if (context === "component" && kind === "part") {
    return null;
  }
  // A component anatomy must keep representing the registered item: text and
  // icons are bound to its real label and glyph, never theme-authored copies.
  if (context === "component" && (kind === "text" || kind === "badge") && input.bind !== "label") {
    return null;
  }
  if (context === "component" && kind === "icon" && input.bind !== "icon") {
    return null;
  }
  // A slot may re-present registered sidebar items, never invent a button.
  // Actions are only valid inside a repeat template and read the bound item.
  if (kind === "action" && (!inRepeat || input.text !== undefined || input.icon !== undefined)) {
    return null;
  }
  if (kind === "repeat" && inRepeat) {
    return null;
  }
  budget.count += 1;

  const text = input.text === undefined ? undefined : isThemedText(input.text) ? input.text : null;
  if (text === null) {
    return null;
  }
  const icon =
    input.icon === undefined ? undefined : isSafeIdentifier(input.icon) ? input.icon : null;
  if (icon === null) {
    return null;
  }
  const bind = uiEnum(input, "bind", THEME_UI_BINDINGS, undefined);
  if (bind === null) {
    return null;
  }
  if ((kind === "text" || kind === "badge") && !bind && !text) {
    return null;
  }
  if (kind === "icon" && !bind && !icon) {
    return null;
  }

  const direction = uiEnum(input, "direction", THEME_UI_DIRECTIONS, undefined);
  const gap = uiEnum(input, "gap", THEME_UI_GAPS, undefined);
  const align = uiEnum(input, "align", THEME_UI_ALIGNS, undefined);
  const justify = uiEnum(input, "justify", THEME_UI_JUSTIFIES, undefined);
  const padding = uiEnum(input, "padding", THEME_UI_PADDINGS, undefined);
  const size = uiEnum(input, "size", THEME_UI_TEXT_SIZES, undefined);
  const iconSize = uiEnum(input, "iconSize", THEME_UI_ICON_SIZES, undefined);
  const tone = uiEnum(input, "tone", THEME_UI_TONES, undefined);
  const weight = uiEnum(input, "weight", THEME_UI_WEIGHTS, undefined);
  const variant = uiEnum(input, "variant", THEME_UI_VARIANTS, undefined);
  const shape = uiEnum(input, "shape", THEME_UI_SHAPES, undefined);
  const when = uiEnum(input, "when", THEME_UI_CONDITIONS, undefined);
  const items =
    input.items === undefined
      ? undefined
      : input.items === "sidebarItems" || input.items === "statusItems"
        ? input.items
        : null;
  const part =
    input.part === undefined
      ? undefined
      : typeof input.part === "string" && isSafeIdentifier(input.part)
        ? input.part
        : null;
  if (
    [
      direction,
      gap,
      align,
      justify,
      padding,
      size,
      iconSize,
      tone,
      weight,
      variant,
      shape,
      when,
      items,
      part,
    ].includes(null)
  ) {
    return null;
  }
  if (part === null) {
    return null;
  }
  if (kind === "part" ? context !== "policy" || part === undefined : part !== undefined) {
    return null;
  }
  const columns = uiInteger(input, "columns", 1, 4);
  const span = uiInteger(input, "span", 1, 4);
  if (columns === null || span === null) {
    return null;
  }
  const wrap = input.wrap === undefined ? undefined : input.wrap;
  if (wrap !== undefined && typeof wrap !== "boolean") {
    return null;
  }
  const position = uiEnum(input, "position", THEME_UI_POSITIONS, undefined);
  const layer = uiEnum(input, "layer", THEME_UI_LAYERS, undefined);
  const left = uiInteger(input, "left", -100, 200);
  const top = uiInteger(input, "top", -100, 200);
  const right = uiInteger(input, "right", -100, 200);
  const bottom = uiInteger(input, "bottom", -100, 200);
  const width = uiInteger(input, "width", 1, 200);
  const height = uiInteger(input, "height", 1, 200);
  const rotate = uiInteger(input, "rotate", -180, 180);
  const opacity = uiInteger(input, "opacity", 0, 100);
  if (
    position === null ||
    layer === null ||
    left === null ||
    top === null ||
    right === null ||
    bottom === null ||
    width === null ||
    height === null ||
    rotate === null ||
    opacity === null
  ) {
    return null;
  }

  const rawChildren = input.children;
  if (rawChildren !== undefined && !Array.isArray(rawChildren)) {
    return null;
  }
  if (rawChildren !== undefined && !CONTAINER_KINDS.has(kind)) {
    return null;
  }
  if (Array.isArray(rawChildren) && rawChildren.length > MAX_UI_CHILDREN) {
    return null;
  }
  const children: ThemeUiNode[] = [];
  for (const child of Array.isArray(rawChildren) ? rawChildren : []) {
    const parsed = parseNode(child, context, depth + 1, budget, inRepeat);
    if (!parsed) {
      return null;
    }
    children.push(parsed);
  }
  const placement = {
    ...(position ? { position } : {}),
    ...(layer ? { layer } : {}),
    ...(left !== undefined ? { left } : {}),
    ...(top !== undefined ? { top } : {}),
    ...(right !== undefined ? { right } : {}),
    ...(bottom !== undefined ? { bottom } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(rotate !== undefined ? { rotate } : {}),
    ...(opacity !== undefined ? { opacity } : {}),
  };

  if (kind === "repeat") {
    if (items === undefined || input.template === undefined) {
      return null;
    }
    const template = parseNode(input.template, context, depth + 1, budget, true);
    if (!template) {
      return null;
    }
    return {
      kind,
      template,
      ...(items ? { items } : {}),
      ...(direction ? { direction } : {}),
      ...(gap ? { gap } : {}),
      ...(align ? { align } : {}),
      ...(justify ? { justify } : {}),
      ...(columns !== undefined ? { columns: columns as 1 | 2 | 3 | 4 } : {}),
      ...(span !== undefined ? { span: span as 1 | 2 | 3 | 4 } : {}),
      ...(wrap !== undefined ? { wrap } : {}),
      ...(padding ? { padding } : {}),
      ...(when ? { when } : {}),
      ...placement,
    };
  }
  if (input.template !== undefined || input.items !== undefined) {
    return null;
  }

  return {
    kind,
    ...(children.length ? { children } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(icon !== undefined ? { icon } : {}),
    ...(part !== undefined ? { part } : {}),
    ...(bind ? { bind } : {}),
    ...(direction ? { direction } : {}),
    ...(gap ? { gap } : {}),
    ...(align ? { align } : {}),
    ...(justify ? { justify } : {}),
    ...(columns !== undefined ? { columns: columns as 1 | 2 | 3 | 4 } : {}),
    ...(span !== undefined ? { span: span as 1 | 2 | 3 | 4 } : {}),
    ...(wrap !== undefined ? { wrap } : {}),
    ...(padding ? { padding } : {}),
    ...(size ? { size } : {}),
    ...(iconSize ? { iconSize } : {}),
    ...(tone ? { tone } : {}),
    ...(weight ? { weight } : {}),
    ...(variant ? { variant } : {}),
    ...(shape ? { shape } : {}),
    ...(when ? { when } : {}),
    ...placement,
  };
}

/**
 * True when an anatomy always renders the host-bound label or icon.
 *
 * Critical-chrome anatomies need one. A tree made only of dots or spacers
 * would leave the host button or inspector title unreadable, so those templates
 * need an unconditional bound primitive.
 */
function hasPermanentAnchor(node: ThemeUiNode): boolean {
  if (node.when !== undefined && node.when !== "always") {
    return false;
  }
  if (
    ((node.kind === "text" || node.kind === "badge") && node.bind === "label") ||
    (node.kind === "icon" && node.bind === "icon")
  ) {
    return true;
  }
  return node.children?.some(hasPermanentAnchor) ?? false;
}

/**
 * Parse the optional theme UI contribution.
 *
 * Unknown slot/component ids reject the package so a typo cannot silently leave
 * the original surface in place. An absent `ui` object means "no overrides".
 */
export function parseThemeUi(value: unknown): ThemeUi | null {
  if (value === undefined) {
    return EMPTY_THEME_UI;
  }
  const input = record(value);
  if (
    !input ||
    Object.keys(input).some(
      (key) =>
        key !== "slots" &&
        key !== "components" &&
        key !== "regions" &&
        key !== "policies" &&
        key !== "surfaces",
    )
  ) {
    return null;
  }
  const slotsInput = input.slots === undefined ? {} : record(input.slots);
  const componentsInput = input.components === undefined ? {} : record(input.components);
  const regionsInput = input.regions === undefined ? {} : record(input.regions);
  const policiesInput = input.policies === undefined ? {} : record(input.policies);
  const surfacesInput = input.surfaces === undefined ? {} : record(input.surfaces);
  if (
    slotsInput === null ||
    componentsInput === null ||
    regionsInput === null ||
    policiesInput === null ||
    surfacesInput === null
  ) {
    return null;
  }
  if (
    Object.keys(surfacesInput).some((key) => !["toolbar", "sidebar", "inspector"].includes(key))
  ) {
    return null;
  }
  const toolbarSurface = surfacesInput.toolbar === undefined ? {} : record(surfacesInput.toolbar);
  const sidebarSurface = surfacesInput.sidebar === undefined ? {} : record(surfacesInput.sidebar);
  const inspectorSurface =
    surfacesInput.inspector === undefined ? {} : record(surfacesInput.inspector);
  if (toolbarSurface === null || sidebarSurface === null || inspectorSurface === null) {
    return null;
  }
  if (
    Object.keys(toolbarSurface).some((key) => key !== "variant") ||
    Object.keys(sidebarSurface).some((key) => key !== "variant") ||
    Object.keys(inspectorSurface).some((key) => key !== "variant") ||
    (toolbarSurface.variant !== undefined &&
      toolbarSurface.variant !== "top" &&
      toolbarSurface.variant !== "left-rail") ||
    (sidebarSurface.variant !== undefined &&
      sidebarSurface.variant !== "right-rail" &&
      sidebarSurface.variant !== "top-bar") ||
    (inspectorSurface.variant !== undefined &&
      inspectorSurface.variant !== "docked" &&
      inspectorSurface.variant !== "floating")
  ) {
    return null;
  }
  if (Object.keys(slotsInput).some((key) => !THEME_UI_SLOTS.includes(key as ThemeUiSlotId))) {
    return null;
  }
  if (
    Object.keys(componentsInput).some(
      (key) => !THEME_UI_COMPONENTS.includes(key as ThemeUiComponentId),
    )
  ) {
    return null;
  }
  if (Object.keys(regionsInput).some((key) => !THEME_UI_REGIONS.includes(key as ThemeUiRegionId))) {
    return null;
  }
  if (
    Object.keys(policiesInput).some(
      (key) => !THEME_UI_POLICY_REGIONS.includes(key as ThemeUiPolicyRegionId),
    )
  ) {
    return null;
  }
  const budget = { count: 0 };
  const slots: Partial<Record<ThemeUiSlotId, ThemeUiNode>> = {};
  for (const [id, node] of Object.entries(slotsInput)) {
    const parsed = parseNode(node, "slot", 0, budget);
    if (!parsed) {
      return null;
    }
    slots[id as ThemeUiSlotId] = parsed;
  }
  const components: Partial<Record<ThemeUiComponentId, ThemeUiNode>> = {};
  for (const [id, node] of Object.entries(componentsInput)) {
    const parsed = parseNode(node, "component", 0, budget);
    if (!parsed) {
      return null;
    }
    if (
      (id === "menuTrigger" ||
        id === "windowControl" ||
        id === "toolbarAction" ||
        id === "inspectorHeader") &&
      !hasPermanentAnchor(parsed)
    ) {
      return null;
    }
    components[id as ThemeUiComponentId] = parsed;
  }
  const regions: Partial<Record<ThemeUiRegionId, ThemeUiNode>> = {};
  for (const [id, node] of Object.entries(regionsInput)) {
    const parsed = parseNode(node, "region", 0, budget);
    if (!parsed) {
      return null;
    }
    regions[id as ThemeUiRegionId] = parsed;
  }
  const policies: Partial<Record<ThemeUiPolicyRegionId, ThemeUiNode>> = {};
  for (const [id, node] of Object.entries(policiesInput)) {
    const parsed = parseNode(node, "policy", 0, budget);
    if (!parsed) {
      return null;
    }
    policies[id as ThemeUiPolicyRegionId] = parsed;
  }
  return {
    slots,
    components,
    regions,
    policies,
    ...(Object.keys(surfacesInput).length
      ? {
          surfaces: {
            ...(Object.keys(toolbarSurface).length
              ? { toolbar: { variant: toolbarSurface.variant as "top" | "left-rail" } }
              : {}),
            ...(Object.keys(sidebarSurface).length
              ? { sidebar: { variant: sidebarSurface.variant as "right-rail" | "top-bar" } }
              : {}),
            ...(Object.keys(inspectorSurface).length
              ? { inspector: { variant: inspectorSurface.variant as "docked" | "floating" } }
              : {}),
          },
        }
      : {}),
  };
}
