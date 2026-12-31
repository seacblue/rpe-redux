/**
 * Two-or-more mutually exclusive choices, laid out as a labelled row.
 *
 * The inspector uses it where a radio group would be correct but a stack of
 * radios costs a row per option: the label sits on the left like every other
 * field, and the choices sit on the right as one connected control. It owns no
 * product state; callers pass the current value and receive the next one.
 *
 * The selected option owns the shared short accent line. Every instance uses
 * the same selected-state treatment, so callers never need a visual variant.
 */
import { useRef, type ReactNode, type Ref } from "react";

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
  containerRef,
}: SegmentedProps<T>) {
  const optionsRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={containerRef} className={`redux-segmented${className ? ` ${className}` : ""}`}>
      {label !== undefined && <span className="redux-segmented-label">{label}</span>}
      <div
        className="redux-segmented-options"
        role="radiogroup"
        aria-label={ariaLabel}
        ref={optionsRef}
      >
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
