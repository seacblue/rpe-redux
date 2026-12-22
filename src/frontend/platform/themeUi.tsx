/**
 * Renders a theme's declarative UI tree with host design primitives.
 *
 * The tree is validated core data. This file is the only adapter that turns a
 * node into React, and it never creates DOM from a package-supplied tag, class,
 * style, URL, or handler. Values that are not host primitives are ignored.
 */
import {
  createContext,
  useContext,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Button } from "../../design/components/button/Button.tsx";
import { Divider } from "../../design/components/divider/Divider.tsx";
import { Icon, iconName } from "../../design/components/icon/Icon.tsx";
import { packageName } from "../../core/utils/packageName.ts";
import type { ValueCell } from "../../core/state/values.ts";
import type { ThemeUiNode } from "../../core/theme/ui.ts";
import { useTranslation } from "../../i18n/react.ts";

const neverSubscribe = () => () => {};
const visibleByDefault = () => true;
const missingStatus = () => false;

/** Fields a template may read from the host surface it replaces. */
export interface ThemeUiBindings {
  label?: string;
  icon?: string;
  active?: boolean;
  statusDot?: boolean;
  expanded?: boolean;
  onActivate?: () => void;
  items?: readonly ThemeUiItem[];
  statusItems?: readonly ThemeUiItem[];
  /** Host-rendered region parts available to a layout policy. */
  parts?: Readonly<Record<string, ReactNode>>;
}

/** One live item offered to a sidebar repeat. */
export interface ThemeUiItem {
  id: string;
  label: string;
  icon?: string;
  active?: boolean;
  onActivate?: () => void;
  visibility?: Pick<ValueCell<boolean>, "get" | "subscribe">;
  indicator?: Pick<ValueCell<boolean>, "get" | "subscribe">;
}

/** True when a node's optional condition matches the bound surface. */
function conditionMet(node: ThemeUiNode, bindings: ThemeUiBindings): boolean {
  switch (node.when) {
    case undefined:
    case "always":
      return true;
    case "active":
      return bindings.active === true;
    case "inactive":
      return bindings.active !== true;
    case "expanded":
      return bindings.expanded === true;
    case "collapsed":
      return bindings.expanded !== true;
    case "hasStatus":
      return bindings.statusDot === true;
    case "noStatus":
      return bindings.statusDot !== true;
    case "actionable":
      return typeof bindings.onActivate === "function";
    case "inert":
      return typeof bindings.onActivate !== "function";
    default:
      return true;
  }
}

/** Layout data attributes and the optional grid span, clamped to its parent. */
function layoutAttrs(node: ThemeUiNode, parentColumns?: number): Record<string, string> {
  const span = node.span
    ? parentColumns
      ? Math.min(node.span, parentColumns)
      : node.span
    : undefined;
  return {
    ...(node.direction ? { "data-direction": node.direction } : {}),
    ...(node.gap ? { "data-gap": node.gap } : {}),
    ...(node.align ? { "data-align": node.align } : {}),
    ...(node.justify ? { "data-justify": node.justify } : {}),
    ...(node.columns ? { "data-columns": String(node.columns) } : {}),
    ...(span ? { "data-span": String(span) } : {}),
    ...(node.wrap ? { "data-wrap": "true" } : {}),
    ...(node.padding ? { "data-padding": node.padding } : {}),
  };
}

/** CSS placement derived only from validated numeric bounds and closed enums. */
function placementStyle(node: ThemeUiNode): CSSProperties | undefined {
  const style: CSSProperties = {};
  if (node.position === "relative" || node.position === "absolute") {
    style.position = node.position;
  }
  if (node.left !== undefined) {
    style.left = `${node.left}%`;
  }
  if (node.top !== undefined) {
    style.top = `${node.top}%`;
  }
  if (node.right !== undefined) {
    style.right = `${node.right}%`;
  }
  if (node.bottom !== undefined) {
    style.bottom = `${node.bottom}%`;
  }
  if (node.width !== undefined) {
    style.width = `${node.width}%`;
  }
  if (node.height !== undefined) {
    style.height = `${node.height}%`;
  }
  if (node.rotate !== undefined) {
    style.transform = `rotate(${node.rotate}deg)`;
  }
  if (node.opacity !== undefined) {
    style.opacity = node.opacity / 100;
  }
  if (node.layer !== undefined) {
    style.zIndex = { base: 0, raised: 1, top: 2 }[node.layer];
  }
  return Object.keys(style).length ? style : undefined;
}

