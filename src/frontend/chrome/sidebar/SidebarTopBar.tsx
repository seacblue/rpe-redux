/**
 * Horizontal top-bar sidebar surface.
 *
 * Every registered navigation entry keeps its host button, active state, status
 * dot, badge, drawer binding, and activation path. Labels follow the recipe and
 * per-item overrides; entries that exceed the visible track either scroll on one
 * horizontal axis or move into a "more" menu while the audio console stays its
 * own button and anchored popover.
 */
import { uiScrollBehavior } from "../../../design/patterns/motion.ts";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "../../../design/components/button/Button.tsx";
import { IconButton } from "../../../design/components/button/IconButton.tsx";
import { Divider } from "../../../design/components/divider/Divider.tsx";
import { Icon, iconName } from "../../../design/components/icon/Icon.tsx";
import { useAnchoredPopover } from "../../../design/patterns/useAnchoredPopover.ts";
import { useTranslation } from "../../../i18n/react.ts";
import { readFloatingHost } from "../../overlays/floatingHost.ts";
import type { ResolvedSidebarSurface } from "../../platform/themeSurfaces.ts";
import type { DrawerState } from "../drawer/drawerPanes.ts";
import type {
  SidebarNavigationDivider,
  SidebarNavigationEntry,
  SidebarNavigationItem,
} from "./navigation.ts";
import { useSidebarDrawerTrigger, useSidebarEntryState } from "./sidebarEntryState.ts";

interface TopBarDisplay {
  readonly icon: boolean;
  readonly label: boolean;
  readonly tooltip: boolean;
}

/** Resolve one navigation entry's icon, label, and tooltip presentation. */
function topBarDisplay(
  item: SidebarNavigationItem,
  surface: ResolvedSidebarSurface,
): TopBarDisplay {
  const override = surface.items[item.id];
  const mode =
    override && override !== "auto" ? override : surface.labels === "show" ? "icon-label" : "icon";
  const label = mode === "icon-label" || mode === "label";
  const tooltip = !label && (override === "icon" ? true : surface.labels === "tooltip");
  return { icon: mode !== "label", label, tooltip };
}

/** One horizontal top-bar entry, also used off-screen for overflow measuring. */
function TopBarEntry({
  item,
  drawer,
  surface,
  overflowed,
}: {
  item: SidebarNavigationItem;
  drawer: DrawerState;
  surface: ResolvedSidebarSurface;
  overflowed: boolean;
}) {
  const { tRaw } = useTranslation();
  const state = useSidebarEntryState(item, drawer);
  const trigger = useSidebarDrawerTrigger(item.drawerPaneId, !overflowed);
  if (!state.visible) {
    return null;
  }
  const display = topBarDisplay(item, surface);
  const label = tRaw(item.label);
  return (
    <div
      className="sidebar-item surface-topbar-item"
      data-layout-item={item.id}
      data-surface-entry={item.id}
      data-overflowed={overflowed ? "true" : undefined}
      aria-hidden={overflowed || undefined}
      inert={overflowed || undefined}
    >
      <Button
        ref={trigger}
        id={overflowed ? undefined : item.domId}
        type="button"
        variant="plain"
        className={`redux-rail-item surface-topbar-button${state.active ? " is-selected" : ""}`}
        aria-label={label}
        aria-pressed={state.active ? true : undefined}
        data-tip-title={display.tooltip && !overflowed ? label : undefined}
        data-tip-placement={display.tooltip && !overflowed ? "below" : undefined}
        data-pane={item.drawerPaneId === undefined ? (item.panelId ?? item.id) : undefined}
        data-drawer-pane={item.drawerPaneId}
        data-item-display={
          display.label && display.icon ? "icon-label" : display.label ? "label" : "icon"
        }
        tabIndex={overflowed ? -1 : undefined}
        onClick={() => item.onActivate()}
      >
        {display.icon && (
          <span className="redux-rail-item-icon">
            <Icon name={iconName(item.icon)} size={18} />
            {state.indicator && <span className="redux-rail-status-dot" aria-hidden="true" />}
          </span>
        )}
        {display.label && <span className="redux-rail-item-label">{label}</span>}
      </Button>
      {state.badge > 0 && (
        <span className="redux-sidebar-badge" data-tone={state.badgeTone} aria-hidden="true">
          {state.badge > 99 ? "99+" : state.badge}
        </span>
      )}
    </div>
  );
}

/** One rule between top-bar groups, hidden when its side overflows. */
function TopBarDivider({
  entry,
  overflowed,
}: {
  entry: SidebarNavigationDivider;
  overflowed: boolean;
}) {
  return (
    <div
      className="surface-topbar-divider"
      data-surface-entry={entry.id}
      data-overflowed={overflowed ? "true" : undefined}
      aria-hidden="true"
      inert={overflowed || undefined}
    >
      <Divider axis="y" />
    </div>
  );
}

