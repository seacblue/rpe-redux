/**
 * Pure media-element factories and immutable CRUD helpers.
 *
 * These helpers create detached chart data only; committing a result remains a
 * session/transaction concern owned by the editor layer.
 */
import { createChartObjectId, type ChartObjectId } from "../identity.ts";
import {
  assertMediaElementStructure,
  mediaElementAssetName,
  normalizeMediaAssetName,
  syncMediaAssetAliases,
  type MediaElement,
  type MediaElementPosition,
  type MediaElementScale,
} from "./mediaElement.ts";

/** Options accepted by {@link createMediaElement}. */
export interface CreateMediaElementOptions {
  readonly id?: ChartObjectId;
  readonly name?: string;
  readonly assetName?: string;
  readonly source?: string;
  readonly Texture?: string;
  readonly attachUI?: string;
  readonly position?: Partial<MediaElementPosition>;
  readonly rotation?: number;
  readonly scale?: Partial<MediaElementScale>;
  /** Redux-owned folder index for the created element. */
  readonly group?: number;
}

/** Options for replacing one element in a detached list. */
export interface UpdateMediaElementOptions {
  readonly id: ChartObjectId;
  readonly patch: Partial<MediaElement>;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Create one valid detached media element with a fresh identity by default. */
export function createMediaElement(options: CreateMediaElementOptions): MediaElement {
  const assetName = normalizeMediaAssetName(options.assetName ?? options.source ?? options.Texture);
  if (!assetName) {
    throw new Error(
      "Media element assetName/source must be a chart-relative png, jpg, jpeg, or gif resource.",
    );
  }
  if (
    options.assetName !== undefined ||
    options.source !== undefined ||
    options.Texture !== undefined
  ) {
    const aliases = mediaElementAssetName(options);
    if (!aliases) {
      throw new Error("Media element assetName and source must identify the same resource.");
    }
  }
  const position = {
    ...(options.position ?? {}),
    x: finiteOr(options.position?.x, 0),
    y: finiteOr(options.position?.y, 0),
  } as MediaElementPosition;
  const scale = {
    ...(options.scale ?? {}),
    x: finiteOr(options.scale?.x, 1),
    y: finiteOr(options.scale?.y, 1),
  } as MediaElementScale;
  const element: MediaElement = {
    id: options.id ?? createChartObjectId(),
    Name: options.name ?? "",
    assetName,
    position,
    rotation: finiteOr(options.rotation, 0),
    scale,
  };
  if (options.Texture !== undefined) {
    element.Texture = assetName;
  }
  if (options.attachUI !== undefined) {
    element.attachUI = options.attachUI;
  }
  if (Number.isInteger(options.group) && (options.group as number) >= 0) {
    element.Group = options.group;
  }
  if (options.source !== undefined) {
    element.source = assetName;
  }
  assertMediaElementStructure(element);
  return element;
}

/** Deep-clone one media element with a fresh id and no shared transform state. */
export function duplicateMediaElement(element: MediaElement, id?: ChartObjectId): MediaElement {
  assertMediaElementStructure(element);
  const clone = structuredClone(element);
  clone.id = id ?? createChartObjectId();
  assertMediaElementStructure(clone);
  return clone;
}

/** Return a detached list with one new element appended. */
export function insertMediaElement(
  elements: readonly MediaElement[] | undefined,
  element: MediaElement,
): MediaElement[] {
  assertMediaElementStructure(element);
  return [...(elements ?? []), structuredClone(element)];
}

/** Return a detached list with one element patched by stable id. */
export function updateMediaElement(
  elements: readonly MediaElement[] | undefined,
  options: UpdateMediaElementOptions,
): MediaElement[] {
  const index = (elements ?? []).findIndex((element) => element.id === options.id);
  if (index < 0) {
    throw new Error(`Media element id not found: ${options.id}`);
  }
  if (Object.hasOwn(options.patch, "notes")) {
    throw new Error("Media elements do not own notes.");
  }
  const current = elements?.[index];
  const patch = syncMediaAssetAliases(
    current ?? {},
    structuredClone(options.patch) as Record<string, unknown>,
  );
  const next = (elements ?? []).map((element, entryIndex) =>
    entryIndex === index
      ? ({ ...structuredClone(element), ...patch } as MediaElement)
      : structuredClone(element),
  );
  assertMediaElementStructure(next[index]);
  return next;
}

/** Return a detached list with one element removed by stable id. */
export function deleteMediaElement(
  elements: readonly MediaElement[] | undefined,
  id: ChartObjectId,
): MediaElement[] {
  const index = (elements ?? []).findIndex((element) => element.id === id);
  if (index < 0) {
    throw new Error(`Media element id not found: ${id}`);
  }
  return [...(elements ?? []).slice(0, index), ...(elements ?? []).slice(index + 1)].map(
    (element) => structuredClone(element),
  );
}
