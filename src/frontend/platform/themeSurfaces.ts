/**
 * Resolves validated `ui.surfaces` recipes into host defaults for React hosts.
 *
 * The package parser owns what a theme may declare. This module turns the
 * optional recipe into the complete configuration each host variant consumes,
 * so components never repeat default rules or trust unvalidated shape.
 */
import type {
  ThemeUiInspectorSurface,
  ThemeUiSurfaceCells,
  ThemeUiItemDisplay,
  ThemeUiSidebarSurface,
  ThemeUiSurfaceLabels,
  ThemeUiToolbarSurface,
} from "../../core/theme/ui.ts";
import { useThemeUi } from "../app/useThemeUi.ts";

/** Label policy a toolbar uses; `authored` keeps the registered presentation. */
export type ResolvedToolbarLabels = ThemeUiSurfaceLabels | "authored";

/** One toolbar entry override after string and object spellings are normalized. */
export interface ResolvedToolbarItemOverride {
  readonly display?: ThemeUiItemDisplay;
  readonly cells?: number;
}

/** Complete configuration of the host toolbar surface. */
export interface ResolvedToolbarSurface {
  readonly variant: "top" | "left-rail";
  readonly labels: ResolvedToolbarLabels;
  readonly fields: "inline" | "popover";
  readonly dividers: "horizontal" | "vertical";
  readonly overflow: "scroll" | "more-menu";
  readonly transport: "inline" | "separate" | "detached";
  readonly cells: ThemeUiSurfaceCells;
  readonly items: Readonly<Record<string, ResolvedToolbarItemOverride>>;
}

/** Complete configuration of the host sidebar surface. */
export interface ResolvedSidebarSurface {
  readonly variant: "right-rail" | "top-bar";
  readonly labels: ThemeUiSurfaceLabels;
  readonly dividers: "horizontal" | "vertical";
  readonly overflow: "scroll" | "more-menu";
  readonly items: Readonly<Record<string, ThemeUiItemDisplay>>;
}

/** Complete configuration of the floating inspector frame. */
export interface ResolvedInspectorFrame {
  readonly handle: boolean;
  readonly resizable: boolean;
  readonly bounds: "viewport" | "workspace";
}

/** Complete configuration of the host inspector surface. */
export interface ResolvedInspectorSurface {
  readonly variant: "docked" | "floating";
  readonly frame: ResolvedInspectorFrame;
}

const NO_TOOLBAR_ITEMS: Readonly<Record<string, ResolvedToolbarItemOverride>> = Object.freeze({});
const NO_SIDEBAR_ITEMS: Readonly<Record<string, ThemeUiItemDisplay>> = Object.freeze({});

/** Resolve toolbar options with authored top-row and left-rail defaults. */
export function resolveToolbarSurface(surface?: ThemeUiToolbarSurface): ResolvedToolbarSurface {
  const variant = surface?.variant ?? "top";
  const rail = variant === "left-rail";
  const items: Record<string, ResolvedToolbarItemOverride> = {};
  for (const [id, override] of Object.entries(surface?.items ?? {})) {
    items[id] = typeof override === "string" ? { display: override } : override;
  }
  return {
    variant,
    labels: surface?.display?.labels ?? (rail ? "tooltip" : "authored"),
    fields: surface?.display?.fields ?? (rail ? "popover" : "inline"),
    dividers: surface?.display?.dividers ?? (rail ? "horizontal" : "vertical"),
    overflow: surface?.display?.overflow ?? "scroll",
    transport: surface?.display?.transport ?? (rail ? "detached" : "inline"),
    cells: surface?.display?.cells ?? (rail ? "single" : "auto"),
    items: Object.keys(items).length ? items : NO_TOOLBAR_ITEMS,
  };
}

/** Effective width in toolbar cells for one rail entry, or undefined for authored sizing. */
export function toolbarItemCells(surface: ResolvedToolbarSurface, id: string): number | undefined {
  if (surface.variant === "left-rail" && surface.cells === "single") {
    return 1;
  }
  return surface.items[id]?.cells;
}

/** Resolve sidebar options with compact rail and horizontal top bar defaults. */
export function resolveSidebarSurface(surface?: ThemeUiSidebarSurface): ResolvedSidebarSurface {
  const variant = surface?.variant ?? "right-rail";
  const topBar = variant === "top-bar";
  return {
    variant,
    labels: surface?.display?.labels ?? (topBar ? "show" : "tooltip"),
    dividers: surface?.display?.dividers ?? (topBar ? "vertical" : "horizontal"),
    overflow: surface?.display?.overflow ?? (topBar ? "more-menu" : "scroll"),
    items: surface?.items ?? NO_SIDEBAR_ITEMS,
  };
}

/** Resolve inspector frame defaults for the docked column and floating frame. */
export function resolveInspectorSurface(
  surface?: ThemeUiInspectorSurface,
): ResolvedInspectorSurface {
  const variant = surface?.variant ?? "docked";
  const frame = variant === "floating" ? surface?.frame : undefined;
  return {
    variant,
    frame: {
      handle: frame?.handle ?? true,
      resizable: frame?.resizable ?? true,
      bounds: frame?.bounds ?? "viewport",
    },
  };
}

/** Active toolbar surface recipe; omitted recipe keeps the untouched top bar. */
export function useToolbarSurface(): ResolvedToolbarSurface {
  return resolveToolbarSurface(useThemeUi().surfaces?.toolbar);
}

/** Active sidebar surface recipe; omitted recipe keeps the compact right rail. */
export function useSidebarSurface(): ResolvedSidebarSurface {
  return resolveSidebarSurface(useThemeUi().surfaces?.sidebar);
}

/** Active inspector surface recipe; omitted recipe keeps the docked column. */
export function useInspectorSurfaceRecipe(): ResolvedInspectorSurface {
  return resolveInspectorSurface(useThemeUi().surfaces?.inspector);
}
