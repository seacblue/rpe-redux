/**
 * Pure media-element factories and immutable CRUD helpers.
 *
 * These helpers create detached chart data only; committing a result remains a
 * session/transaction concern owned by the editor layer.
 */
import { createChartObjectId, type ChartObjectId } from "../identity.ts";
import { toBeat, type Beat } from "../timing/beat.ts";
import {
  assertMediaElementStructure,
  mediaElementAssetName,
  normalizeMediaAssetName,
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
  readonly position?: Partial<MediaElementPosition>;
  readonly rotation?: number;
  readonly scale?: Partial<MediaElementScale>;
  readonly appear?: number | readonly number[];
  readonly disappear?: number | readonly number[];
  readonly lifetime?: number;
}

/** Options for replacing one element in a detached list. */
export interface UpdateMediaElementOptions {
  readonly id: ChartObjectId;
  readonly patch: Partial<MediaElement>;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function beatOrUndefined(
  value: number | readonly number[] | undefined,
  label: string,
): Beat | undefined {
  if (value === undefined) {
    return undefined;
  }
  try {
    return toBeat(value);
  } catch {
    throw new Error(`Invalid media element ${label}: expected a finite beat value or tuple.`);
  }
}

/** Create one valid detached media element with a fresh identity by default. */
export function createMediaElement(options: CreateMediaElementOptions): MediaElement {
  const assetName = normalizeMediaAssetName(options.assetName ?? options.source);
  if (!assetName) {
    throw new Error(
      "Media element assetName/source must be a chart-relative png, jpg, jpeg, or gif resource.",
    );
  }
  if (options.assetName !== undefined && options.source !== undefined) {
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
  if (options.source !== undefined) {
    element.source = assetName;
  }
  const appear = beatOrUndefined(options.appear, "appear");
  const disappear = beatOrUndefined(options.disappear, "disappear");
  if (appear !== undefined) {
    element.appear = appear;
  }
  if (disappear !== undefined) {
    element.disappear = disappear;
  }
  if (options.lifetime !== undefined) {
    element.lifetime = options.lifetime;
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
  const next = (elements ?? []).map((element, entryIndex) =>
    entryIndex === index
      ? ({ ...structuredClone(element), ...structuredClone(options.patch) } as MediaElement)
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