/** Resolve a node's text from its binding or its literal language map. */
function textOf(node: ThemeUiNode, bindings: ThemeUiBindings, language: string): string {
  if (node.bind === "label") {
    return bindings.label ?? "";
  }
  return node.text ? packageName(node.text, language) : "";
}

/** Resolve a node's icon from its binding or its literal name. */
function iconOf(node: ThemeUiNode, bindings: ThemeUiBindings): string {
  if (node.bind === "icon") {
    return bindings.icon ?? "";
  }
  return node.icon ?? "";
}

/** One repeated item; it owns the live visibility and status subscriptions. */
function RepeatItem({
  template,
  item,
  expanded,
  columns,
}: {
  template: ThemeUiNode;
  item: ThemeUiItem;
  expanded: boolean;
  columns?: number;
}) {
  const visible = useSyncExternalStore(
    item.visibility?.subscribe ?? neverSubscribe,
    item.visibility?.get ?? visibleByDefault,
    item.visibility?.get ?? visibleByDefault,
  );
  const indicator = useSyncExternalStore(
    item.indicator?.subscribe ?? neverSubscribe,
    item.indicator?.get ?? missingStatus,
    item.indicator?.get ?? missingStatus,
  );
  if (!visible) {
    return null;
  }
  return (
    <ThemeUiNodeView
      tree={template}
      columns={columns}
      bindings={{
        label: item.label,
        icon: item.icon,
        active: item.active,
        statusDot: indicator,
        expanded,
        onActivate: item.onActivate,
      }}
    />
  );
}

type ThemeDragHandler = (event: ReactPointerEvent<HTMLElement>) => void;
const ThemeDragContext = createContext<ThemeDragHandler | null>(null);

/**
 * A theme-authored floating surface whose handle drags it inside the host
 * region. The offset is visual only and clamped to the region box, so host
 * layout, hit areas, and fallback controls never move or resize.
 */
function ThemeFloating({
  tree,
  bindings,
  columns,
}: {
  tree: ThemeUiNode;
  bindings: ThemeUiBindings;
  columns?: number;
}) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const elementRef = useRef<HTMLDivElement>(null);
  const onHandlePointerDown: ThemeDragHandler = (event) => {
    if (event.button !== 0) {
      return;
    }
    const element = elementRef.current;
    const parent = element?.parentElement;
    if (!element || !parent) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startOffset = offset;
    const parentBox = parent.getBoundingClientRect();
    const startBox = element.getBoundingClientRect();
    const baseLeft = startBox.left - startOffset.x;
    const baseTop = startBox.top - startOffset.y;
    const minX = parentBox.left - baseLeft;
    const maxX = parentBox.right - startBox.width - baseLeft;
    const minY = parentBox.top - baseTop;
    const maxY = parentBox.bottom - startBox.height - baseTop;
    const clamp = (value: number, min: number, max: number) =>
      max < min ? min : Math.min(Math.max(value, min), max);
    const move = (moveEvent: PointerEvent) => {
      setOffset({
        x: clamp(startOffset.x + moveEvent.clientX - startX, minX, maxX),
        y: clamp(startOffset.y + moveEvent.clientY - startY, minY, maxY),
      });
    };
    const release = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
  };
  const base = placementStyle(tree) ?? {};
  const transform = `translate(${offset.x}px, ${offset.y}px)${
    tree.rotate !== undefined ? ` rotate(${tree.rotate}deg)` : ""
  }`;
  const attrs = layoutAttrs(tree, columns);
  return (
    <ThemeDragContext.Provider value={onHandlePointerDown}>
      <div
        ref={elementRef}
        className="theme-ui-node theme-ui-stack theme-ui-floating"
        style={{
          ...base,
          position: base.position ?? "absolute",
          transform,
        }}
        {...attrs}
      >
        {tree.children?.map((child, index) => (
          <ThemeUiNodeView key={index} tree={child} bindings={bindings} columns={columns} />
        ))}
      </div>
    </ThemeDragContext.Provider>
  );
}

