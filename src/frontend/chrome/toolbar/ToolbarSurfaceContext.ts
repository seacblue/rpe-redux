/**
 * React context that exposes the active toolbar surface recipe to row items.
 *
 * The toolbar frame owns the provider; actions, fields, and dividers read one
 * resolved configuration instead of re-subscribing to the theme store.
 */
import { createContext, useContext } from "react";
import {
  resolveToolbarSurface,
  type ResolvedToolbarSurface,
} from "../../platform/themeSurfaces.ts";

const DEFAULT_SURFACE: ResolvedToolbarSurface = resolveToolbarSurface(undefined);
const ToolbarSurfaceContext = createContext<ResolvedToolbarSurface>(DEFAULT_SURFACE);

/** Provides the resolved surface configuration to the rendered toolbar rows. */
export const ToolbarSurfaceProvider = ToolbarSurfaceContext.Provider;

/** Read the toolbar surface configuration for a row item or field. */
export function useToolbarSurfaceContext(): ResolvedToolbarSurface {
  return useContext(ToolbarSurfaceContext);
}
