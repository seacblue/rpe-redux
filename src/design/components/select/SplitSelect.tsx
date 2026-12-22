/**
 * Split action with an attached single-choice dropdown owned by the design
 * system: shared SplitAction trigger, anchored listbox, roving keyboard
 * selection, content-scale typography, and the common control-popup motion.
 */
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useAnchoredPopover } from "../../patterns/useAnchoredPopover.ts";
import { useListbox } from "../../patterns/list/useListbox.ts";
import { usePresence } from "../../patterns/usePresence.ts";
import { SplitAction } from "../splitAction/SplitAction.tsx";

/** One selectable row in the attached split-select listbox. */
export interface SplitSelectOption {
  readonly id: string;
  readonly label: ReactNode;
  readonly disabled?: boolean;
  /** Extra data attributes applied to the option row. */
  readonly data?: Readonly<Record<string, string | undefined>>;
}

/** Imperative list controls passed to the primary action callback. */
export interface SplitSelectControls {
  readonly open: boolean;
  openList(): void;
  close(): void;
  toggle(): void;
}

/** Props for a split action whose toggle opens a design-owned listbox. */
export interface SplitSelectProps {
  /** Content inside the primary action half. */
  label: ReactNode;
  /** Accessible name for the whole split control and its popup. */
  ariaLabel: string;
  options: readonly SplitSelectOption[];
  selectedId?: string | null;
  /** Runs from the primary half; use `controls` when it should also open or close the list. */
  onAction(controls: SplitSelectControls): void;
  /** Receives the chosen option id after the list closes. */
  onSelect(id: string): void;
  actionId?: string;
  toggleId?: string;
  popupId?: string;
  actionData?: Record<string, string | undefined>;
  disabled?: boolean;
  actionDisabled?: boolean;
  toggleDisabled?: boolean;
  /** Keep the popup the width of the anchor instead of its natural minimum width. */
  matchAnchorWidth?: boolean;
  closeOnScroll?: boolean;
  emptyLabel?: ReactNode;
  className?: string;
  style?: CSSProperties;
  popupClassName?: string;
}

/** Shared overlay exit duration at normal motion speed. */
const SPLIT_SELECT_EXIT_MS = 180;

/** Design-owned split action + dropdown pair. */
export function SplitSelect({
  label,
  ariaLabel,
  options,
  selectedId = null,
  onAction,
  onSelect,
  actionId,
  toggleId,
  popupId,
  actionData,
  disabled = false,
  actionDisabled,
  toggleDisabled,
  matchAnchorWidth = true,
  closeOnScroll = true,
  emptyLabel,
  className = "",
  style,
  popupClassName = "",
}: SplitSelectProps) {
  const generatedId = useId().replaceAll(":", "");
  const resolvedPopupId = popupId ?? `redux-split-select-${generatedId}-list`;
  const [open, setOpen] = useState(false);
  const [uiScale, setUiScale] = useState("1");
  const anchorRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const presence = usePresence(open, SPLIT_SELECT_EXIT_MS);
  const selectedIndex = options.findIndex((option) => option.id === selectedId);
  const listbox = useListbox({
    count: options.length,
    selected: selectedIndex,
    onSelect: (index) => {
      const option = options[index];
      if (!option || option.disabled) {
        return;
      }
      setOpen(false);
      onSelect(option.id);
    },
    idPrefix: `${resolvedPopupId}-option`,
  });
  const popover = useAnchoredPopover({
    open: open && presence.mounted,
    anchor: anchorRef,
    panel: panelRef,
    onClose: () => setOpen(false),
    gap: 4,
    matchAnchorWidth,
    focusTarget: toggleRef,
    toggle: toggleRef,
    closeOnScroll,
  });

  /** Copy the toolbar/region content scale before the portal mounts. */
  const captureScale = () => {
    const anchor = anchorRef.current;
    if (anchor) {
      setUiScale(getComputedStyle(anchor).getPropertyValue("--ui-scale").trim() || "1");
    }
  };
  const openList = () => {
    captureScale();
    setOpen(true);
  };
  const close = () => setOpen(false);
  const toggle = () => {
    if (open) {
      setOpen(false);
    } else {
      openList();
    }
  };
  const controls: SplitSelectControls = { open, openList, close, toggle };

  useLayoutEffect(() => {
    if (!open || !presence.mounted) {
      return;
    }
    listRef.current?.focus({ preventScroll: true });
  }, [open, presence.mounted]);

  return (
    <>
      <SplitAction
        ref={anchorRef}
        label={label}
        ariaLabel={ariaLabel}
        actionId={actionId}
        toggleId={toggleId}
        toggleRef={toggleRef}
        popupId={resolvedPopupId}
        open={open}
        disabled={disabled}
        actionDisabled={actionDisabled}
        toggleDisabled={toggleDisabled}
        actionData={actionData}
        className={`redux-split-select${className ? ` ${className}` : ""}`}
        style={style}
        onAction={() => onAction(controls)}
        onToggle={toggle}
      />
      {presence.mounted &&
        createPortal(
          <div
            ref={panelRef}
            id={resolvedPopupId}
            className={`redux-control-popup redux-split-select-popup${popupClassName ? ` ${popupClassName}` : ""}`}
            data-state={presence.closing ? "closing" : "open"}
            style={{ ...popover.style, "--ui-scale": uiScale } as CSSProperties}
          >
            <div
              ref={listRef}
              className="redux-split-select-list"
              role="listbox"
              aria-label={ariaLabel}
              {...listbox.listProps}
            >
              {options.length === 0 ? (
                <p className="redux-split-select-empty">{emptyLabel}</p>
              ) : (
                options.map((option, index) => (
                  <div
                    key={option.id}
                    {...option.data}
                    {...listbox.optionProps(index)}
                    aria-disabled={option.disabled || undefined}
                    data-active={index === listbox.activeIndex || undefined}
                    className="redux-select-option redux-split-select-option"
                  >
                    {option.label}
                  </div>
                ))
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
