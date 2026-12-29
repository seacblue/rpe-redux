/**
 * The one footer row for modal dialogs.
 *
 * `Modal.actions` renders this component for every dialog. The wrap layout is
 * the default decision row: answers stay end-aligned and may wrap to a second
 * line. The inline layout shares the width between a short fixed set of answers
 * that must stay on one row. Callers supply `Button`s in cancel/destructive/
 * primary order and never recreate the footer class or its spacing.
 */
import type { HTMLAttributes, ReactNode } from "react";

/** Footer arrangements shared by all modal dialogs. */
export type ModalFooterLayout = "wrap" | "inline";

export interface ModalFooterProps extends HTMLAttributes<HTMLDivElement> {
  layout?: ModalFooterLayout;
  children?: ReactNode;
}

/** The shared modal action row. */
export function ModalFooter({
  layout = "wrap",
  className = "",
  children,
  ...props
}: ModalFooterProps): React.JSX.Element {
  return (
    <div
      className={`modal-actions${className ? ` ${className}` : ""}`}
      data-layout={layout}
      {...props}
    >
      {children}
    </div>
  );
}
