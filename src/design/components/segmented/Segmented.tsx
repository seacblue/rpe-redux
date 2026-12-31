/**
 * Two-or-more mutually exclusive choices, laid out as a labelled row.
 *
 * The inspector uses it where a radio group would be correct but a stack of
 * radios costs a row per option: the label sits on the left like every other
 * field, and the choices sit on the right as one connected control. It owns no
 * product state; callers pass the current value and receive the next one.
 *
 * The selected fill is one absolutely positioned thumb, measured from the
 * selected option and moved with a spring. The option itself stays transparent,
 * so switching slides the fill instead of fading two separate backgrounds.
 */
import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";

import { cancelMeasure, scheduleMeasure } from "../../patterns/measureBatch.ts";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Tooltip and accessible name for icon-only choices. */
  title?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string> {
  /** Visible row label. Omitted when the choices name what they switch. */
  label?: ReactNode;
  /** Names the group for assistive technology when there is no visible label. */
  ariaLabel?: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange(value: T): void;
  disabled?: boolean;
  className?: string;
  /** Selected-state treatment; underline adds the shared short accent marker (the default). */
  selectionIndicator?: "thumb" | "underline";
  /** Handle to the control root, for callers that measure or mark the whole row. */
  containerRef?: Ref<HTMLDivElement>;
}

/** A labelled radio group laid out as one connected control. */
export function Segmented<T extends string>({
  label,
  ariaLabel,
  value,
  options,
  onChange,
  disabled = false,
  className = "",
  selectionIndicator = "underline",
  containerRef,
}: SegmentedProps<T>) {
  const optionsRef = useRef<HTMLDivElement>(null);
  // The first fill is measured before paint so remounting a pane never shows a
  // frame where the selected option has no thumb.
  const firstMeasure = useRef(true);
  // A stable identity for this control in the shared measurement queue; the
  // value itself is never read.
  const [measureOwner] = useState(() => ({}));
  const [thumb, setThumb] = useState<{ x: number; width: number } | null>(null);
  // The first placement is where the fill lands, not a move across the control:
  // it must paint at full size instead of sliding in from a hidden measurement.
  const [instant, setInstant] = useState(true);
  // Callers commonly create this small options array inline. Depend on the
  // layout-relevant shape instead of that array identity, otherwise every
  // unrelated inspector render forces synchronous offset measurements.
  const optionLayoutKey = options
    .map((option) =>
      [
        option.value,
        option.disabled ? "disabled" : "enabled",
        typeof option.label === "string" ? option.label : "node",
      ].join("\u0000"),
    )
    .join("\u0001");

  useLayoutEffect(() => {
    const container = optionsRef.current;
    if (!container) {
      return undefined;
    }
    /**
     * Queue the selected option's box for the shared read phase.
     *
     * Layout metrics, not client rects: a dialog that is still scaling in
     * reports transformed rectangles, and a width taken from one would be
     * permanently too small. The option's offset parent is the positioned
     * options box, so these values are already in the control's own pixels.
     */
    const readSelected = () => {
      const selected = container.querySelector<HTMLElement>(".redux-segmented-option.is-selected");
      if (!selected) {
        return null;
      }
      const width = selected.offsetWidth;
      // A pane that is still hidden measures zero: publishing that would
      // place the fill at nothing and animate it open when the pane shows.
      return width > 0 ? { x: selected.offsetLeft, width } : null;
    };
    if (firstMeasure.current) {
      const initial = readSelected();
      if (initial) {
        firstMeasure.current = false;
        setThumb(initial);
      }
    }
    const measure = () => {
      scheduleMeasure(measureOwner, readSelected, (next) => {
        if (!next) {
          return;
        }
        firstMeasure.current = false;
        setThumb((previous) =>
          previous && previous.x === next.x && previous.width === next.width ? previous : next,
        );
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      return () => cancelMeasure(measureOwner);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => {
      observer.disconnect();
      cancelMeasure(measureOwner);
    };
  }, [optionLayoutKey, measureOwner, value]);
  // Two frames of stillness before the fill may animate: the first measurement
  // can still be a pre-layout guess that the resize observer corrects.
  useLayoutEffect(() => {
    if (!thumb || !instant) {
      return undefined;
    }
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setInstant(false));
    });
    return () => cancelAnimationFrame(frame);
  }, [thumb, instant]);

  const hasUnderline = selectionIndicator === "underline";
  return (
    <div
      ref={containerRef}
      className={`redux-segmented${hasUnderline ? " has-selection-indicator" : ""}${className ? ` ${className}` : ""}`}
    >
      {label !== undefined && <span className="redux-segmented-label">{label}</span>}
      <div
        className="redux-segmented-options"
        role="radiogroup"
        aria-label={ariaLabel}
        ref={optionsRef}
      >
        {thumb && (
          <span
            className="redux-segmented-thumb"
            aria-hidden="true"
            data-instant={instant ? "true" : undefined}
            style={{ transform: `translateX(${thumb.x}px)`, width: `${thumb.width}px` }}
          />
        )}
        {options.map((option) => {
          const selected = option.value === value;
          const optionDisabled = disabled || option.disabled;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`redux-segmented-option${selected ? " is-selected" : ""}`}
              disabled={optionDisabled}
              tabIndex={selected && !optionDisabled ? 0 : -1}
              aria-label={option.ariaLabel ?? option.title}
              data-tip-title={option.title}
              onClick={() => {
                if (!selected) {
                  onChange(option.value);
                }
              }}
              onKeyDown={(event) => {
                if (
                  event.key !== "ArrowLeft" &&
                  event.key !== "ArrowRight" &&
                  event.key !== "Home" &&
                  event.key !== "End"
                ) {
                  return;
                }
                event.preventDefault();
                const enabledOptions = options.filter(
                  (candidate) => !disabled && !candidate.disabled,
                );
                const currentIndex = enabledOptions.findIndex(
                  (candidate) => candidate.value === option.value,
                );
                if (currentIndex < 0 || enabledOptions.length === 0) {
                  return;
                }
                const nextIndex =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? enabledOptions.length - 1
                      : (currentIndex +
                          (event.key === "ArrowLeft" ? -1 : 1) +
                          enabledOptions.length) %
                        enabledOptions.length;
                const next = enabledOptions[nextIndex];
                if (!next) {
                  return;
                }
                onChange(next.value);
                const nextOptionIndex = options.findIndex(
                  (candidate) => candidate.value === next.value,
                );
                optionsRef.current
                  ?.querySelectorAll<HTMLButtonElement>(".redux-segmented-option")
                  [nextOptionIndex]?.focus({ preventScroll: true });
              }}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
