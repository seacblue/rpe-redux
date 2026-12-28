/**
 * Live state for one sidebar navigation entry.
 *
 * The rail, the horizontal top bar, and the overflow menu render the same
 * registered entry, so they share its visibility, active, indicator, badge, and
 * drawer-trigger binding instead of duplicating subscription rules.
 */
import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { useActiveWorkspaceModeId } from "../../screens/editor/workspace/container/workspaceModes.ts";
import { useEditorHostValue } from "../../contracts/editorHostReact.tsx";
import { bindDrawerPaneTrigger, type DrawerState } from "../drawer/drawerPanes.ts";
import type { SidebarNavigationItem } from "./navigation.ts";

const neverSubscribe = () => () => {};
const inactive = () => false;
const noBadge = () => 0;
/** A contribution without a tone keeps the rail's original error colour. */
const errorTone = (): "error" | "warning" => "error";
const alwaysVisible = () => true;

/** Subscribed state exposed for one rendered sidebar entry. */
export interface SidebarEntryState {
  readonly active: boolean;
  readonly visible: boolean;
  readonly indicator: boolean;
  readonly badge: number;
  readonly badgeTone: "error" | "warning";
}

/**
 * Create the trigger ref and bind it to its drawer pane while requested.
 *
 * Overflowed list copies leave the binding to the menu item, so focus return
 * always finds the visible trigger for the currently mounted surface.
 */
export function useSidebarDrawerTrigger(
  drawerPaneId: string | undefined,
  bindTrigger = true,
): RefObject<HTMLButtonElement | null> {
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!drawerPaneId || !bindTrigger) {
      return undefined;
    }
    return bindDrawerPaneTrigger(drawerPaneId, trigger.current);
  }, [bindTrigger, drawerPaneId]);
  return trigger;
}

/** Subscribe one entry to navigation, visibility, status, and badge cells. */
export function useSidebarEntryState(
  item: SidebarNavigationItem,
  drawer: DrawerState,
): SidebarEntryState {
  const activePanel = useEditorHostValue((runtime) => runtime.ui.activeInspector, "");
  const activeWorkspaceMode = useActiveWorkspaceModeId();
  const featureActive = useSyncExternalStore(
    item.active?.subscribe ?? neverSubscribe,
    item.active?.get ?? inactive,
    item.active?.get ?? inactive,
  );
  const visible = useSyncExternalStore(
    item.visibility?.subscribe ?? neverSubscribe,
    item.visibility?.get ?? alwaysVisible,
    item.visibility?.get ?? alwaysVisible,
  );
  const indicator = useSyncExternalStore(
    item.indicator?.subscribe ?? neverSubscribe,
    item.indicator?.get ?? inactive,
    item.indicator?.get ?? inactive,
  );
  const badge = useSyncExternalStore(
    item.badge?.subscribe ?? neverSubscribe,
    item.badge?.get ?? noBadge,
    item.badge?.get ?? noBadge,
  );
  const badgeTone = useSyncExternalStore(
    item.badgeTone?.subscribe ?? neverSubscribe,
    item.badgeTone?.get ?? errorTone,
    item.badgeTone?.get ?? errorTone,
  );
  // The drawer owns the active state while it is open; otherwise the inspector
  // pane and feature-owned state decide. A hidden inspector never lights up a
  // second entry behind the drawer. The pane is read first so a route chosen
  // while a task plays its exit is the only active route, instead of the
  // leaving task and the chosen pane lighting together.
  const active = drawer.open
    ? item.drawerPaneId !== undefined && drawer.pane === item.drawerPaneId
    : item.drawerPaneId === undefined &&
      (featureActive ||
        (item.panelId !== undefined &&
          (activePanel !== ""
            ? activePanel === item.panelId
            : activeWorkspaceMode === item.panelId)));
  return { active, visible, indicator, badge, badgeTone };
}
