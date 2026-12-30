/**
 * Atomic, single-undo editing helpers for native `chart.mediaElementList` data.
 *
 * These functions own the session boundary around the pure media-element
 * factories. Each successful mutation replaces only the media-element list and
 * records one history entry, while preserving unknown fields on untouched and
 * updated elements.
 */
import type { ChartObjectId } from "../../global/chart/identity.ts";
import {
  createMediaElement as createMediaElementValue,
  deleteMediaElement as deleteMediaElementValue,
  duplicateMediaElement as duplicateMediaElementValue,
  insertMediaElement,
  updateMediaElement as updateMediaElementValue,
  type CreateMediaElementOptions,
} from "../../global/chart/media/mediaElementFactory.ts";
import type {
  MediaElement,
  MediaElementPosition,
  MediaElementScale,
} from "../../global/chart/media/mediaElement.ts";
import type { EditorSession } from "../session/session.ts";

/** Identifier or zero-based list index resolving one media element. */
export type MediaElementTarget = ChartObjectId | number;

/** Result returned by every atomic media-element edit helper. */
export interface MediaElementMutationResult {
  readonly ok: boolean;
  readonly index: number;
  readonly id: ChartObjectId | null;
  readonly element: MediaElement | null;
  readonly error?: string;
}

/** Options shared by edits that create a history entry. */
export interface MediaElementEditLabelOptions {
  readonly label?: string;
}

/** Options accepted by {@link createMediaElement}. */
export interface CreateMediaElementEditOptions extends CreateMediaElementOptions {
  readonly label?: string;
}

/** Options accepted by {@link duplicateMediaElement}. */
export interface DuplicateMediaElementOptions extends MediaElementEditLabelOptions {}

/** Options accepted by {@link deleteMediaElement}. */
export interface DeleteMediaElementOptions extends MediaElementEditLabelOptions {}

/**
 * Editable media-element fields.
 *
 * Position and scale are partial so an Inspector can commit one axis without
 * accidentally dropping the other. The `name` alias is accepted for UI callers
 * and is normalized to the chart's canonical `Name` field.
 */
export interface MediaElementPatch {
  readonly Name?: string;
  readonly name?: string;
  readonly assetName?: string;
  readonly source?: string;
  readonly position?: Partial<MediaElementPosition>;
  readonly rotation?: number;
  readonly scale?: Partial<MediaElementScale>;
  readonly appear?: MediaElement["appear"];
  readonly disappear?: MediaElement["disappear"];
  readonly lifetime?: number;
  readonly [extra: string]: unknown;
}

/** Options accepted by {@link updateMediaElement}. */
export interface UpdateMediaElementOptions extends MediaElementEditLabelOptions {}

/** Resolve a media-element target against the current session chart. */
export interface LocatedMediaElement {
  readonly elements: MediaElement[];
  readonly index: number;
  readonly element: MediaElement;
}

/** Build a standardized failure result for a rejected media edit. */
export function failMediaElementMutation(
  error: string,
  index = -1,
  id: ChartObjectId | null = null,
): MediaElementMutationResult {
  return { ok: false, index, id, element: null, error };
}

/** Collect affected-object metadata for one media element when it has a stable id. */
function mediaElementHistoryMetadata(element: MediaElement): {
  affectedObjectIds?: ChartObjectId[];
} {
  return element.id ? { affectedObjectIds: [element.id] } : {};
}

/** Resolve a media-element id or list index from the current session chart. */
export function locateMediaElement(
  session: EditorSession,
  target: MediaElementTarget,
): LocatedMediaElement | null {
  const elements = session.chart.mediaElementList;
  if (!Array.isArray(elements)) {
    return null;
  }
  const index =
    typeof target === "number"
      ? Number.isInteger(target) && target >= 0
        ? target
        : -1
      : elements.findIndex((element) => element.id === target);
  return index >= 0 && index < elements.length
    ? { elements, index, element: elements[index] }
    : null;
}

/** Convert an unknown thrown value into the stable text returned by edit helpers. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Merge Inspector-friendly nested transforms into the factory's shallow patch shape. */
function normalizePatch(element: MediaElement, patch: MediaElementPatch): Partial<MediaElement> {
  const next = structuredClone(patch) as Record<string, unknown>;
  if (patch.name !== undefined && patch.Name === undefined) {
    next.Name = patch.name;
  }
  delete next.name;

  if (patch.position !== undefined) {
    next.position = {
      ...structuredClone(element.position),
      ...structuredClone(patch.position),
    };
  }
  if (patch.scale !== undefined) {
    next.scale = {
      ...structuredClone(element.scale),
      ...structuredClone(patch.scale),
    };
  }
  return next as Partial<MediaElement>;
}

