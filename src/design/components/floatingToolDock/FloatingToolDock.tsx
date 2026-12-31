/**
 * Shared dock surface for compact Inspector actions.
 *
 * The primitive owns the frame geometry, toolbar semantics, and the default
 * horizontal overflow rule that keeps every text cell intact. Overlay callers can
 * opt into a vertical layer-local variant while still sharing the same frame.
 */
import type { CSSProperties, PointerEventHandler, ReactNode } from "react";

export interface FloatingToolDockProps {
  children: ReactNode;
  ariaLabel: string;
  className?: string;
  /** Optional feature-owned identifier for automation and styling hooks. */
  "data-tool"?: string;
  /** Layout axis; the default keeps existing bottom docks horizontal. */
  axis?: "x" | "y";
  /** Placement mode; the default keeps existing docks in normal sticky flow. */
  placement?: "sticky" | "floating";
  /** Optional pointer hooks for a caller-owned drag surface. */
  onPointerDown?: PointerEventHandler<HTMLDivElement>;
  onPointerEnter?: PointerEventHandler<HTMLDivElement>;
  onPointerLeave?: PointerEventHandler<HTMLDivElement>;
  /** Optional inline position used by floating, movable docks. */
  style?: CSSProperties;
}

/** Renders one consistently sized sticky or layer-floating toolbar surface. */
export function FloatingToolDock({
  children,
  ariaLabel,
  className = "",
  "data-tool": dataTool,
  axis = "x",
  placement = "sticky",
  onPointerDown,
  onPointerEnter,
  onPointerLeave,
  style,
}: FloatingToolDockProps) {
  return (
    <div
      className={`design-floating-tool-dock${className ? ` ${className}` : ""}`}
      role="toolbar"
      aria-label={ariaLabel}
      data-axis={axis}
      data-placement={placement}
      data-tool={dataTool}
      onPointerDown={onPointerDown}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      style={style}
    >
      {children}
    </div>
  );
}
