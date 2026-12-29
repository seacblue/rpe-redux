/**
 * Design-system dropdown rendered for a native `<select>`: reads options at open
 * time, mirrors disabled and selected rows, and writes the choice back to the
 * element, which remains the value holder.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useTranslation } from "../../i18n/react.ts";
import { closeControlPopup, handleControlPopupEscape } from "./controlActions.ts";
import type { SelectPopupState } from "./controlActions.ts";
import { CONTROL_POPUP_EDGE, placeControlPopup } from "./controlPopupPlacement.ts";
import { Icon, iconName } from "../components/icon/Icon.tsx";

/** Keep the portaled list's typography and rows in step with a transformed control. */
function popupScaleOf(element: HTMLSelectElement, anchorWidth: number): number {
  if (element.offsetWidth <= 0) {
    return 1;
  }
  const scale = anchorWidth / element.offsetWidth;
  return Number.isFinite(scale) && scale > 0 ? Math.min(3, Math.max(0.2, scale)) : 1;
}

/** One option as the popup renders it. */
interface OptionEntry {
  index: number;
  value: string;
  label: string;
  group: string;
  disabled: boolean;
  tone?: string;
  preview: string;
  icon: string;
}

/** Read the current options of a native select at open time. */
function optionsOf(select: HTMLSelectElement): OptionEntry[] {
  return [...select.options].map((option, index) => {
    const parent = option.parentElement;
    return {
      index,
      value: option.value,
      label: option.textContent ?? option.value,
      group: parent?.tagName === "OPTGROUP" ? (parent as HTMLOptGroupElement).label : "",
      disabled: option.disabled,
      tone: option.dataset.selectTone,
      preview: option.dataset.preview ?? "",
      icon: option.dataset.selectIcon ?? "",
    };
  });
}

/**
 * Write a native select's choice and announce it in the order a real pick
 * produces: `input` for bound React controls, then `change` for panel listeners.
 */