/** Render one validated theme UI node. */
export function ThemeUiNodeView({
  tree,
  bindings,
  columns,
}: {
  tree: ThemeUiNode;
  bindings: ThemeUiBindings;
  columns?: number;
}) {
  const { language } = useTranslation();
  const dragHandle = useContext(ThemeDragContext);
  if (!conditionMet(tree, bindings)) {
    return null;
  }
  const attrs = layoutAttrs(tree, columns);
  const placement = placementStyle(tree);
  switch (tree.kind) {
    case "stack":
    case "surface": {
      const childColumns = tree.columns ?? columns;
      const children = tree.children?.map((child, index) => (
        <ThemeUiNodeView key={index} tree={child} bindings={bindings} columns={childColumns} />
      ));
      if (tree.kind === "surface") {
        return (
          <div
            className="theme-ui-node theme-ui-surface"
            data-variant={tree.variant ?? "plain"}
            data-shape={tree.shape}
            style={placement}
            {...attrs}
          >
            {children}
          </div>
        );
      }
      return (
        <div className="theme-ui-node theme-ui-stack" style={placement} {...attrs}>
          {children}
        </div>
      );
    }
    case "floating":
      return <ThemeFloating tree={tree} bindings={bindings} columns={columns} />;
    case "handle":
      return (
        <span
          className="theme-ui-handle"
          aria-hidden="true"
          onPointerDown={dragHandle ?? undefined}
          style={placement}
        />
      );
    case "part": {
      const content = tree.part ? bindings.parts?.[tree.part] : undefined;
      if (content === undefined) {
        return null;
      }
      return (
        <div
          className="theme-ui-node theme-ui-part"
          data-part={tree.part}
          style={placement}
          {...attrs}
        >
          {content}
        </div>
      );
    }
    case "text": {
      const content = textOf(tree, bindings, language);
      if (!content) {
        return null;
      }
      return (
        <span
          className="theme-ui-text"
          data-size={tree.size ?? "label"}
          data-tone={tree.tone ?? "default"}
          data-weight={tree.weight ?? "normal"}
          style={placement}
          {...attrs}
        >
          {content}
        </span>
      );
    }
    case "badge": {
      const content = textOf(tree, bindings, language);
      if (!content) {
        return null;
      }
      return (
        <span
          className="theme-ui-badge"
          data-size={tree.size ?? "caption"}
          data-tone={tree.tone ?? "default"}
          data-variant={tree.variant ?? "plain"}
          data-shape={tree.shape ?? "pill"}
          style={placement}
          {...attrs}
        >
          {content}
        </span>
      );
    }
    case "icon": {
      const name = iconOf(tree, bindings);
      if (!name) {
        return null;
      }
      const size = tree.iconSize === "sm" ? 14 : tree.iconSize === "lg" ? 20 : 18;
      const iconStyle: CSSProperties | undefined =
        placement || tree.tone
          ? {
              ...placement,
              ...(tree.tone
                ? {
                    "--icon-color": `var(--${tree.tone === "muted" ? "foreground-muted" : tree.tone === "accent" ? "accent" : tree.tone === "danger" ? "danger" : "foreground"})`,
                  }
                : {}),
            }
          : undefined;
      return <Icon className="theme-ui-icon" name={iconName(name)} size={size} style={iconStyle} />;
    }
    case "dot":
      return (
        <span
          className="theme-ui-dot"
          data-tone={tree.tone ?? "accent"}
          aria-hidden="true"
          style={placement}
        />
      );
    case "divider":
      return <Divider axis={tree.direction === "column" ? "x" : "y"} style={placement} />;
    case "spacer":
      return <span className="theme-ui-spacer" aria-hidden="true" style={placement} />;
    case "action": {
      // An action with no explicit text/icon reads the item it repeats over.
      const label =
        !tree.bind && !tree.text ? (bindings.label ?? "") : textOf(tree, bindings, language);
      const name = !tree.bind && !tree.icon ? (bindings.icon ?? "") : iconOf(tree, bindings);
      if (!label && !name) {
        return null;
      }
      const variant =
        tree.variant === "solid"
          ? "solid"
          : tree.variant === "outlined" || tree.variant === "raised" || tree.variant === "glass"
            ? "outlined"
            : "plain";
      return (
        <Button
          variant={variant}
          className="theme-ui-action"
          data-shape={tree.shape ?? "soft"}
          style={placement}
          disabled={!bindings.onActivate}
          onClick={bindings.onActivate}
        >
          {name ? <Icon name={iconName(name)} size={16} /> : null}
          {label ? <span className="theme-ui-action-label">{label}</span> : null}
        </Button>
      );
    }
    case "repeat": {
      const items =
        tree.items === "statusItems" ? (bindings.statusItems ?? []) : (bindings.items ?? []);
      if (!tree.template || !items.length) {
        return null;
      }
      return (
        <div className="theme-ui-node theme-ui-repeat" style={placement} {...attrs}>
          {items.map((item) => (
            <RepeatItem
              key={item.id}
              template={tree.template as ThemeUiNode}
              item={item}
              expanded={bindings.expanded === true}
              columns={tree.columns}
            />
          ))}
        </div>
      );
    }
    default:
      return null;
  }
}
