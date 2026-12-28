/**
 * Sidebar rail at the window's trailing edge, beside the inspector.
 *
 * The sidebar is the window's only navigation surface. Inspector pages and any
 * extension-owned drawer pages share one ordered entry list from
 * `navigation.ts`; every route replaces the inspector's content. A built-in
 * document page opens a compact Inspector page and can expand into a wide
 * Inspector; drawer pages remain an extension content mode, not a second surface.
 *
 * The default `right-rail` surface stays a fixed compact column whose entries
 * reveal their names through the shared tooltip layer. The `top-bar` surface
 * renders the same entries as a horizontal navigation strip with its own
 * overflow handling and a trailing audio button whose console stays an anchored
 * popover.
 */
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { Divider } from "../../../design/components/divider/Divider.tsx";
import { iconName } from "../../../design/components/icon/Icon.tsx";
import { ThemeRailItem } from "./ThemeRailItem.tsx";
import type { DrawerState } from "../drawer/drawerPanes.ts";
import { useTranslation } from "../../../i18n/react.ts";
import type { MessageKey } from "../../../i18n/index.ts";
import { onboardingAnchorRef } from "../../onboarding/anchors.ts";
import { AudioVolumeConsole } from "./AudioVolumeConsole.tsx";
import { ThemeRegion } from "../../platform/ThemeRegion.tsx";
import { ThemeRegionComposer } from "../../platform/ThemeRegionComposer.tsx";
import { useThemeUi } from "../../app/useThemeUi.ts";
import { useSidebarSurface } from "../../platform/themeSurfaces.ts";
import { SidebarScrollArea } from "./SidebarScrollArea.tsx";
import { SidebarTopBarNav } from "./SidebarTopBar.tsx";
import { useSidebarDrawerTrigger, useSidebarEntryState } from "./sidebarEntryState.ts";
import { layoutEditorOpen, layoutEditorSurface } from "../../../core/shell/layoutEditorState.ts";
import { useLayoutEditSurface } from "../../app/layout/useLayoutEditSurface.ts";
import {
  useSidebarNavigation,
  type SidebarNavigationDivider,
  type SidebarNavigationItem,
} from "./navigation.ts";

/** The rail semantics supplied by the active authoring surface. */
export interface SidebarDescriptor {
  /** Accessible name for the rail. */
  label: MessageKey;
  /** Tool rails use toolbar semantics; page navigation uses navigation. */
  role: "toolbar" | "navigation";
}

const alwaysVisible = () => true;
const neverSubscribe = () => () => {};

/** One rail entry, including its live visibility and active state. */
function SidebarEntry({
  item,
  expanded,
  drawer,
  tooltip = true,
}: {
  item: SidebarNavigationItem;
  /** The top bar keeps its labels visible; the rail relies on tooltips. */
  expanded: boolean;
  drawer: DrawerState;
  /** Whether the compact rail exposes the entry label as a tooltip. */
  tooltip?: boolean;
}) {
  const { tRaw } = useTranslation();
  const state = useSidebarEntryState(item, drawer);
  const trigger = useSidebarDrawerTrigger(item.drawerPaneId, true);
  if (!state.visible) {
    return null;
  }
  return (
    <div className="sidebar-item" data-layout-item={item.id}>
      <ThemeRailItem
        id={item.domId}
        elementRef={trigger}
        label={tRaw(item.label)}
        icon={iconName(item.icon)}
        selected={state.active}
        expanded={expanded}
        tooltip={tooltip && !expanded}
        statusDot={state.indicator}
        data-pane={item.drawerPaneId === undefined ? (item.panelId ?? item.id) : undefined}
        data-drawer-pane={item.drawerPaneId}
        onClick={() => {
          // The Inspector frame turns a route into the motion that fits it: a
          // page with a task mode takes the open task over in place, while a
          // plain pane leaves the task first. Clearing the mode here would
          // uncover the workspace in one frame, before that exit could play.
          item.onActivate();
        }}
      />
      {state.badge > 0 && (
        <span className="redux-sidebar-badge" data-tone={state.badgeTone} aria-hidden="true">
          {state.badge > 99 ? "99+" : state.badge}
        </span>
      )}
    </div>
  );
}

