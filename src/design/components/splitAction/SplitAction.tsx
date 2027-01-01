/**
 * Split-action primitive: a button joined to a chevron menu trigger that shares
 * one border, radius, and background. The button keeps its semantic variant and
 * size; the popup and chosen action belong to the caller.
 */
import { forwardRef, type CSSProperties, type ReactNode, type Ref } from "react";
import { DropdownChevron } from "../select/DropdownTrigger.tsx";

/** Props for the split action: one label, two handlers, and optional per-half overrides. */
export interface SplitActionProps {
  label: ReactNode;
  ariaLabel: string;
  actionId?: string;
  toggleId?: string;
  popupId?: string;
  open?: boolean;
  /** Disables both halves unless a specific half overrides it. */
  disabled?: boolean;
  /** The action half only; useful when the menu must stay reachable. */
  actionDisabled?: boolean;
  /** The menu half only. */
  toggleDisabled?: boolean;
  /** Surface treatment matching the shared button variants. */
  variant?: "outlined" | "solid";
  /** Height and label preset matching the shared button sizes. */
  size?: "sm" | "md";
  className?: string;
  /** Caller-owned layout variable for a surface variant; styling stays in sheets. */
  style?: CSSProperties;
  actionData?: Record<string, string | undefined>;
  actionRef?: Ref<HTMLButtonElement>;
  toggleRef?: Ref<HTMLButtonElement>;
  onAction(): void;
  onToggle(): void;
}

/** A primary action joined to a menu trigger that shares one border, radius, and background. */
export const SplitAction = forwardRef<HTMLDivElement, SplitActionProps>(function SplitAction(
  {
    label,
    ariaLabel,
    actionId,
    toggleId,
    popupId,
    open = false,
    disabled = false,
    actionDisabled,
    toggleDisabled,
    variant = "outlined",
    size = "md",
    className = "",
    style,
    actionData,
    actionRef,
    toggleRef,
    onAction,
    onToggle,
  },
  ref,
) {
  const classes = [
    "redux-split-action",
    `redux-split-action-${variant}`,
    `redux-split-action-${size}`,
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div ref={ref} className={classes} style={style}>
      <button
        ref={actionRef}
        id={actionId}
        type="button"
        className="redux-split-action-main"
        disabled={actionDisabled ?? disabled}
        onClick={onAction}
        {...actionData}
      >
        {label}
      </button>
      <button
        ref={toggleRef}
        id={toggleId}
        type="button"
        className="redux-split-action-toggle"
        aria-label={ariaLabel}
        data-tip-title={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={popupId}
        disabled={toggleDisabled ?? disabled}
        onClick={onToggle}
      >
        <DropdownChevron expanded={open} />
      </button>
    </div>
  );
});
