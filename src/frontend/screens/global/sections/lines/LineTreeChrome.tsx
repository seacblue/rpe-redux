/**
 * Chrome around the chart-structure tree: the add/delete footer and the marquee
 * rectangle.
 *
 * These pieces render outside the scrolling list but belong to the same panel,
 * so they take their already-computed state and emit intents upward.
 */
import { useState, type ReactNode } from "react";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { t } from "../../../../../i18n/index.ts";
import { readTimelineNoteMarqueeColors } from "../../../editor/canvas/palette.ts";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";
import {
  ContextMenuPopup,
  ContextMenuSubmenu,
  createContextMenuState,
  type ContextMenuSnapshot,
} from "../../../../overlays/contextMenu/ContextMenuPopup.tsx";
import { MenuItem } from "../../../../../design/components/menu/MenuSurface.tsx";

type LineTreeCreateKind = "line" | "noise" | "group";

interface LineTreeCreateMenuProps {
  canAddNoise: boolean;
  variant: "solid" | "outlined";
  onCreate(kind: LineTreeCreateKind, anchor: HTMLElement): void;
}

/** The single add button and its second-level create menu. */
function LineTreeCreateMenu({ canAddNoise, variant, onCreate }: LineTreeCreateMenuProps) {
  const [menu] = useState(() => createContextMenuState<ContextMenuSnapshot>());
  const [submenuKind, setSubmenuKind] = useState<"line" | "noise" | null>(null);

  const openMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const anchor = event.currentTarget;
    const rect = anchor.getBoundingClientRect();
    setSubmenuKind(null);
    menu.set({ owner: anchor, x: rect.left, y: rect.bottom, actions: [] });
  };

  const choose = (kind: LineTreeCreateKind, snapshot: ContextMenuSnapshot, close: () => void) => {
    setSubmenuKind(null);
    close();
    if (snapshot.owner) {
      onCreate(kind, snapshot.owner);
    }
  };

  const submenu: ReactNode = submenuKind ? (
    <ContextMenuSubmenu
      label={t(
        submenuKind === "line"
          ? "editorPanels.linePanel.addLineCountMenu"
          : "editorPanels.linePanel.addNoiseCountMenu",
      )}
      onClose={() => setSubmenuKind(null)}
    >
      <MenuItem
        label={t(
          submenuKind === "line"
            ? "editorPanels.linePanel.addLineCountMenu"
            : "editorPanels.linePanel.addNoiseCountMenu",
        )}
        onClick={() => {
          const snapshot = menu.get();
          if (snapshot) {
            choose(submenuKind, snapshot, () => menu.set(null));
          }
        }}
      />
    </ContextMenuSubmenu>
  ) : null;

  return (
    <>
      <Button
        type="button"
        variant={variant}
        data-tip-desc={t("editorPanels.linePanel.addMenuHint")}
        aria-haspopup="menu"
        onClick={openMenu}
      >
        <Icon name="plus" size={14} />
        <span className="redux-button-label">{t("editorPanels.linePanel.addMenu")}</span>
      </Button>
      <ContextMenuPopup
        store={menu}
        label={t("editorPanels.linePanel.addMenu")}
        className="line-tree-add-menu"
        submenu={submenu}
      >
        {(snapshot, close) => (
          <>
            <MenuItem
              label={t("editorPanels.linePanel.addLineMenu")}
              icon={<Icon name="plus" size={14} />}
              expandable
              expanded={submenuKind === "line"}
              onClick={() => setSubmenuKind("line")}
            />
            {canAddNoise && (
              <MenuItem
                label={t("editorPanels.linePanel.addNoiseMenu")}
                icon={<Icon name="plus" size={14} />}
                expandable
                expanded={submenuKind === "noise"}
                onClick={() => setSubmenuKind("noise")}
              />
            )}
            <MenuItem
              label={t("editorPanels.linePanel.addGroupMenu")}
              icon={<Icon name="plus" size={14} />}
              onClick={() => choose("group", snapshot, close)}
            />
          </>
        )}
      </ContextMenuPopup>
    </>
  );
}

interface LineTreeFooterProps {
  deleteEnabled: boolean;
  deleteLabel: string;
  canAddNoise: boolean;
  /** Present while several lines are selected, so batch editing stays one press away. */
  multiEditLabel?: string;
  onEditSelection?(): void;
  onCreate(kind: LineTreeCreateKind, anchor: HTMLElement): void;
  onDelete(): void;
}

/** Add-menu, delete, and multi-edit actions pinned under the list. */
export function LineTreeFooter({
  deleteEnabled,
  deleteLabel,
  canAddNoise,
  multiEditLabel,
  onEditSelection,
  onCreate,
  onDelete,
}: LineTreeFooterProps) {
  const multiEdit = multiEditLabel && onEditSelection;
  return (
    <FooterBar variant="compact" className="line-tree-footer">
      {multiEdit && (
        <Button type="button" variant="solid" block onClick={onEditSelection}>
          <Icon name="sliders" size={14} />
          <span className="redux-button-label">{multiEditLabel}</span>
        </Button>
      )}
      <FooterActions className="line-tree-footer-primary">
        <LineTreeCreateMenu
          canAddNoise={canAddNoise}
          variant={multiEdit ? "outlined" : "solid"}
          onCreate={onCreate}
        />
      </FooterActions>
      <FooterActions className="line-tree-footer-actions">
        <Button type="button" variant="danger" disabled={!deleteEnabled} onClick={onDelete}>
          <Icon name="trash" size={14} />
          <span className="redux-button-label">{deleteLabel}</span>
        </Button>
      </FooterActions>
    </FooterBar>
  );
}

interface LineTreeMarqueeBoxProps {
  box: { left: number; top: number; width: number; height: number } | null;
}

/** The shift-drag selection rectangle, positioned in client coordinates. */
export function LineTreeMarqueeBox({ box }: LineTreeMarqueeBoxProps) {
  if (!box) {
    return null;
  }
  const colors = readTimelineNoteMarqueeColors();
  return (
    <div
      className="line-tree-marquee"
      style={
        {
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
          "--line-selection-marquee-fill": colors.fill,
          "--line-selection-marquee-stroke": colors.stroke,
        } as CSSProperties
      }
      aria-hidden="true"
    />
  );
}
