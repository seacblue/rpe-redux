/** Owns DOM-to-geometry translation for script block dragging. */

import { chooseDropSlotGeometry, type DropSlotGeometry } from "./scriptEditorModel.ts";
import { pathFromKey } from "./scriptEditorOperations.tsx";
import type { DropAnchor, NativeDropTarget, StepPath, StepPathPart } from "./scriptEditorTypes.ts";

/** Parse a slot anchor position attribute into a valid DropAnchor position. */
function parseAnchorPosition(
  raw: string | undefined,
  isEnd: boolean,
  index: number,
): DropAnchor["position"] {
  if (raw === "before" || raw === "after" || raw === "start" || raw === "end") {
    return raw;
  }
  if (isEnd) {
    return "end";
  }
  return index === 0 ? "start" : "before";
}

/** Return true when a DOM node sits inside a collapsed or inert scope body. */
function isInsideCollapsedScope(element: HTMLElement): boolean {
  return element.closest(".is-collapsed, [inert]") !== null;
}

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

/** Read the visible drop-slot geometry that the flow graph keeps available during a drag. */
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
    if (!listKey || !branch || isInsideCollapsedScope(element)) {
      continue;
    }
    const listRect = element.getBoundingClientRect();
    if (listRect.width === 0 && listRect.height === 0) {
      continue;
    }
    const listOwnerAttr = element.dataset.scriptOwnerId ?? "";
    for (const slot of element.querySelectorAll<HTMLElement>("[data-script-drop-slot]")) {
      if (slot.dataset.scriptDropList !== listKey || isInsideCollapsedScope(slot)) {
        continue;
      }
      const index = Number(slot.dataset.scriptDropIndex ?? -1);
      if (index < 0) {
        continue;
      }
      const isEmpty = slot.dataset.scriptDropEmpty === "true";
      const isEnd = slot.dataset.scriptDropEnd === "true";
      const rawRect = slot.getBoundingClientRect();
      let rect: { left: number; top: number; width: number; height: number } = rawRect;
      if (isEmpty && (rawRect.width === 0 || rawRect.height < 16)) {
        rect = {
          left: listRect.left,
          top: listRect.top,
          width: Math.max(rawRect.width, listRect.width),
          height: Math.max(rawRect.height, listRect.height),
        };
      } else if (isEnd && rawRect.width === 0 && rawRect.height === 0) {
        rect = {
          left: listRect.left,
          top: listRect.bottom,
          width: listRect.width,
          height: 0,
        };
      }
      const rawOwnerId = slot.dataset.scriptOwnerId ?? listOwnerAttr;
      const rawAnchorId = slot.dataset.scriptAnchorId ?? "";
      const anchorBranch =
        (slot.dataset.scriptBranch as StepPathPart["branch"] | undefined) ?? branch;
      const anchor: DropAnchor = {
        listOwnerId: rawOwnerId.length > 0 ? rawOwnerId : null,
        branch: anchorBranch,
        anchorStepId: rawAnchorId.length > 0 ? rawAnchorId : null,
        position: parseAnchorPosition(slot.dataset.scriptAnchorPos, isEnd, index),
        fallbackIndex: index,
      };
      slots.push({
        listKey,
        pathPrefix,
        branch,
        index,
        rect,
        depth: pathPrefix.length,
        empty: isEmpty,
        end: isEnd,
        anchor,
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
  excludedOwnerIds?: ReadonlySet<string>,
): NativeDropTarget | null {
  const candidate = chooseDropSlotGeometry(
    readDropSlotGeometry(surface),
    clientX,
    clientY,
    sourcePath,
    excludedOwnerIds,
  );
  return candidate
    ? {
        listKey: candidate.listKey,
        index: candidate.index,
        pathPrefix: candidate.pathPrefix,
        branch: candidate.branch,
        anchor: candidate.anchor,
      }
    : null;
}
