/**
 * A range input whose thumb is a vertical position rule on a rounded rail.
 *
 * The native range stays in the DOM as the single pointer, keyboard, and
 * accessibility surface; the rail and rule are painted from the declared
 * bounds and value. Callers own the value and receive changes, so the
 * primitive owns only geometry, focus, and settled-gesture reporting.
 */
import type { ChangeEventHandler, CSSProperties, InputHTMLAttributes, Ref } from "react";
import { Input } from "../input/Input.tsx";
import { sliderRatio } from "../../controls/sliderMode.ts";
import { SLIDER_COMMIT_KEYS } from "./sliderCommit.ts";

export interface LineSliderProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "min" | "max" | "step" | "onChange"
> {
  /** Current value inside the declared bounds. */
  value: number;
  /** Lower bound of the rail; defaults to the native range minimum of 0. */
  min?: number;
  /** Upper bound of the rail; defaults to the native range maximum of 100. */
  max?: number;
  /** Native step applied to pointer dragging and keyboard adjustment. */
  step?: number;
  /** Attach a surface handle directly to the range input. */
  inputRef?: Ref<HTMLInputElement>;
  onChange: ChangeEventHandler<HTMLInputElement>;
  /**
   * Runs once when a pointer, key, or focus interaction ends.
   *
   * Use this for values persisted only after a gesture settles; `onChange`
   * still drives the live value while the gesture is in flight.
   */
  onCommit?: (value: number) => void;
}

/**
 * Draws the rounded rail and its vertical rule, with the native range covering
 * the whole rail for pointer, keyboard, and accessibility behavior.
 */
export function LineSlider({
  value,
  min = 0,
  max = 100,
  step,
  className = "",
  inputRef,
  onChange,
  onCommit,
  onPointerUp,
  onKeyUp,
  onBlur,
  style,
  ...props
}: LineSliderProps) {
  const ratio = sliderRatio(value, min, max);
  return (
    <span
      className={`redux-line-slider${className ? ` ${className}` : ""}`}
      style={
        {
          ...style,
          "--redux-line-ratio": `${(ratio * 100).toFixed(3)}%`,
        } as CSSProperties
      }
    >
      <span className="redux-line-slider-track" aria-hidden="true" />
      <span className="redux-line-slider-thumb" aria-hidden="true" />
      <Input
        ref={inputRef}
        className="redux-line-slider-input"
        type="range"
        data-slider="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => {
          onChange(event);
          // A pointer released outside the captured control ends the drag
          // through the range's native change event without a React pointer-up.
          if (event.nativeEvent.type === "change") {
            onCommit?.(Number(event.currentTarget.value));
          }
        }}
        {...props}
        onPointerUp={(event) => {
          onPointerUp?.(event);
          if (!event.defaultPrevented) {
            onCommit?.(Number(event.currentTarget.value));
          }
        }}
        onKeyUp={(event) => {
          onKeyUp?.(event);
          if (!event.defaultPrevented && SLIDER_COMMIT_KEYS.has(event.key)) {
            onCommit?.(Number(event.currentTarget.value));
          }
        }}
        onBlur={(event) => {
          onBlur?.(event);
          if (!event.defaultPrevented) {
            onCommit?.(Number(event.currentTarget.value));
          }
        }}
      />
    </span>
  );
}