function commitSelection(element: HTMLSelectElement, index: number) {
  element.selectedIndex = index;
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * The dropdown panel a native `select` opens in place of the OS list.
 *
 * The element stays in the document and keeps its value; this panel reads its
 * `<option>` children at open time, so options added after mount are visible.
 * Choosing writes the element's selection and closes the popup.
 */
export function SelectPopup({
  state,
  motionState = "open",
}: {
  state: SelectPopupState;
  motionState?: "open" | "closing";
}) {
  const { t } = useTranslation();
  const { element, anchor } = state;
  const options = optionsOf(element);
  const hasPreview = options.some((option) => option.preview.length > 0);
  const measureKey = options
    .map((option) =>
      [
        option.index,
        option.value,
        option.label,
        option.group,
        option.preview ? "preview" : "plain",
        option.icon,
      ].join("\u0000"),
    )
    .join("\u0001");
  const [active, setActive] = useState(() => Math.max(0, element.selectedIndex));
  const measureRef = useRef<HTMLDivElement>(null);
  const [naturalWidth, setNaturalWidth] = useState<number | null>(null);
  const scale = popupScaleOf(element, anchor.width);
  const uiScale = window.getComputedStyle(element).getPropertyValue("--ui-scale").trim() || "1";
  const uiFactor = Number.parseFloat(uiScale) || 1;
  const [, refreshOptions] = useState(0);
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const boundary = anchor.boundary;
  const modal = anchor.modal;
  const container = modal ?? boundary;
  const popupScale = container ? 1 : scale;

  // The native options remain the source of truth. Observe live option edits
  // (for example adding a texture from a footer action) while the list is open.
  useEffect(() => {
    const observer = new MutationObserver(() => {
      refreshOptions((value) => value + 1);
      setActive(Math.max(0, element.selectedIndex));
    });
    observer.observe(element, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "data-preview", "data-select-icon", "data-select-tone"],
    });
    return () => observer.disconnect();
  }, [element]);

  useLayoutEffect(() => {
    const measure = measureRef.current;
    if (!measure) {
      return;
    }
    // Two horizontal border pixels are included in the popup's border-box width.
    const next = Math.ceil(measure.offsetWidth) + 2;
    setNaturalWidth((current) => (current === next ? current : next));
  }, [measureKey]);

  /** Commit one option index and close the popup with focus restored. */
  const choose = useCallback(
    (index: number) => {
      const option = element.options[index];
      if (!option || option.disabled) {
        return;
      }
      commitSelection(element, index);
      closeControlPopup(true);
    },
    [element],
  );

  useEffect(() => {
    /** Move the highlighted row by `step`, skipping disabled options. */
    const move = (step: number) => {
      setActive((current) => {
        let next = current;
        for (let guard = 0; guard < options.length; guard += 1) {
          next = (next + step + options.length) % options.length;
          if (!options[next]?.disabled) {
            break;
          }
        }
        return next;
      });
    };
    const keys = (event: KeyboardEvent) => {
      if (handleControlPopupEscape(event)) {
        return;
      }
      switch (event.key) {
        case "Enter":
        case " ":
          event.preventDefault();
          setActive((current) => {
            choose(current);
            return current;
          });
          return;
        case "ArrowDown":
          event.preventDefault();
          move(1);
          return;
        case "ArrowUp":
          event.preventDefault();
          move(-1);
          return;
        case "Home":
          event.preventDefault();
          setActive(0);
          return;
        case "End":
          event.preventDefault();
          setActive(Math.max(0, options.length - 1));
          return;
        default:
          break;
      }
      // Type-ahead, like the native list: a printable key jumps to the next
      // option starting with it.
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const needle = event.key.toLocaleLowerCase();
        const start = options.findIndex(
          (option, index) => index > active && option.label.toLocaleLowerCase().startsWith(needle),
        );
        const fallback = options.findIndex((option) =>
          option.label.toLocaleLowerCase().startsWith(needle),
        );
        const found = start >= 0 ? start : fallback;
        if (found >= 0) {
          event.preventDefault();
          setActive(found);
        }
      }
    };
    document.addEventListener("keydown", keys, true);
    return () => document.removeEventListener("keydown", keys, true);
  }, [active, choose, options]);

  const minimumLogicalWidth = Math.max(
    1,
    anchor.width / popupScale,
    hasPreview ? 280 / popupScale : 0,
  );
  const availableWidth = Math.max(1, (container?.width ?? viewport.width) - CONTROL_POPUP_EDGE * 2);
  const measuredLogicalWidth = naturalWidth ?? 0;
  const logicalWidth =
    naturalWidth === null
      ? minimumLogicalWidth
      : Math.min(
          Math.max(minimumLogicalWidth, measuredLogicalWidth),
          Math.max(1, availableWidth / popupScale),
        );
  const visualWidth = logicalWidth * popupScale;
  const groupCount = options.filter(
    (option, index) => option.group && option.group !== options[index - 1]?.group,
  ).length;
  const naturalHeight =
    Math.min(
      options.reduce((sum, option) => sum + (option.preview ? 76 : 36), 0) + groupCount * 28 + 6,
      320,
    ) * uiFactor;
  const { style: placementStyle } = placeControlPopup({
    anchor,
    panelWidth: visualWidth,
    panelHeight: naturalHeight * popupScale,
    viewport,
    dialog: modal,
    boundary: modal ? null : boundary,
    clampHeight: true,
    flipThreshold: Math.min(naturalHeight * popupScale, 120),
    preferLargerSide: true,
    placement: "auto",
    clampHorizontal: true,
    align: "end",
  });
  const localLeft = typeof placementStyle.left === "number" ? placementStyle.left : 0;
  const localTop = typeof placementStyle.top === "number" ? placementStyle.top : 0;
  const style = {
    ...placementStyle,
    ...(container
      ? {
          left: localLeft / scale,
          top: localTop / scale,
        }
      : {}),
    width: logicalWidth,
    maxHeight:
      typeof placementStyle.maxHeight === "number"
        ? placementStyle.maxHeight / popupScale
        : placementStyle.maxHeight,
    "--redux-control-scale": popupScale,
    "--ui-scale": uiScale,
    transformOrigin: "top right",
    ...(naturalWidth === null ? { visibility: "hidden" as const } : {}),
  } as CSSProperties;

  return (
    <div
      className={`redux-control-popup redux-select-popup${anchor.stack === "below-sidebar" ? " is-below-sidebar" : ""}${modal ? " is-modal" : ""}`}
      data-state={motionState}
      style={style}
    >
      <div ref={measureRef} className="redux-select-measure" aria-hidden="true">
        {options.length === 0
          ? t("design.select.empty")
          : options.map((option, index) => (
              <span
                key={`measure:${option.index}:${option.value}`}
                className="redux-select-measure-item"
                data-has-preview={option.preview ? "true" : undefined}
                data-has-icon={option.icon ? "true" : undefined}
              >
                {option.preview && <span className="redux-select-measure-preview" />}
                {option.icon && <span className="redux-select-measure-icon" />}
                {option.label}
              </span>
            ))}
        {options.map((option, index) =>
          option.group && option.group !== options[index - 1]?.group ? (
            <span
              key={`measure-group:${index}:${option.group}`}
              className="redux-select-measure-item is-group"
            >
              {option.group}
            </span>
          ) : null,
        )}
      </div>
      <div
        className="redux-select-popup-list"
        role="listbox"
        aria-label={element.getAttribute("aria-label") ?? undefined}
      >
        {options.length === 0 && (
          <div className="redux-select-empty">{t("design.select.empty")}</div>
        )}
        {options.map((option, index) => (
          <div key={`${option.index}:${option.value}`}>
            {option.group && option.group !== options[index - 1]?.group && (
              <div className="redux-select-group" role="presentation">
                {option.group}
              </div>
            )}
            <div
              className="redux-select-option"
              role="option"
              aria-selected={option.index === element.selectedIndex}
              aria-disabled={option.disabled || undefined}
              data-active={option.index === active}
              data-has-icon={option.icon ? "true" : undefined}
              data-tone={option.tone}
              data-has-preview={option.preview ? "true" : undefined}
              onPointerEnter={() => setActive(option.index)}
              onClick={() => choose(option.index)}
            >
              {option.preview && (
                <img
                  className="redux-select-option-preview"
                  src={option.preview}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                />
              )}
              {option.icon && (
                <Icon name={iconName(option.icon)} size={16} className="redux-select-option-icon" />
              )}
              <span className="redux-select-option-label">{option.label}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
