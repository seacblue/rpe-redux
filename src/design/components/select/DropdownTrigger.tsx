/**
 * Shared arrow trigger for custom dropdowns that cannot use the native Select
 * value element. The trigger owns its compact hit box and the chevron state;
 * callers provide only the action, accessible name, and placement class.
 */
import { forwardRef } from "react";
import { Button, type ButtonProps } from "../button/Button.tsx";
import { Icon } from "../icon/Icon.tsx";

/** The design-owned chevron used by Select, split actions, and custom dropdown triggers. */
export function DropdownChevron({
  expanded = false,
  className = "",
}: {
  expanded?: boolean;
  className?: string;
}): React.JSX.Element {
  return (
    <Icon
      name="chevronDown"
      size={14}
      className={`redux-dropdown-chevron${expanded ? " is-expanded" : ""}${className ? ` ${className}` : ""}`}
    />
  );
}

/** Props for a compact arrow-only trigger used by a custom dropdown surface. */
export interface DropdownTriggerProps extends Omit<
  ButtonProps,
  "aria-label" | "children" | "variant" | "size" | "density"
> {
  /** Accessible name and default tooltip for the arrow-only control. */
  label: string;
  /** Reflects whether the anchored dropdown is currently open. */
  expanded?: boolean;
  /** Whether the accessible label also appears as the default tooltip. */
  tooltip?: boolean;
}

/** A design-owned compact dropdown trigger with a shared 14px chevron. */
export const DropdownTrigger = forwardRef<HTMLButtonElement, DropdownTriggerProps>(
  function DropdownTrigger(
    { label, expanded = false, tooltip = true, className = "", ...props },
    ref,
  ) {
    return (
      <Button
        ref={ref}
        {...props}
        variant="plain"
        size="sm"
        className={`redux-dropdown-trigger${className ? ` ${className}` : ""}`}
        aria-label={label}
        aria-expanded={expanded}
        data-tip-title={tooltip ? (props["data-tip-title"] ?? label) : undefined}
      >
        <DropdownChevron expanded={expanded} />
      </Button>
    );
  },
);
