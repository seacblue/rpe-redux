/**
 * The timing point selected on the global timing page.
 *
 * The workspace owns the list selection while the detail face owns the
 * attributes for that index; the BPM list is not duplicated in the editor.
 */
import { createValue } from "../../../../../core/state/values.ts";

/** Index of the timing point selected on the global timing page. */
export const timingPointSelection = createValue<number>({ initial: 0 });

/** Which timing target the detail face is showing. */
export type TimingInspectorTarget = "point" | "offset";

/** Inspector face for the selected timing point or for the chart offset. */
export const timingInspectorTarget = createValue<TimingInspectorTarget>({ initial: "point" });

/** Which page face is visible; list and editor stay mutually exclusive. */
export type TimingPageView = "list" | "detail";

/** Keeps list/detail navigation separate from the active timing target. */
export const timingPageView = createValue<TimingPageView>({ initial: "list" });

/** Keep the selection inside a list that just shrank or grew. */
export function clampTimingSelection(count: number): number {
  const index = Math.max(0, Math.min(timingPointSelection.get(), Math.max(0, count - 1)));
  if (index !== timingPointSelection.get()) {
    timingPointSelection.set(index);
  }
  return index;
}
