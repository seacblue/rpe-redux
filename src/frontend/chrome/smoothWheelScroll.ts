/**
 * Bind one scroll surface to wheel gestures with a smoothed scroll target.
 *
 * The surface owns the wheel while the pointer is over it: default scrolling
 * and ancestor wheel handlers must not run. Rapid wheel events accumulate on
 * one target so repeated notches keep the motion continuous.
 */

/** One axis owned by a wheel-scrolled surface. */
export type SmoothWheelAxis = "x" | "y";

/**
 * Capture wheel input on `eventTarget` and animate `scroller` on one axis.
 *
 * `eventTarget` may be an ancestor of `scroller` when several rows share one
 * scroll position. The returned disposer removes the listener and cancels any
 * pending animation.
 */
export function bindSmoothWheelScroll(
  scroller: HTMLElement,
  axis: SmoothWheelAxis,
  eventTarget: HTMLElement = scroller,
): () => void {
  const read = () => (axis === "x" ? scroller.scrollLeft : scroller.scrollTop);
  const maxScroll = () =>
    Math.max(
      0,
      axis === "x"
        ? scroller.scrollWidth - scroller.clientWidth
        : scroller.scrollHeight - scroller.clientHeight,
    );
  const write = (value: number) => {
    if (axis === "x") {
      scroller.scrollLeft = value;
    } else {
      scroller.scrollTop = value;
    }
  };

  let target: number | null = null;
  let frame = 0;
  let lastFrame = 0;

  const stop = () => {
    if (frame) {
      cancelAnimationFrame(frame);
    }
    frame = 0;
    target = null;
    lastFrame = 0;
  };

  const tick = (now: number) => {
    frame = 0;
    if (target === null) {
      return;
    }
    const bounded = Math.max(0, Math.min(maxScroll(), target));
    const current = read();
    const remaining = bounded - current;
    if (Math.abs(remaining) < 0.5) {
      write(bounded);
      target = null;
      lastFrame = 0;
      return;
    }
    const elapsed = lastFrame ? Math.min(32, Math.max(1, now - lastFrame)) : 16;
    lastFrame = now;
    write(current + remaining * (1 - Math.exp(-elapsed / 60)));
    frame = requestAnimationFrame(tick);
  };

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const raw =
      axis === "x"
        ? Math.abs(event.deltaY) > Math.abs(event.deltaX)
          ? event.deltaY
          : event.deltaX
        : event.deltaY;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1;
    const delta = raw * unit;
    if (!delta) {
      return;
    }
    const currentTarget = target ?? read();
    target = Math.max(0, Math.min(maxScroll(), currentTarget + delta));
    if (!frame) {
      lastFrame = 0;
      frame = requestAnimationFrame(tick);
    }
  };

  eventTarget.addEventListener("wheel", onWheel, { passive: false });
  return () => {
    eventTarget.removeEventListener("wheel", onWheel);
    stop();
  };
}
