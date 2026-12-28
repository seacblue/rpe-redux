/**
 * A compact toolbar field trigger used by the left-rail surface.
 *
 * The trigger shows the field's glyph, name, and current value. Activating it by
 * pointer or keyboard mounts the field's existing editor in an anchored dialog,
 * so input parsing, commit rules, and focus behavior stay with that editor.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "../../../../design/components/button/Button.tsx";
import { Icon, iconName } from "../../../../design/components/icon/Icon.tsx";
import { useAnchoredPopover } from "../../../../design/patterns/useAnchoredPopover.ts";
import { values } from "../../../../core/state/values.ts";
import type { ToolbarField } from "../../../../core/shell/registries/toolbar.ts";
import { readFloatingHost } from "../../../overlays/floatingHost.ts";

const POPOVER_GAP = 6;

/** Format the current value the same way the inline editor presents it. */
function fieldValueText(field: ToolbarField, value: string): string {
  return field.field === "select" && field.domId === "rate" ? `${value}x` : value;
}

/** Render one compact rail field trigger around the existing inline editor. */
export function ToolbarRailField({
  entry,
  label,
  tip,
  description,
  value,
  cells,
  children,
}: {
  entry: ToolbarField;
  label: string;
  tip?: string;
  description?: string;
  value: string;
  /** Forced rail width in cells; one renders a single compact glyph trigger. */
  cells?: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const popupId = useId();
  const popover = useAnchoredPopover({
    open,
    anchor: trigger,
    panel,
    onClose: () => setOpen(false),
    align: "start",
    gap: POPOVER_GAP,
    toggle: trigger,
    restoreFocus: true,
  });
  useSyncExternalStore(values.byId.subscribeAll, values.getVersion);
  const liveValue = values.byId.get<string>(entry.value);
  const shown = fieldValueText(entry, liveValue ?? value ?? "");
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => {
      const editor = panel.current;
      const target =
        editor?.querySelector<HTMLElement>(
          "input:not(:disabled):not([type='checkbox']):not([type='radio']), select:not(:disabled), textarea:not(:disabled)",
        ) ?? editor?.querySelector<HTMLElement>("button:not(:disabled)");
      target?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);
  const icon = entry.icon;
  const tipTitle = tip ?? label;
  const compact = cells === 1;
  const triggerStyle =
    cells === undefined ? undefined : ({ "--surface-rail-cells": cells } as CSSProperties);
  return (
    <>
      <Button
        ref={trigger}
        variant="ghost"
        className="surface-rail-field-trigger"
        data-field-id={entry.id}
        data-owns-shortcut-keys="true"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={popupId}
        aria-label={compact ? `${label}: ${shown}` : label}
        data-tip-title={compact ? `${label} · ${shown}` : tipTitle}
        data-tip-desc={description}
        data-rail-field-compact={compact ? "true" : undefined}
        data-rail-cells={cells}
        style={triggerStyle}
        onClick={() => setOpen((current) => !current)}
      >
        {icon || compact ? <Icon name={iconName(icon ?? "sliders")} size={16} /> : null}
        <span className="surface-rail-field-label">{label}</span>
        <span className="surface-rail-field-value">{shown}</span>
        <Icon name="chevronDown" size={14} className="surface-rail-field-chevron" />
      </Button>
      {createPortal(
        <div
          ref={panel}
          id={popupId}
          className={`surface-rail-field-popover${open ? " is-open" : ""}`}
          role="dialog"
          aria-label={label}
          aria-hidden={!open}
          inert={!open}
          data-placement={popover.side}
          data-field-popover={entry.id}
          style={popover.style}
        >
          <div className="surface-rail-field-popover-title">{label}</div>
          <div className="surface-rail-field-popover-body">{children}</div>
        </div>,
        readFloatingHost() ?? document.body,
      )}
    </>
  );
}