/** Append one valid media element to the chart in one undo step. */
export function createMediaElement(
  session: EditorSession,
  options: CreateMediaElementEditOptions = {},
): MediaElementMutationResult {
  let element: MediaElement;
  try {
    element = createMediaElementValue(options);
  } catch (error) {
    return failMediaElementMutation(errorMessage(error));
  }
  const existing = session.chart.mediaElementList ?? [];
  const index = existing.length;
  const nextElements = insertMediaElement(existing, element);
  const committed = session.commitChart(
    options.label ?? "Create media element",
    { ...session.chart, mediaElementList: nextElements },
    session.selectionState(),
    mediaElementHistoryMetadata(element),
  );
  return committed
    ? { ok: true, index, id: element.id ?? null, element }
    : failMediaElementMutation("commit_rejected", index, element.id ?? null);
}

/** Duplicate one media element immediately after its source in one undo step. */
export function duplicateMediaElement(
  session: EditorSession,
  target: MediaElementTarget,
  options: DuplicateMediaElementOptions = {},
): MediaElementMutationResult {
  const located = locateMediaElement(session, target);
  if (!located) {
    return failMediaElementMutation("not_found");
  }
  let copy: MediaElement;
  try {
    copy = duplicateMediaElementValue(located.element);
  } catch (error) {
    return failMediaElementMutation(errorMessage(error), located.index, located.element.id ?? null);
  }
  const nextIndex = located.index + 1;
  const nextElements = [
    ...located.elements.slice(0, nextIndex),
    copy,
    ...located.elements.slice(nextIndex),
  ];
  const committed = session.commitChart(
    options.label ?? "Duplicate media element",
    { ...session.chart, mediaElementList: nextElements },
    session.selectionState(),
    mediaElementHistoryMetadata(copy),
  );
  return committed
    ? { ok: true, index: nextIndex, id: copy.id ?? null, element: copy }
    : failMediaElementMutation("commit_rejected", located.index, located.element.id ?? null);
}

/** Remove one media element by id or index in one undo step. */
export function deleteMediaElement(
  session: EditorSession,
  target: MediaElementTarget,
  options: DeleteMediaElementOptions = {},
): MediaElementMutationResult {
  const located = locateMediaElement(session, target);
  if (!located) {
    return failMediaElementMutation("not_found");
  }
  let nextElements: MediaElement[];
  try {
    if (!located.element.id) {
      return failMediaElementMutation("missing_id", located.index, null);
    }
    nextElements = deleteMediaElementValue(located.elements, located.element.id);
  } catch (error) {
    return failMediaElementMutation(errorMessage(error), located.index, located.element.id ?? null);
  }
  const committed = session.commitChart(
    options.label ?? "Delete media element",
    { ...session.chart, mediaElementList: nextElements },
    session.selectionState(),
    mediaElementHistoryMetadata(located.element),
  );
  return committed
    ? { ok: true, index: located.index, id: located.element.id ?? null, element: located.element }
    : failMediaElementMutation("commit_rejected", located.index, located.element.id ?? null);
}

/** Patch one media element while retaining unknown fields and both transforms. */
export function updateMediaElement(
  session: EditorSession,
  target: MediaElementTarget,
  patch: MediaElementPatch,
  options: UpdateMediaElementOptions = {},
): MediaElementMutationResult {
  const located = locateMediaElement(session, target);
  if (!located) {
    return failMediaElementMutation("not_found");
  }
  if (!patch || typeof patch !== "object") {
    return failMediaElementMutation("invalid_patch", located.index, located.element.id ?? null);
  }
  if (!located.element.id) {
    return failMediaElementMutation("missing_id", located.index, null);
  }
  let nextElements: MediaElement[];
  try {
    nextElements = updateMediaElementValue(located.elements, {
      id: located.element.id,
      patch: normalizePatch(located.element, patch),
    });
  } catch (error) {
    return failMediaElementMutation(errorMessage(error), located.index, located.element.id);
  }
  const next = nextElements[located.index];
  const committed = session.commitChart(
    options.label ?? "Update media element",
    { ...session.chart, mediaElementList: nextElements },
    session.selectionState(),
    mediaElementHistoryMetadata(next),
  );
  return committed
    ? { ok: true, index: located.index, id: next.id ?? null, element: next }
    : failMediaElementMutation("commit_rejected", located.index, located.element.id);
}
