/** Owns DOM-to-geometry translation for script block dragging. */

import {
  chooseDropSlotGeometry,
  DROP_LANE_ROOT_LEFT_REACH,
  DROP_LANE_RIGHT_REACH,
  type DropSlotGeometry,
} from "./scriptEditorModel.ts";
import { pathFromKey } from "./scriptEditorOperations.tsx";
import type {
  DropAnchor,
  NativeDropTarget,
  ScriptChildListId,
  StepPath,
} from "./scriptEditorTypes.ts";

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

/** Capture the first DOM element for each step so callers measure the whole step as one unit. */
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
  const slots: Omit<DropSlotGeometry, "laneRight">[] = [];
  const lists = [
    ...surface.querySelectorAll<HTMLElement>(".redux-script-block-list[data-script-drop-list]"),
  ]
    // The drag ghost clones the dragged scope, including its nested slots.
    // Those copies follow the pointer and must never participate in hit-testing.
    .filter((element) => element.closest("[data-script-drag-ghost]") === null)
    .map((element) => {
      const listKey = element.dataset.scriptDropList;
      const pathPrefix = pathFromKey(element.dataset.scriptDropPath ?? "");
      return { element, listKey, pathPrefix };
    });

  for (const { element, listKey, pathPrefix } of lists) {
    const childListId = element.dataset.scriptDropChildListId as ScriptChildListId | undefined;
    if (!listKey || !childListId || isInsideCollapsedScope(element)) {
      continue;
    }
    const listRect = element.getBoundingClientRect();
    if (listRect.width === 0 && listRect.height === 0) {
      continue;
    }
    const listOwnerAttr = element.dataset.scriptOwnerId ?? "";
    const firstRow = element.querySelector<HTMLElement>(
      ":scope > .redux-script-block-row, :scope > .redux-script-step-container",
    );
    const firstConnector = firstRow?.querySelector<HTMLElement>(
      ":scope > .redux-script-tree-connector-top",
    );
    const firstRowRect = firstRow?.getBoundingClientRect();
    const firstConnectorRect = firstConnector?.getBoundingClientRect();
    const laneLeft =
      firstRowRect && firstConnectorRect
        ? firstConnectorRect.left
        : pathPrefix.length === 0
          ? listRect.left - DROP_LANE_ROOT_LEFT_REACH
          : listRect.left;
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
      } else if (rawRect.width < listRect.width) {
        // Insertion slots intentionally have no content and therefore often
        // report less width even though their preview line spans the list.
        // Use the owning list as the hit lane so the visible nested line and
        // the drop resolver cover the same horizontal region.
        rect = {
          left: listRect.left,
          top: rawRect.top,
          width: listRect.width,
          height: rawRect.height,
        };
      }
      const rawOwnerId = slot.dataset.scriptOwnerId ?? listOwnerAttr;
      const rawAnchorId = slot.dataset.scriptAnchorId ?? "";
      const anchorChildListId = slot.dataset.scriptChildListId ?? childListId;
      const anchor: DropAnchor = {
        listOwnerId: rawOwnerId.length > 0 ? rawOwnerId : null,
        childListId: anchorChildListId,
        anchorStepId: rawAnchorId.length > 0 ? rawAnchorId : null,
        position: parseAnchorPosition(slot.dataset.scriptAnchorPos, isEnd, index),
        fallbackIndex: index,
      };
      slots.push({
        listKey,
        pathPrefix,
        childListId,
        index,
        rect,
        laneLeft,
        depth: pathPrefix.length,
        empty: isEmpty,
        end: isEnd,
        anchor,
      });
    }
  }
  if (slots.length === 0) {
    return [];
  }
  const laneRight =
    Math.max(...slots.map((slot) => slot.rect.left + slot.rect.width)) + DROP_LANE_RIGHT_REACH;
  return slots.map((slot) => ({ ...slot, laneRight }));
}

/** Resolve the native drop target at a pointer location without changing the graph. */
export function nativeDropTargetAtPoint(
  surface: HTMLElement,
  clientX: number,
  clientY: number,
  sourcePath: StepPath,
  excludedOwnerIds?: ReadonlySet<string>,
): { readonly target: NativeDropTarget; readonly slot: DropSlotGeometry } | null {
  const candidate = chooseDropSlotGeometry(
    readDropSlotGeometry(surface),
    clientX,
    clientY,
    sourcePath,
    excludedOwnerIds,
  );
  return candidate
    ? {
        slot: candidate,
        target: {
          listKey: candidate.listKey,
          index: candidate.index,
          pathPrefix: candidate.pathPrefix,
          childListId: candidate.childListId,
          anchor: candidate.anchor,
        },
      }
    : null;
}
