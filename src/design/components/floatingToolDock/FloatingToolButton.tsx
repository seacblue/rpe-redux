/**
 * Compact action cell for the shared Inspector floating tool dock.
 *
 * The visible label is deliberately short so a row of tools stays scannable.
 * Callers may add a design glyph; the complete action name stays in the
 * accessible name and hover title. The enclosing dock can hide labels in its
 * narrow overlay variant without losing that accessible name.
 */
import { forwardRef } from "react";
import { Button, type ButtonProps } from "../button/Button.tsx";
import { Icon, type IconName } from "../icon/Icon.tsx";

/** Props for one compact tool cell with its complete action description. */
export interface FloatingToolButtonProps extends Omit<
  ButtonProps,
  "children" | "variant" | "size" | "block" | "iconText"
> {
  /** Optional design glyph shown before the compact action label. */
  icon?: IconName;
  /** Pixel size for the optional design glyph. */
  iconSize?: number;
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
  function FloatingToolButton(
    { label, description, icon, iconSize = 16, className = "", title, ...props },
    ref,
  ) {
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
        {icon && <Icon name={icon} size={iconSize} />}
        <span className="design-floating-tool-label">{label}</span>
      </Button>
    );
  },
);
