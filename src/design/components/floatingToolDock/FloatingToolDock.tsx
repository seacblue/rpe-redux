/**
 * Shared bottom-docked tool surface for compact Inspector actions.
 *
 * The primitive owns the frame geometry, toolbar semantics, and the horizontal
 * overflow rule that keeps every text cell intact. Callers provide only the
 * tool cells, so different Inspector modes cannot drift apart through local
 * padding or positioning rules.
 */
import type { ReactNode } from "react";

export interface FloatingToolDockProps {
  children: ReactNode;
  ariaLabel: string;
  className?: string;
}

/** Renders one consistently sized, bottom-docked toolbar surface. */
export function FloatingToolDock({ children, ariaLabel, className = "" }: FloatingToolDockProps) {
  return (
    <div
      className={`design-floating-tool-dock${className ? ` ${className}` : ""}`}
      role="toolbar"
      aria-label={ariaLabel}
    >
      {children}
    </div>
  );
}