/** One overflowed entry rendered as a row in the anchored more menu. */
function TopBarMenuItem({
  item,
  drawer,
  onActivated,
}: {
  item: SidebarNavigationItem;
  drawer: DrawerState;
  onActivated(): void;
}) {
  const { tRaw } = useTranslation();
  const state = useSidebarEntryState(item, drawer);
  const trigger = useSidebarDrawerTrigger(item.drawerPaneId, true);
  if (!state.visible) {
    return null;
  }
  const label = tRaw(item.label);
  return (
    <Button
      ref={trigger}
      id={item.domId}
      type="button"
      variant="plain"
      role="menuitem"
      className={`surface-topbar-menu-item${state.active ? " is-selected" : ""}`}
      aria-label={label}
      data-pane={item.drawerPaneId === undefined ? (item.panelId ?? item.id) : undefined}
      data-drawer-pane={item.drawerPaneId}
      onClick={() => {
        onActivated();
        item.onActivate();
      }}
    >
      <span className="redux-rail-item-icon">
        <Icon name={iconName(item.icon)} size={16} />
        {state.indicator && <span className="redux-rail-status-dot" aria-hidden="true" />}
      </span>
      <span className="surface-topbar-menu-label">{label}</span>
      {state.badge > 0 && (
        <span className="redux-sidebar-badge" data-tone={state.badgeTone} aria-hidden="true">
          {state.badge > 99 ? "99+" : state.badge}
        </span>
      )}
    </Button>
  );
}

const sameVisible = (
  previous: ReadonlySet<string> | null,
  next: ReadonlySet<string> | null,
): boolean => {
  if (previous === next) {
    return true;
  }
  if (!previous || !next || previous.size !== next.size) {
    return false;
  }
  for (const id of previous) {
    if (!next.has(id)) {
      return false;
    }
  }
  return true;
};

