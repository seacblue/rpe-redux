/**
 * Media-element chart data and structural validation.
 *
 * Media elements are placed stage content, not judge lines or notes.  They keep
 * a chart-relative image asset name and a presentation transform; the model
 * deliberately has no `notes` collection.
 */
import { isChartObjectId, type ChartObjectId } from "../identity.ts";
import { compareBeats, isBeat, type Beat } from "../timing/beat.ts";

/** Position of a media element in RPE stage coordinates. */
export interface MediaElementPosition {
  x: number;
  y: number;
  z?: number;
  [extra: string]: unknown;
}

/** Non-uniform media-element scale. */
export interface MediaElementScale {
  x: number;
  y: number;
  [extra: string]: unknown;
}

/**
 * A placed image/animated-image element.
 *
 * `assetName` is the canonical persisted resource field. `source` is accepted
 * as a forward-compatible alias while callers migrate; at least one must be
 * present and both must identify the same chart-relative image resource when
 * they are supplied together. Media elements intentionally do not own notes.
 */
export interface MediaElement {
  /** Editor-assigned stable identity; omitted only before chart normalization. */
  id?: ChartObjectId;
  Name?: string;
  assetName?: string;
  source?: string;
  position: MediaElementPosition;
  rotation: number;
  scale: MediaElementScale;
  /** Optional beat at which the element becomes visible. */
  appear?: Beat;
  /** Optional beat at which the element stops being visible. */
  disappear?: Beat;
  /** Optional finite lifetime in seconds. */
  lifetime?: number;
  [extra: string]: unknown;
}

/** Image formats currently supported by media elements. */
export const MEDIA_ELEMENT_IMAGE_EXTENSIONS = Object.freeze(["png", "jpg", "jpeg", "gif"] as const);

const IMAGE_EXTENSION = /\.([a-z0-9]+)$/iu;
const URI_SCHEME = /^[a-z][a-z\d+.-]*:/iu;

/**
 * Normalize and validate a chart-relative image resource name.
 *
 * Absolute paths, URI schemes, parent traversal, and non-image extensions are
 * rejected. Backslashes are normalized so Windows-authored relative resources
 * round-trip through the chart's slash-based asset namespace.
 */
export function normalizeMediaAssetName(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value) {
    return null;
  }
  const normalized = value.replaceAll("\\", "/");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    URI_SCHEME.test(normalized) ||
    /^[a-z]:\//iu.test(normalized)
  ) {
    return null;
  }
  const parts = normalized.split("/");
  if (parts.some((part) => part === ".." || part.length === 0)) {
    return null;
  }
  const safeParts = parts.filter((part) => part !== ".");
  if (!safeParts.length) {
    return null;
  }
  const extension = safeParts.at(-1)?.match(IMAGE_EXTENSION)?.[1]?.toLowerCase();
  if (
    !extension ||
    !MEDIA_ELEMENT_IMAGE_EXTENSIONS.includes(
      extension as (typeof MEDIA_ELEMENT_IMAGE_EXTENSIONS)[number],
    )
  ) {
    return null;
  }
  return safeParts.join("/");
}

/** Return the canonical asset name from the supported `assetName`/`source` aliases. */
export function mediaElementAssetName(
  element: Pick<MediaElement, "assetName" | "source">,
): string | null {
  const assetName = normalizeMediaAssetName(element.assetName);
  const source = normalizeMediaAssetName(element.source);
  if (element.assetName !== undefined && !assetName) {
    return null;
  }
  if (element.source !== undefined && !source) {
    return null;
  }
  if (!assetName && !source) {
    return null;
  }
  if (assetName && source && assetName !== source) {
    return null;
  }
  return assetName ?? source;
}

/** One structural validation failure returned by the pure media validator. */
export interface MediaElementValidationIssue {
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

function pushIssue(
  issues: MediaElementValidationIssue[],
  code: string,
  path: string,
  message: string,
): void {
  issues.push({ code, path, message });
}

function finiteField(
  value: unknown,
  path: string,
  issues: MediaElementValidationIssue[],
  code: string,
): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    pushIssue(issues, code, path, `${path} must be a finite number.`);
  }
}

