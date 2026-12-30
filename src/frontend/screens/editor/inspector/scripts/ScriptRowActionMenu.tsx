/**
 * Floating overflow and context menu for local user script rows.
 *
 * Isolates portal placement and keyboard navigation so `ExtensionScriptList`
 * stays focused on tree state and library mutations.
 */
import {
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import {
  MenuItem,
  MenuSeparator,
  MenuSurface,
} from "../../../../../design/components/menu/MenuSurface.tsx";
import { useOverlayHost } from "../../../../../design/patterns/portalHost.tsx";
import {
  POPOVER_EDGE,
  resolvePopoverLeft,
  useAnchoredPopover,
} from "../../../../../design/patterns/useAnchoredPopover.ts";
import { useTranslation } from "../../../../../i18n/react.ts";

const ROW_MENU_ESTIMATED_WIDTH = 304;
const ROW_MENU_ESTIMATED_HEIGHT = 96;

/** Active anchor snapshot for a local script row action menu. */
export interface ScriptRowMenuState {
  readonly kind: "menu";
  readonly scriptId: string;
  readonly anchor: HTMLElement;
  readonly rowElement: HTMLElement;
  readonly pointer?: { readonly x: number; readonly y: number };
}

/** Move focus among enabled menu items inside one floating MenuSurface. */
function handleMenuSurfaceKeyDown(
  event: ReactKeyboardEvent<HTMLDivElement>,
  panel: HTMLDivElement | null,
): void {
  const items = panel
    ? Array.from(panel.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'))
    : [];
  if (!items.length) {
    return;
  }
  const active = items.indexOf(panel?.ownerDocument.activeElement as HTMLElement);
  const nextIndex =
    event.key === "ArrowDown"
      ? (active + 1 + items.length) % items.length
      : event.key === "ArrowUp"
        ? (active - 1 + items.length) % items.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : -1;
  if (nextIndex >= 0) {
    event.preventDefault();
    items[nextIndex]?.focus({ preventScroll: true });
  }
}

/** Shared row overflow/context menu for local user scripts. */
export function ScriptRowActionMenu({
  menu,
  onClose,
  onRename,
  onDelete,
}: {
  readonly menu: ScriptRowMenuState | null;
  onClose(): void;
  onRename(): void;
  onDelete(): void;
}) {
  const { t } = useTranslation();
  const overlayHost = useOverlayHost();
  const panelRef = useRef<HTMLDivElement>(null);
  const anchorRef = useMemo<RefObject<HTMLElement | null>>(
    () => ({ current: menu?.anchor ?? null }),
    [menu],
  );
  const { style, side } = useAnchoredPopover({
    open: menu !== null,
    anchor: anchorRef,
    panel: panelRef,
    onClose,
    align: "end",
    gap: 4,
    toggle: menu?.pointer ? undefined : anchorRef,
    blockOutsidePointer: true,
  });

  useEffect(() => {
    if (!menu) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      panelRef.current
        ?.querySelector<HTMLElement>('[role="menuitem"]')
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [menu]);

  if (!menu) {
    return null;
  }

  const effectiveStyle: CSSProperties = menu.pointer
    ? {
        ...style,
        left: resolvePopoverLeft(menu.pointer.x, ROW_MENU_ESTIMATED_WIDTH, window.innerWidth),
        top: Math.min(
          Math.max(POPOVER_EDGE, menu.pointer.y),
          Math.max(POPOVER_EDGE, window.innerHeight - ROW_MENU_ESTIMATED_HEIGHT - POPOVER_EDGE),
        ),
      }
    : style;

  return createPortal(
    <div
      ref={panelRef}
      className="redux-split-select-popup redux-menu-popup"
      data-script-row-menu={menu.scriptId}
      data-align={menu.pointer ? "start" : "end"}
      data-placement={side}
      style={effectiveStyle}
    >
      <MenuSurface
        label={t("workspace.welcome.moreMenu")}
        onKeyDown={(event) => handleMenuSurfaceKeyDown(event, panelRef.current)}
      >
        <MenuItem
          icon={<Icon name="pencil" size={14} />}
          label={t("workspace.scripts.studio.library.rename")}
          shortcut="F2"
          onClick={onRename}
        />
        <MenuSeparator />
        <MenuItem
          danger
          icon={<Icon name="trash" size={14} />}
          label={t("workspace.scripts.studio.library.delete")}
          shortcut="Del"
          onClick={onDelete}
        />
      </MenuSurface>
    </div>,
    overlayHost ?? menu.anchor.ownerDocument.body,
  );
}
