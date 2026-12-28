/**
 * Standalone transport strip shown when the active toolbar surface detaches
 * the shared progress card. The card keeps its toolbar mount point and renderer
 * but owns a full-width shell row instead of living inside the toolbar frame.
 */
import { useSyncExternalStore } from "react";
import {
  getEditorVisibility,
  subscribeToEditorVisibility,
} from "../../../core/edit/state/visibility.ts";
import { useToolbarSurface } from "../../platform/themeSurfaces.ts";
import { TransportHost } from "./TransportHost.tsx";

/** Host the transport card below the toolbar when `display.transport` is detached. */
export function TransportDock() {
  const surface = useToolbarSurface();
  const visibility = useSyncExternalStore(
    subscribeToEditorVisibility,
    getEditorVisibility,
    getEditorVisibility,
  );
  if (surface.transport !== "detached") {
    return null;
  }
  return (
    <div
      className="redux-transport-dock"
      data-surface-transport="detached"
      hidden={visibility.atHome}
    >
      <TransportHost />
    </div>
  );
}
