/**
 * Turns a registered command into the button the toolbar draws.
 *
 * The rows and the hidden bindings block share it, so a command looks and behaves
 * the same wherever it is placed. The active toolbar surface decides whether a
 * command shows its glyph, its label, both, and whether the label is a tooltip;
 * the authored top-toolbar path stays untouched when no surface display applies.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "../../../design/components/button/Button.tsx";
import { IconButton } from "../../../design/components/button/IconButton.tsx";
import { Icon, iconName } from "../../../design/components/icon/Icon.tsx";
import {
  actionShortcut,
  actionShortcuts,
  runAction,
  type ToolbarAction,
} from "../../../core/shell/registries/toolbar.ts";
import { ariaShortcutText } from "../../../core/shortcuts/keys.ts";
import { onboardingAnchorRef } from "../../onboarding/anchors.ts";
import { useThemeUi } from "../../app/useThemeUi.ts";
import { ThemeUiNodeView } from "../../platform/themeUi.tsx";
import { toolbarItemCells, type ResolvedToolbarSurface } from "../../platform/themeSurfaces.ts";
import { useToolbarSurfaceContext } from "./ToolbarSurfaceContext.ts";

interface ActionDisplay {
  readonly icon: boolean;
  readonly label: boolean;
  readonly tooltip: boolean;
  readonly explicit: boolean;
}

/** Resolve one action's icon/label/tooltip presentation for the active surface. */
function actionDisplay(entry: ToolbarAction, surface: ResolvedToolbarSurface): ActionDisplay {
  const hasIcon = entry.icon !== "";
  const override = surface.items[entry.id]?.display;
  if (override && override !== "auto") {
    if (override === "icon") {
      return hasIcon
        ? { icon: true, label: false, tooltip: true, explicit: true }
        : { icon: false, label: true, tooltip: false, explicit: true };
    }
    if (override === "label") {
      return { icon: false, label: true, tooltip: false, explicit: true };
    }
    return { icon: hasIcon, label: true, tooltip: false, explicit: true };
  }
  if (surface.labels === "show") {
    return { icon: hasIcon, label: true, tooltip: false, explicit: true };
  }
  if (surface.labels === "hidden") {
    return hasIcon
      ? { icon: true, label: false, tooltip: false, explicit: true }
      : { icon: false, label: true, tooltip: false, explicit: true };
  }
  if (surface.labels === "tooltip") {
    return hasIcon
      ? { icon: true, label: false, tooltip: true, explicit: true }
      : { icon: false, label: true, tooltip: false, explicit: true };
  }
  const presentation = entry.presentation ?? "icon";
  return {
    icon: presentation === "iconText" && hasIcon,
    label: presentation !== "icon",
    tooltip: presentation === "icon",
    explicit: false,
  };
}

/** Render one display mode in the compact `data-surface-action-display` token. */
function displayToken(display: ActionDisplay): "icon" | "label" | "icon-label" {
  if (display.label && display.icon) {
    return "icon-label";
  }
  return display.label ? "label" : "icon";
}

/**
 * One command as the button that runs it.
 *
 * Shared by the rows and by the hidden bindings block, so a command looks and
 * behaves the same wherever the toolbar puts it. Returns `null` for a command
 * that belongs somewhere else: a menu-only action draws no button at all.
 */
export function toolbarActionNode(entry: ToolbarAction, tRaw: (key: string) => string): ReactNode {
  if (entry.visible?.() === false || entry.toolbar === false) {
    return null;
  }
  return (
    <MeasuredToolbarAction
      key={`${entry.id}:${entry.presentation ?? "icon"}:${tRaw(entry.label)}`}
      entry={entry}
      tRaw={tRaw}
    />
  );
}

interface MeasuredToolbarActionProps {
  entry: ToolbarAction;
  tRaw: (key: string) => string;
}

/** Read one toolbar cell's painted width, falling back to the action's own height. */
function readToolCell(button: HTMLElement): number {
  const declared = Number.parseFloat(getComputedStyle(button).getPropertyValue("--tool-cell"));
  if (Number.isFinite(declared) && declared > 0) {
    return declared;
  }
  const height = Number.parseFloat(getComputedStyle(button).height);
  return Number.isFinite(height) && height > 0 ? height : 0;
}

