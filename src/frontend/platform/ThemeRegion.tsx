/**
 * Renders a theme's decorative layer over one stable host region.
 *
 * The host region keeps its functional controls and layout; this layer is
 * absolute, pointer-transparent, and aria-hidden. Theme nodes inside it may use
 * bounded placement props to draw backgrounds, decorations, or framing at any
 * position without replacing the host's accessible controls.
 */
import { useThemeUi } from "../app/useThemeUi.ts";
import type { ThemeUiRegionId } from "../../core/theme/ui.ts";
import { ThemeUiNodeView } from "./themeUi.tsx";

/** Mount one optional region layer; renders nothing when the theme defines none. */
export function ThemeRegion({ region }: { region: ThemeUiRegionId }) {
  const tree = useThemeUi().regions[region];
  if (!tree) {
    return null;
  }
  return (
    <div className="theme-region" data-theme-region={region} aria-hidden="true">
      <ThemeUiNodeView tree={tree} bindings={{}} />
    </div>
  );
}