function pointField(
  value: unknown,
  path: string,
  issues: MediaElementValidationIssue[],
  required: boolean,
): void {
  if (value === undefined && !required) {
    return;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    pushIssue(issues, "mediaElement.transform.invalid", path, `${path} must be an object.`);
    return;
  }
  const point = value as Record<string, unknown>;
  finiteField(point.x, `${path}.x`, issues, "mediaElement.transform.invalid");
  finiteField(point.y, `${path}.y`, issues, "mediaElement.transform.invalid");
  if (point.z !== undefined) {
    finiteField(point.z, `${path}.z`, issues, "mediaElement.transform.invalid");
  }
}

/** Collect structural issues without mutating the media element or its aliases. */
export function mediaElementValidationIssues(
  value: unknown,
  path = "mediaElement",
): readonly MediaElementValidationIssue[] {
  const issues: MediaElementValidationIssue[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return Object.freeze([
      {
        code: "mediaElement.object.required",
        path,
        message: `${path} must be an object.`,
      },
    ]);
  }
  const element = value as Record<string, unknown>;
  if (Object.hasOwn(element, "notes")) {
    pushIssue(
      issues,
      "mediaElement.notes.forbidden",
      `${path}.notes`,
      "Media elements do not own notes.",
    );
  }
  if (element.id !== undefined && !isChartObjectId(element.id)) {
    pushIssue(issues, "object.id.invalid", `${path}.id`, `${path}.id must be a chart object id.`);
  }
  if (element.Name !== undefined && typeof element.Name !== "string") {
    pushIssue(
      issues,
      "mediaElement.name.invalid",
      `${path}.Name`,
      `${path}.Name must be a string.`,
    );
  }
  if (!mediaElementAssetName(element as Pick<MediaElement, "assetName" | "source">)) {
    pushIssue(
      issues,
      "mediaElement.asset.invalid",
      `${path}.assetName`,
      "Media element assetName/source must be a chart-relative png, jpg, jpeg, or gif resource.",
    );
  }
  pointField(element.position, `${path}.position`, issues, true);
  finiteField(element.rotation, `${path}.rotation`, issues, "mediaElement.transform.invalid");
  pointField(element.scale, `${path}.scale`, issues, true);

  const appear = element.appear;
  const disappear = element.disappear;
  if (appear !== undefined && !isBeat(appear)) {
    pushIssue(
      issues,
      "mediaElement.beat.invalid",
      `${path}.appear`,
      `${path}.appear must be a beat tuple.`,
    );
  }
  if (disappear !== undefined && !isBeat(disappear)) {
    pushIssue(
      issues,
      "mediaElement.beat.invalid",
      `${path}.disappear`,
      `${path}.disappear must be a beat tuple.`,
    );
  }
  if (isBeat(appear) && isBeat(disappear) && compareBeats(disappear, appear) < 0) {
    pushIssue(
      issues,
      "mediaElement.range.invalid",
      path,
      `${path}.disappear must not precede ${path}.appear.`,
    );
  }
  if (
    element.lifetime !== undefined &&
    (typeof element.lifetime !== "number" ||
      !Number.isFinite(element.lifetime) ||
      element.lifetime < 0)
  ) {
    pushIssue(
      issues,
      "mediaElement.lifetime.invalid",
      `${path}.lifetime`,
      `${path}.lifetime must be a non-negative finite number.`,
    );
  }
  return Object.freeze(issues);
}

/** Throw the first structural issue for a media element or its list entry. */
export function assertMediaElementStructure(
  value: unknown,
  path = "mediaElement",
): asserts value is MediaElement {
  const [first] = mediaElementValidationIssues(value, path);
  if (first) {
    throw new Error(first.message);
  }
}

/** Validate every media element in a chart root list. */
export function assertMediaElementListStructure(
  elements: readonly MediaElement[] | null | undefined,
  path = "mediaElementList",
): void {
  if (elements == null) {
    return;
  }
  if (!Array.isArray(elements)) {
    throw new Error(`${path} must be an array.`);
  }
  for (const [index, element] of elements.entries()) {
    assertMediaElementStructure(element, `${path}[${index}]`);
  }
}
