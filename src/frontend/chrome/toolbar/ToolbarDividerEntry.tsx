/**
 * A toolbar rule whose orientation follows the active host surface variant.
 *
 * Horizontal toolbars draw vertical hairlines between groups; the vertical
 * left rail draws full-width horizontal rules.
 */
import { Divider } from "../../../design/components/divider/Divider.tsx";
import { useToolbarSurfaceContext } from "./ToolbarSurfaceContext.ts";

/** Render one registered toolbar divider in the surface's rule orientation. */
export function ToolbarDividerEntry() {
  const surface = useToolbarSurfaceContext();
  return <Divider axis={surface.dividers === "horizontal" ? "x" : "y"} />;
}
