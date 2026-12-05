/** Owns DOM-to-geometry translation for script block dragging. */

import { chooseDropSlotGeometry, type DropSlotGeometry } from "./scriptEditorModel.ts";
import { pathFromKey } from "./scriptEditorOperations.tsx";
import type { NativeDropTarget, StepPath, StepPathPart } from "./scriptEditorTypes.ts";

/** Capture the first DOM element for each step so FLIP moves the whole step as one unit. */
export function stepRootElements(surface: HTMLElement): Map<string, HTMLElement> {
  const elements = new Map<string, HTMLElement>();
  for (const element of surface.querySelectorAll<HTMLElement>("[data-script-step-id]")) {
    const stepId = element.dataset.scriptStepId;
    if (stepId && !elements.has(stepId)) {
      elements.set(stepId, element);
    }
  }
  return elements;
}

/** Read the drop-slot geometry that the flow graph keeps available during a drag. */
export function readDropSlotGeometry(surface: HTMLElement): DropSlotGeometry[] {
  const slots: DropSlotGeometry[] = [];
  const lists = [
    ...surface.querySelectorAll<HTMLElement>(".redux-script-block-list[data-script-drop-list]"),
  ].map((element) => {
    const listKey = element.dataset.scriptDropList;
    const pathPrefix = pathFromKey(element.dataset.scriptDropPath ?? "");
    return { element, listKey, pathPrefix };
  });

  for (const { element, listKey, pathPrefix } of lists) {
    const branch = element.dataset.scriptDropBranch as StepPathPart["branch"] | undefined;
    if (!listKey || !branch) {
      continue;
    }
    for (const slot of element.querySelectorAll<HTMLElement>("[data-script-drop-slot]")) {
      if (slot.dataset.scriptDropList !== listKey) {
        continue;
      }
      const index = Number(slot.dataset.scriptDropIndex ?? -1);
      if (index < 0) {
        continue;
      }
      const rawRect = slot.getBoundingClientRect();
      const rect =
        slot.dataset.scriptDropEnd === "true" && rawRect.width === 0 && rawRect.height === 0
          ? (() => {
              const listRect = element.getBoundingClientRect();
              return {
                left: listRect.left,
                top: listRect.bottom,
                width: listRect.width,
                height: 0,
              };
            })()
          : rawRect;
      slots.push({
        listKey,
        pathPrefix,
        branch,
        index,
        rect,
        depth: pathPrefix.length,
        empty: slot.dataset.scriptDropEmpty === "true",
        end: slot.dataset.scriptDropEnd === "true",
      });
    }
  }
  return slots;
}

/** Resolve the native drop target at a pointer location without changing the graph. */
export function nativeDropTargetAtPoint(
  surface: HTMLElement,
  clientX: number,
  clientY: number,
  sourcePath: StepPath,
): NativeDropTarget | null {
  const candidate = chooseDropSlotGeometry(
    readDropSlotGeometry(surface),
    clientX,
    clientY,
    sourcePath,
  );
  return candidate
    ? {
        listKey: candidate.listKey,
        index: candidate.index,
        pathPrefix: candidate.pathPrefix,
        branch: candidate.branch,
      }
    : null;
}