/** Standalone divider whose visibility can follow its owning group. */
function SidebarRule({ item }: { item: SidebarNavigationDivider }) {
  const visible = useSyncExternalStore(
    item.visibility?.subscribe ?? neverSubscribe,
    item.visibility?.get ?? alwaysVisible,
    item.visibility?.get ?? alwaysVisible,
  );
  return visible ? <Divider axis="x" /> : null;
}

/**
 * Renders the merged inspector and drawer navigation in the window's sidebar
 * surface: the compact trailing column or the horizontal top bar.
 *
 * While the layout editor arranges the rail, the column publishes the box of each
 * entry it painted and takes the pointer itself. Nothing is wrapped: `.sidebar-item`
 * is what sizes and centres a rail entry, so an extra element between the column
 * and the item would move the whole rail.
 */
export function Sidebar({ sidebar }: { sidebar: SidebarDescriptor }) {
  const { t } = useTranslation();
  const themeUi = useThemeUi();
  const surface = useSidebarSurface();
  const topBar = surface.variant === "top-bar";
  const { entries, drawer } = useSidebarNavigation();
  const anchor = onboardingAnchorRef("sidebar");
  const contentRef = useRef<HTMLDivElement>(null);
  const [overlayHost, setOverlayHost] = useState<HTMLElement | null>(null);
  const attachSidebar = useCallback(
    (node: HTMLElement | null) => {
      anchor(node);
      setOverlayHost(node);
    },
    [anchor],
  );
  const editing = useSyncExternalStore(
    layoutEditorOpen.subscribe,
    layoutEditorOpen.get,
    layoutEditorOpen.get,
  );
  const editingSurface = useSyncExternalStore(
    layoutEditorSurface.subscribe,
    layoutEditorSurface.get,
    layoutEditorSurface.get,
  );
  const isEdited = editing && editingSurface === "sidebar";
  const itemIds = entries.flatMap((entry) => (entry.kind === "item" ? [entry.id] : []));

  useLayoutEditSurface({
    surface: "sidebar",
    slot: 1,
    axis: topBar ? "x" : "y",
    ids: itemIds,
    // A rule between two routes is not a route, so the id list is matched against
    // the item elements rather than every child of the column.
    selector: ".sidebar-item",
    active: isEdited,
    container: contentRef,
  });
  const rail = topBar ? (
    <SidebarTopBarNav
      entries={entries}
      drawer={drawer}
      surface={surface}
      contentRef={contentRef}
      isEdited={isEdited}
    />
  ) : (
    <SidebarScrollArea contentRef={contentRef} overlayHost={overlayHost}>
      <div
        className="sidebar-content"
        ref={contentRef}
        data-layout-surface={isEdited ? "sidebar" : undefined}
      >
        {entries.map((entry) =>
          entry.kind === "divider" ? (
            <SidebarRule item={entry} key={entry.id} />
          ) : (
            <SidebarEntry
              item={entry}
              expanded={false}
              drawer={drawer}
              tooltip={surface.labels !== "hidden"}
              key={entry.id}
            />
          ),
        )}
      </div>
    </SidebarScrollArea>
  );
  const audio = <AudioVolumeConsole />;
  const body = themeUi.policies.sidebar ? (
    <ThemeRegionComposer
      region="sidebar"
      parts={{ rail, audio }}
      critical={["rail", "audio"]}
      fallback={
        <>
          {rail}
          {audio}
        </>
      }
    />
  ) : (
    <>
      {rail}
      {audio}
    </>
  );

  return (
    <aside
      ref={attachSidebar}
      className="sidebar"
      aria-label={t(sidebar.label)}
      data-tip-placement={topBar ? "below" : "left"}
      data-surface-variant={surface.variant}
      data-surface-labels={surface.labels}
      data-surface-overflow={surface.overflow}
      role={sidebar.role}
      aria-orientation={
        sidebar.role === "toolbar" ? (topBar ? "horizontal" : "vertical") : undefined
      }
    >
      {topBar ? <div className="sidebar-topbar">{body}</div> : body}
      <ThemeRegion region="sidebar" />
    </aside>
  );
}
