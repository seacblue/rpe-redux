/**
 * Chrome around the chart-structure tree: the add footer and the marquee
 * rectangle.
 *
 * These pieces render outside the scrolling list but belong to the same panel,
 * so they take their already-computed state and emit intents upward.
 */
import type { CSSProperties } from "react";
import { Button } from "../../../../../design/components/button/Button.tsx";
import { Icon } from "../../../../../design/components/icon/Icon.tsx";
import { readTimelineNoteMarqueeColors } from "../../../editor/canvas/palette.ts";
import { FooterActions, FooterBar } from "../../../../../design/components/footer/FooterBar.tsx";

interface LineTreeFooterProps {
  /** Present while several lines are selected, so batch editing stays one press away. */
  multiEditLabel?: string;
  onEditSelection?(): void;
  /** Visible, section-specific create action. */
  addLabel: string;
  onAdd(anchor: HTMLElement): void;
  /** Disable creation while the matching optional editing capability is off. */
  addDisabled?: boolean;
  /** Optional second action for adding a folder around the list contents. */
  folderLabel?: string;
  onAddFolder?(): void;
}

/** Section-specific create actions and multi-edit controls pinned under a list. */
export function LineTreeFooter({
  multiEditLabel,
  onEditSelection,
  addLabel,
  onAdd,
  addDisabled = false,
  folderLabel,
  onAddFolder,
}: LineTreeFooterProps) {
  const multiEdit = multiEditLabel && onEditSelection;
  return (
    <FooterBar>
      <FooterActions>
        {folderLabel && onAddFolder && (
          <Button
            type="button"
            variant="outlined"
            aria-label={folderLabel}
            tabIndex={0}
            onClick={onAddFolder}
          >
            <Icon name="folder" size={14} />
            <span className="redux-button-label">{folderLabel}</span>
          </Button>
        )}
        <Button
          type="button"
          variant={multiEdit ? "outlined" : "solid"}
          aria-label={addLabel}
          tabIndex={0}
          disabled={addDisabled}
          onClick={(event) => onAdd(event.currentTarget)}
        >
          <Icon name="plus" size={14} />
          <span className="redux-button-label">{addLabel}</span>
        </Button>
        {multiEdit && (
          <Button type="button" variant="solid" tabIndex={0} onClick={onEditSelection}>
            <Icon name="sliders" size={14} />
            <span className="redux-button-label">{multiEditLabel}</span>
          </Button>
        )}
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
