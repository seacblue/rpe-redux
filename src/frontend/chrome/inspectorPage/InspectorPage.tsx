/**
 * One inspector page: a full-bleed scroll region and the content layer that
 * owns the page inset.
 *
 * The inspector frame never pads a pane. A single-face page wraps its body here
 * so the scrollbar stays on the pane's outer edge while the content keeps its
 * gutter; a split page uses `InspectorPageSplit` with the same content layer on
 * each face.
 */
import type { ReactNode } from "react";
import { useRetainedInspectorScroll } from "./useRetainedInspectorScroll.ts";

export interface InspectorPageProps {
  children: ReactNode;
  /** Pinned actions below the scroll region; use `FooterBar` for its content. */
  footer?: ReactNode;
  className?: string;
  contentClassName?: string;
}

/** Wraps one inspector page body in its scroll region, content inset, and optional pinned footer. */
export function InspectorPage({
  children,
  footer,
  className,
  contentClassName,
}: InspectorPageProps) {
  const scrollRef = useRetainedInspectorScroll<HTMLDivElement>();
  return (
    <div className={`inspector-page${className ? ` ${className}` : ""}`}>
      <div ref={scrollRef} className="inspector-page-scroll">
        <div className={`inspector-page-content${contentClassName ? ` ${contentClassName}` : ""}`}>
          {children}
        </div>
      </div>
      {footer && <div className="inspector-page-footer">{footer}</div>}
    </div>
  );
}