/** Render one action and resolve its automatic cell span after first layout. */
function MeasuredToolbarAction({ entry, tRaw }: MeasuredToolbarActionProps) {
  const template = useThemeUi().components.toolbarAction;
  const surface = useToolbarSurfaceContext();
  const rail = surface.variant === "left-rail";
  const forcedCells = toolbarItemCells(surface, entry.id);
  const resolvedDisplay = actionDisplay(entry, surface);
  const display =
    rail && forcedCells === 1 && entry.icon !== ""
      ? { icon: true, label: false, tooltip: true, explicit: true }
      : resolvedDisplay;
  const isTextAction = entry.presentation === "text" || entry.presentation === "iconText";
  const automatic = entry.cells === undefined || entry.cells === "auto";
  const [measuredCells, setMeasuredCells] = useState<number | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const measureLabel = display.label && (isTextAction || display.explicit);

  useLayoutEffect(() => {
    if (!automatic) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      const button = buttonRef.current;
      if (!button) {
        return;
      }
      if (template) {
        const cellSize = readToolCell(button);
        setMeasuredCells(
          Number.isFinite(cellSize) && cellSize > 0
            ? Math.max(1, Math.ceil(button.scrollWidth / cellSize))
            : 1,
        );
        return;
      }
      if (!measureLabel) {
        setMeasuredCells(1);
        return;
      }
      const cellSize = readToolCell(button);
      const text = button.querySelector<HTMLElement>(".redux-button-text");
      const labelNode = button.querySelector<HTMLElement>(".redux-button-label");
      const iconNode = text?.querySelector<HTMLElement>(".redux-icon");
      const textStyle = text ? getComputedStyle(text) : null;
      const buttonStyle = getComputedStyle(button);
      const gap = textStyle ? Number.parseFloat(textStyle.columnGap) || 0 : 0;
      const padding =
        (Number.parseFloat(textStyle?.paddingLeft ?? buttonStyle.paddingLeft) || 0) +
        (Number.parseFloat(textStyle?.paddingRight ?? buttonStyle.paddingRight) || 0);
      const labelWidth = labelNode ? measureToolbarLabel(labelNode) : 0;
      const width = labelNode
        ? labelWidth + (iconNode?.getBoundingClientRect().width ?? 0) + gap + padding
        : button.scrollWidth;
      const next =
        Number.isFinite(cellSize) && cellSize > 0 ? Math.max(1, Math.ceil(width / cellSize)) : 1;
      setMeasuredCells(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [automatic, measureLabel, template]);

  const cells = automatic ? measuredCells : entry.cells;
  const style: CSSProperties & { "--toolbar-action-cells"?: number } =
    cells === null || cells === "auto" ? {} : { "--toolbar-action-cells": cells };
  const railStyle: CSSProperties & { "--surface-rail-cells"?: number } =
    forcedCells === undefined ? {} : { "--surface-rail-cells": forcedCells };
  const railCellAttribute = forcedCells === undefined ? undefined : forcedCells;
  const shortcuts = actionShortcuts(entry);
  const ariaShortcut = shortcuts[0] ? ariaShortcutText(shortcuts[0]) : "";
  const label = tRaw(entry.label);
  const tips = {
    "data-tip-title": tRaw(entry.label),
    "data-tip-key": actionShortcut(entry),
    "data-tip-action": entry.id,
    "aria-keyshortcuts": ariaShortcut || undefined,
  };
  const displayTips = {
    "data-tip-action": entry.id,
    ...(display.tooltip
      ? {
          "data-tip-title": label,
          "data-tip-key": actionShortcut(entry),
        }
      : {}),
    "aria-keyshortcuts": ariaShortcut || undefined,
  };
  // The button runs the action it was registered with; there is no id lookup in
  // between, so a toolbar click is the same call as the feature's own API.
  const onClick = () => runAction(entry, "toolbar");
  const anchorRef = entry.domId ? onboardingAnchorRef(entry.domId) : undefined;
  const attachRef = (node: HTMLButtonElement | null) => {
    buttonRef.current = node;
    if (typeof anchorRef === "function") {
      anchorRef(node);
    }
  };
  if (template) {
    return (
      <Button
        ref={attachRef}
        id={entry.domId}
        className={`theme-toolbar-action${rail ? " surface-rail-action" : ""}${entry.domId ? ` toolbar-action-${entry.domId}` : ""}`}
        style={rail ? railStyle : style}
        data-rail-cells={railCellAttribute}
        data-toolbar-cells={rail ? (railCellAttribute ?? "1") : (cells ?? "auto")}
        data-surface-action-display={displayToken(display)}
        {...(display.explicit && !display.tooltip ? displayTips : tips)}
        aria-label={label}
        aria-pressed={entry.checked?.()}
        disabled={entry.enabled?.() === false || entry.run === undefined}
        onClick={onClick}
      >
        <ThemeUiNodeView
          tree={template}
          bindings={{ label, icon: entry.icon, active: entry.checked?.() === true }}
        />
      </Button>
    );
  }
  if (rail) {
    return (
      <Button
        ref={attachRef}
        id={entry.domId}
        className={`surface-rail-action${entry.domId ? ` toolbar-action-${entry.domId}` : ""}`}
        style={railStyle}
        data-rail-cells={railCellAttribute}
        data-toolbar-cells={railCellAttribute ?? "1"}
        data-surface-action-display={displayToken(display)}
        {...displayTips}
        aria-label={label}
        aria-pressed={entry.checked?.()}
        disabled={entry.enabled?.() === false || entry.run === undefined}
        onClick={onClick}
      >
        {display.icon && <Icon name={iconName(entry.icon)} size={18} />}
        {display.label && <span className="surface-rail-action-label">{label}</span>}
      </Button>
    );
  }
  if (display.explicit) {
    if (display.label) {
      return (
        <Button
          ref={attachRef}
          id={entry.domId}
          className={`surface-top-action${entry.domId ? ` toolbar-action-${entry.domId}` : ""}`}
          style={style}
          data-toolbar-cells={cells ?? "auto"}
          data-surface-action-display={displayToken(display)}
          {...displayTips}
          aria-label={label}
          aria-pressed={entry.checked?.()}
          disabled={entry.enabled?.() === false || entry.run === undefined}
          onClick={onClick}
        >
          <span className="redux-button-text">
            {display.icon && <Icon name={iconName(entry.icon)} size={18} />}
            <span className="redux-button-label">{label}</span>
          </span>
        </Button>
      );
    }
    return (
      <IconButton
        ref={attachRef}
        id={entry.domId}
        className={`surface-top-action${entry.domId ? ` toolbar-action-${entry.domId}` : ""}`}
        style={style}
        data-toolbar-cells={cells ?? "auto"}
        data-surface-action-display={displayToken(display)}
        icon={iconName(entry.icon)}
        label={label}
        tooltip={display.tooltip}
        active={entry.checked?.()}
        data-tip-action={entry.id}
        data-tip-key={display.tooltip ? actionShortcut(entry) : undefined}
        aria-keyshortcuts={ariaShortcut || undefined}
        disabled={entry.enabled?.() === false || entry.run === undefined}
        onClick={onClick}
      />
    );
  }
  if (entry.presentation && entry.presentation !== "icon") {
    return (
      <Button
        ref={attachRef}
        id={entry.domId}
        className={entry.domId ? `toolbar-action-${entry.domId}` : undefined}
        style={style}
        data-toolbar-cells={cells ?? "auto"}
        {...tips}
        disabled={entry.enabled?.() === false || entry.run === undefined}
        aria-pressed={entry.checked?.()}
        onClick={onClick}
      >
        <span className="redux-button-text">
          {entry.presentation === "iconText" && <Icon name={iconName(entry.icon)} size={18} />}
          <span className="redux-button-label">{tRaw(entry.label)}</span>
        </span>
      </Button>
    );
  }
  return (
    <IconButton
      ref={attachRef}
      id={entry.domId}
      className={entry.domId ? `toolbar-action-${entry.domId}` : undefined}
      style={style}
      data-toolbar-cells={cells ?? "auto"}
      icon={iconName(entry.icon)}
      label={tRaw(entry.label)}
      active={entry.checked?.()}
      {...tips}
      disabled={entry.enabled?.() === false || entry.run === undefined}
      onClick={onClick}
    />
  );
}

/** Measure a label without inheriting the toolbar button's current cell clamp. */
function measureToolbarLabel(labelNode: HTMLElement): number {
  const probe = labelNode.cloneNode(true) as HTMLElement;
  probe.style.position = "fixed";
  probe.style.visibility = "hidden";
  probe.style.width = "max-content";
  probe.style.minWidth = "max-content";
  probe.style.maxWidth = "none";
  probe.style.overflow = "visible";
  probe.style.flex = "none";
  document.body.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width;
}
