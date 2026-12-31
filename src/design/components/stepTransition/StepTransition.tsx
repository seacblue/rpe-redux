/**
 * Direction-aware body transition for multi-step wizards.
 *
 * A step change remounts the keyed body so the shared slide and fade keyframes
 * enter from the side the navigation moved toward. The outer frame tweens
 * between the previous and next measured heights so the dialog resizes with the
 * swap. Both motions read the design motion tokens, so reduced motion and the
 * theme's "none" preset settle immediately.
 */
import { useLayoutEffect, useRef, type ReactNode } from "react";

export interface StepTransitionProps {
  /** Stable identity of the visible step; a change remounts the animated body. */
  stepKey: string;
  /** Zero-based position in the wizard; a lower value than before plays the back motion. */
  index: number;
  children: ReactNode;
}

interface MotionTiming {
  duration: number;
  easing: string;
}

/** Resolve the body's computed entrance timing in milliseconds, or null when its
 * animation is disabled. Reading the computed animation rather than the raw
 * custom property resolves the token's calc() and folds in the theme motion
 * preset and the reduced-motion media query.
 */
function enterTiming(body: HTMLElement | null): MotionTiming | null {
  if (!body) {
    return null;
  }
  const style = getComputedStyle(body);
  const duration = (style.animationDuration.split(",")[0] ?? "").trim();
  const value = Number.parseFloat(duration);
  const milliseconds = duration.endsWith("ms") ? value : value * 1000;
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) {
    return null;
  }
  const easing = style.animationTimingFunction.trim();
  return { duration: milliseconds, easing: easing || "ease-out" };
}

/** Layout height of the frame; offsetHeight ignores the dialog's entrance scale. */
function layoutHeight(frame: HTMLElement): number {
  return frame.offsetHeight;
}

/** Frame the current step and animate the change between wizard positions. */
export function StepTransition({ stepKey, index, children }: StepTransitionProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const previousIndex = useRef(index);
  const settledHeight = useRef<number | null>(null);
  const heightAnimation = useRef<Animation | null>(null);

  // Keep the last resting height current so the next step grows or shrinks from
  // the box the player actually sees, including after a viewport resize.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) {
      return undefined;
    }
    const remember = () => {
      if (!heightAnimation.current) {
        settledHeight.current = layoutHeight(frame);
      }
    };
    remember();
    const observer = new ResizeObserver(remember);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const frame = frameRef.current;
    const body = bodyRef.current;
    const changed = previousIndex.current !== index;
    const direction = index < previousIndex.current ? "backward" : "forward";
    previousIndex.current = index;
    // The direction attribute arrives here, before the first paint of the keyed
    // body, so the browser starts only the matching side's keyframes.
    if (body) {
      body.dataset.direction = direction;
    }
    if (!frame) {
      return;
    }
    const running = heightAnimation.current;
    const from = running ? layoutHeight(frame) : settledHeight.current;
    running?.cancel();
    heightAnimation.current = null;
    const target = layoutHeight(frame);
    settledHeight.current = target;
    if (!changed || from === null) {
      frame.style.removeProperty("overflow");
      return;
    }
    const timing = enterTiming(body);
    if (!timing || Math.abs(target - from) < 0.5) {
      frame.style.removeProperty("overflow");
      return;
    }
    // Clip the horizontal slide inside the frame while its height is tweening;
    // the property is removed once the step rests so focus rings stay visible.
    frame.style.overflow = "hidden";
    const animation = frame.animate([{ height: `${from}px` }, { height: `${target}px` }], {
      duration: timing.duration,
      easing: timing.easing,
    });
    heightAnimation.current = animation;
    const settle = () => {
      if (heightAnimation.current !== animation) {
        return;
      }
      heightAnimation.current = null;
      frame.style.removeProperty("overflow");
      settledHeight.current = layoutHeight(frame);
    };
    void animation.finished.then(settle, () => undefined);
  }, [index, stepKey]);

  return (
    <div ref={frameRef} className="redux-step-transition">
      <div key={stepKey} ref={bodyRef} className="redux-step-transition-body">
        {children}
      </div>
    </div>
  );
}
