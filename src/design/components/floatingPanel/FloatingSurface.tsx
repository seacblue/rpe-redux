/**
 * The shared visual shell for anchored floating surfaces (non-modal panels and
 * menus). Placement and dismissal stay with `useAnchoredPopover` or the
 * context-menu popup; this component owns the popover surface tokens, radius,
 * elevation, entrance motion, and variant padding.
 */
import { forwardRef, type HTMLAttributes, type ReactNode } from "react";

export type FloatingSurfaceVariant = "panel" | "menu" | "confirm";
export type FloatingSurfacePlacement = "top" | "bottom";

export interface FloatingSurfaceProps extends HTMLAttributes<HTMLDivElement> {
  variant?: FloatingSurfaceVariant;
  placement?: FloatingSurfacePlacement;
  /** Keeps an anchored surface mounted for its exit pass when its owner closes it. */
  state?: "open" | "closing";
  children?: ReactNode;
}

/** The shared anchored popover surface; menus still use `MenuSurface` inside it. */
export const FloatingSurface = forwardRef<HTMLDivElement, FloatingSurfaceProps>(
  function FloatingSurface(
    { variant = "panel", placement = "bottom", state, className = "", children, ...props },
    ref,
  ) {
    return (
      <div
        ref={ref}
        className={`redux-floating-surface${className ? ` ${className}` : ""}`}
        data-variant={variant}
        data-placement={placement}
        data-state={state}
        {...props}
      >
        {children}
      </div>
    );
  },
);
