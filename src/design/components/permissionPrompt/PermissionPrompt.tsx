/**
 * Reusable floating permission prompt chrome.
 *
 * The module owns placement, open/closing animation, accessible title wiring,
 * and the fixed visual arrangement: icon, title, and close at the top, with an
 * optional primary action at the bottom-right. Callers provide only the content
 * and callbacks so product-specific permission logic stays outside design.
 */
import { useEffect, useId, useState, type AnimationEventHandler, type ReactNode } from "react";
import { Button } from "../button/Button.tsx";
import { IconButton } from "../button/IconButton.tsx";
import { Icon, type IconName } from "../icon/Icon.tsx";

type PermissionPromptPhase = "hidden" | "visible" | "closing";

/** Props for a floating permission prompt with optional primary action and dismissal. */
export interface PermissionPromptProps {
  /** Controls whether the prompt is mounted and visible. */
  open: boolean;
  /** Accent glyph shown in the prompt's top-left corner. */
  icon: IconName;
  /** Short heading announced before the explanation. */
  title: ReactNode;
  /** Explanation shown beneath the header and above the optional action row. */
  description: ReactNode;
  /** Optional label for a primary action in the bottom-right corner. */
  actionLabel?: ReactNode;
  /** Optional callback for the primary action while the prompt is open. */
  onAction?(): void;
  /** Optional secondary action rendered beside the primary action. */
  secondaryActionLabel?: ReactNode;
  /** Optional callback for the secondary action while the prompt is open. */
  onSecondaryAction?(): void;
  /** Disables the primary action while its caller is waiting for a result. */
  actionDisabled?: boolean;
  /** Accessible label for the top-right close button. */
  closeLabel: string;
  /** Invoked by the close button. */
  onClose(): void;
  /** Optional class applied to the floating host for a caller-owned hook. */
  className?: string;
}

/**
 * Floating permission prompt that keeps its exit animation local to the design
 * module. `open` may change rapidly; a reopening request cancels a pending exit.
 */
export function PermissionPrompt({
  open,
  icon,
  title,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  actionDisabled = false,
  closeLabel,
  onClose,
  className = "",
}: PermissionPromptProps): React.JSX.Element | null {
  const titleId = useId();
  const descriptionId = useId();
  const [phase, setPhase] = useState<PermissionPromptPhase>(open ? "visible" : "hidden");

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setPhase((current) => {
        if (open) {
          return "visible";
        }
        return current === "visible" ? "closing" : current;
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  if (phase === "hidden") {
    return null;
  }

  const hasAction =
    (actionLabel != null && onAction != null) ||
    (secondaryActionLabel != null && onSecondaryAction != null);
  const handleAnimationEnd: AnimationEventHandler<HTMLElement> = (event) => {
    if (phase === "closing" && event.animationName === "redux-permission-prompt-out") {
      setPhase("hidden");
    }
  };

  return (
    <div className={`redux-permission-prompt-live ${className}`.trim()}>
      <section
        className={`redux-permission-prompt${phase === "closing" ? " is-closing" : ""}${hasAction ? " has-action" : ""}`}
        role="status"
        aria-live="polite"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onAnimationEnd={handleAnimationEnd}
      >
        <div className="redux-permission-prompt-header">
          <Icon name={icon} size={18} className="redux-permission-prompt-icon" />
          <strong id={titleId} className="redux-permission-prompt-title">
            {title}
          </strong>
          <IconButton
            icon="close"
            size="small"
            compact
            className="redux-permission-prompt-close"
            label={closeLabel}
            onClick={onClose}
          />
        </div>
        <div className="redux-permission-prompt-copy">
          <div id={descriptionId} className="redux-permission-prompt-description">
            {description}
          </div>
        </div>
        {hasAction && (
          <div className="redux-permission-prompt-actions">
            {secondaryActionLabel != null && onSecondaryAction != null && (
              <Button
                variant="outlined"
                size="sm"
                className="redux-permission-prompt-secondary-action"
                onClick={onSecondaryAction}
              >
                {secondaryActionLabel}
              </Button>
            )}
            {actionLabel != null && onAction != null && (
              <Button
                variant="solid"
                size="sm"
                className="redux-permission-prompt-action"
                disabled={actionDisabled}
                onClick={onAction}
              >
                {actionLabel}
              </Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
