/**
 * Pure-text action cell for the shared Inspector floating tool dock.
 *
 * The visible label is deliberately short so a row of tools stays scannable.
 * The complete action name stays in the accessible name and hover title. The
 * enclosing dock preserves text in every width and scrolls when necessary.
 */
import { forwardRef } from "react";
import { Button, type ButtonProps } from "../button/Button.tsx";

/** Props for one text-only tool cell with its complete action description. */
export interface FloatingToolButtonProps extends Omit<
  ButtonProps,
  "children" | "variant" | "size" | "block" | "iconText"
> {
  /** Visible two-character (or locale-short) action label. */
  label: string;
  /** Complete action name used by assistive technology and the tooltip. */
  description: string;
}

/**
 * Renders one dock action and forwards its native button ref to the owner.
 *
 * The shared button chrome remains design-owned; feature docks supply only
 * labels, optional tooltip descriptions, and their existing events.
 */
export const FloatingToolButton = forwardRef<HTMLButtonElement, FloatingToolButtonProps>(
  function FloatingToolButton({ label, description, className = "", title, ...props }, ref) {
    return (
      <Button
        ref={ref}
        {...props}
        variant="ghost"
        size="sm"
        className={`design-floating-tool-button${className ? ` ${className}` : ""}`}
        aria-label={description}
        data-tip-title={props["data-tip-title"] ?? title ?? description}
      >
        <span className="design-floating-tool-label">{label}</span>
      </Button>
    );
  },
);