/** Horizontal navigation rail inside the top-bar sidebar surface. */
export function SidebarTopBarNav({
  entries,
  drawer,
  surface,
  contentRef,
  isEdited,
}: {
  entries: readonly SidebarNavigationEntry[];
  drawer: DrawerState;
  surface: ResolvedSidebarSurface;
  contentRef: RefObject<HTMLDivElement | null>;
  isEdited: boolean;
}) {
  const { t } = useTranslation();
  const navRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const scrollMode = surface.overflow === "scroll";
  const [layout, setLayout] = useState<{
    readonly visible: ReadonlySet<string> | null;
    readonly hasMore: boolean;
  }>({ visible: null, hasMore: false });
  const [menuOpen, setMenuOpen] = useState(false);
  const menuVisible = menuOpen && layout.hasMore;
  const [scroll, setScroll] = useState({ start: false, end: false });
  const popover = useAnchoredPopover({
    open: menuVisible && !scrollMode,
    anchor: moreRef,
    panel: menuRef,
    onClose: () => setMenuOpen(false),
    align: "end",
    gap: 6,
    toggle: moreRef,
    restoreFocus: true,
  });

  const measure = useCallback(() => {
    const nav = navRef.current;
    const list = contentRef.current;
    if (!nav || !list || scrollMode) {
      return;
    }
    const widths = new Map<string, number>();
    for (const node of list.querySelectorAll<HTMLElement>("[data-surface-entry]")) {
      const id = node.dataset.surfaceEntry;
      if (id) {
        widths.set(id, node.getBoundingClientRect().width);
      }
    }
    const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0;
    const available = nav.clientWidth;
    const moreWidth = moreRef.current?.getBoundingClientRect().width ?? 34;
    const compute = (limit: number) => {
      const visible = new Set<string>();
      let used = 0;
      let pendingDivider: { id: string; width: number } | null = null;
      let overflow = false;
      for (const entry of entries) {
        const width = widths.get(entry.id);
        if (width === undefined) {
          continue;
        }
        if (entry.kind === "divider") {
          if (used > 0) {
            pendingDivider = { id: entry.id, width };
          }
          continue;
        }
        const dividerCost = pendingDivider && used > 0 ? gap + pendingDivider.width : 0;
        const next = used + (used > 0 ? gap : 0) + dividerCost + width;
        if (next > limit + 0.5) {
          overflow = true;
          break;
        }
        if (pendingDivider && used > 0) {
          visible.add(pendingDivider.id);
          used += gap + pendingDivider.width;
        }
        used += (used > 0 ? gap : 0) + width;
        visible.add(entry.id);
        pendingDivider = null;
      }
      return { visible, overflow };
    };
    const full = compute(available);
    const next = full.overflow
      ? { ...compute(Math.max(0, available - moreWidth - gap)), hasMore: true }
      : { visible: null, hasMore: false };
    setLayout((previous) =>
      previous.hasMore === next.hasMore && sameVisible(previous.visible, next.visible)
        ? previous
        : next,
    );
    if (!next.hasMore) {
      setMenuOpen((current) => (current ? false : current));
    }
  }, [contentRef, entries, scrollMode]);

  useLayoutEffect(() => {
    if (scrollMode) {
      return undefined;
    }
    const nav = navRef.current;
    const list = contentRef.current;
    if (!nav || !list) {
      return undefined;
    }
    let frame = 0;
    const schedule = () => {
      if (frame) {
        return;
      }
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    measure();
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(nav);
    resizeObserver.observe(list);
    const mutationObserver = new MutationObserver(schedule);
    mutationObserver.observe(list, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["data-overflowed"],
    });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) {
        window.cancelAnimationFrame(frame);
      }
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [contentRef, measure, scrollMode, entries, surface]);

  const updateScroll = useCallback(() => {
    const list = contentRef.current;
    if (!list) {
      return;
    }
    const start = list.scrollLeft > 1;
    const end = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
    setScroll((previous) =>
      previous.start === start && previous.end === end ? previous : { start, end },
    );
  }, [contentRef]);

  useEffect(() => {
    if (!scrollMode) {
      return undefined;
    }
    const list = contentRef.current;
    if (!list) {
      return undefined;
    }
    const onWheel = (event: WheelEvent) => {
      if (
        Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
        list.scrollWidth <= list.clientWidth
      ) {
        return;
      }
      event.preventDefault();
      list.scrollLeft += event.deltaY;
    };
    list.addEventListener("wheel", onWheel, { passive: false });
    list.addEventListener("scroll", updateScroll, { passive: true });
    const resizeObserver = new ResizeObserver(updateScroll);
    resizeObserver.observe(list);
    const mutationObserver = new MutationObserver(updateScroll);
    mutationObserver.observe(list, { childList: true, subtree: true, characterData: true });
    updateScroll();
    return () => {
      list.removeEventListener("wheel", onWheel);
      list.removeEventListener("scroll", updateScroll);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [contentRef, entries, scrollMode, updateScroll]);

  useEffect(() => {
    if (!menuVisible) {
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => {
      menuRef.current
        ?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
        ?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [menuVisible]);

  const overflowItems =
    layout.hasMore && layout.visible
      ? entries.filter(
          (entry): entry is SidebarNavigationItem =>
            entry.kind === "item" && !layout.visible?.has(entry.id),
        )
      : [];
  const scrollBy = (direction: -1 | 1) => {
    const list = contentRef.current;
    if (!list) {
      return;
    }
    list.scrollBy({
      left: direction * Math.max(160, list.clientWidth * 0.75),
      behavior: uiScrollBehavior(),
    });
  };

  return (
    <div ref={navRef} className="surface-topbar-nav" data-surface-overflow={surface.overflow}>
      {scrollMode && (
        <IconButton
          className={`surface-topbar-scroll is-start${scroll.start ? " is-visible" : ""}`}
          icon="chevronLeft"
          size={24}
          label={t("chrome.sidebar.scrollLeft")}
          tooltip={false}
          disabled={!scroll.start}
          tabIndex={scroll.start ? 0 : -1}
          onClick={() => scrollBy(-1)}
        />
      )}
      <div
        ref={contentRef}
        className="sidebar-content surface-topbar-list"
        data-layout-surface={isEdited ? "sidebar" : undefined}
      >
        {entries.map((entry) =>
          entry.kind === "divider" ? (
            <TopBarDivider
              key={entry.id}
              entry={entry}
              overflowed={layout.hasMore && layout.visible ? !layout.visible.has(entry.id) : false}
            />
          ) : (
            <TopBarEntry
              key={entry.id}
              item={entry}
              drawer={drawer}
              surface={surface}
              overflowed={layout.hasMore && layout.visible ? !layout.visible.has(entry.id) : false}
            />
          ),
        )}
      </div>
      {!scrollMode && layout.hasMore && (
        <div className="surface-topbar-more">
          <IconButton
            ref={moreRef}
            className="surface-topbar-more-trigger"
            icon="more"
            size={24}
            label={t("chrome.sidebar.more")}
            active={menuVisible}
            aria-haspopup="menu"
            aria-expanded={menuVisible}
            aria-controls={menuVisible ? menuId : undefined}
            onClick={() => setMenuOpen((current) => !current)}
          />
        </div>
      )}
      {scrollMode && (
        <IconButton
          className={`surface-topbar-scroll is-end${scroll.end ? " is-visible" : ""}`}
          icon="chevronRight"
          size={24}
          label={t("chrome.sidebar.scrollRight")}
          tooltip={false}
          disabled={!scroll.end}
          tabIndex={scroll.end ? 0 : -1}
          onClick={() => scrollBy(1)}
        />
      )}
      {!scrollMode &&
        menuVisible &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            className="surface-topbar-menu"
            role="menu"
            aria-label={t("chrome.sidebar.moreMenu")}
            data-placement={popover.side}
            style={popover.style}
          >
            {overflowItems.map((item) => (
              <TopBarMenuItem
                key={item.id}
                item={item}
                drawer={drawer}
                onActivated={() => setMenuOpen(false)}
              />
            ))}
          </div>,
          readFloatingHost() ?? document.body,
        )}
    </div>
  );
}
