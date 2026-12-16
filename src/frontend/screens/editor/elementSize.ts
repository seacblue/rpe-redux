/** Keeps measured element-size state stable when offset dimensions did not change. */

/** Rendered width and height in CSS pixels. */
export interface ElementSize {
  readonly width: number;
  readonly height: number;
}

/** Return the previous size object when the element's offset dimensions still match. */
export function measuredElementSize(
  previous: ElementSize,
  element: Pick<HTMLElement, "offsetWidth" | "offsetHeight">,
): ElementSize {
  const next = { width: element.offsetWidth, height: element.offsetHeight };
  return previous.width === next.width && previous.height === next.height ? previous : next;
}
