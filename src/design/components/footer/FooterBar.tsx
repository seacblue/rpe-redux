/**
 * The shared actions footer for panels, settings pages, and inspector panes.
 *
 * The base strip keeps actions at the trailing edge with one top divider. The
 * compact variant owns the two-row arrangement for narrow list columns: direct
 * children are primary actions, while `FooterActions` groups secondary and
 * destructive actions on the second row. Callers supply semantic `Button`
 * variants and never restate the footer strip or action-group classes.
 */
import type { HTMLAttributes, ReactNode } from "react";

/** Layout variants for action footers. */
export type FooterBarVariant = "default" | "compact";

export interface FooterBarProps extends HTMLAttributes<HTMLDivElement> {
  /** `compact` stacks a primary action above a row of secondary actions. */
  variant?: FooterBarVariant;
  children?: ReactNode;
}

/** The one action footer strip; use `variant="compact"` in narrow list columns. */
export function FooterBar({
  variant = "default",
  className = "",
  children,
  ...props
}: FooterBarProps) {
  const classes = [
    "redux-footer-bar",
    variant === "compact" ? "redux-footer-bar-compact" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={classes} data-variant={variant} {...props}>
      {children}
    </div>
  );
}

/** The trailing action group shared by footers and panel action rows. */
export function FooterActions({
  className = "",
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return (
    <div className={`redux-footer-actions${className ? ` ${className}` : ""}`} {...props}>
      {children}
    </div>
  );
}
