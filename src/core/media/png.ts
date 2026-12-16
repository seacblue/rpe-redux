/**
 * Shared PNG header validation for skins, assets, and image metadata.
 *
 * Every caller reads the same signature and IHDR dimensions here. Callers
 * choose whether a missing header is a rejected input or absent metadata, and
 * map a failed validation to the diagnostic their surface owns.
 */

/** Intrinsic width and height read from one PNG IHDR chunk. */
export interface PngDimensions {
  readonly width: number;
  readonly height: number;
}

/** Upper bounds applied when a PNG enters a bounded product surface. */
export interface PngLimits {
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly maxPixels: number;
}

/** Default limits for note-skin and Phira package images. */
export const DEFAULT_PNG_LIMITS: PngLimits = Object.freeze({
  maxWidth: 4096,
  maxHeight: 4096,
  maxPixels: 16 * 1024 * 1024,
});

/** The two failures a caller can translate into its own user-facing message. */
export type PngValidationErrorCode = "invalidImage" | "dimensionsTooLarge";

/** A PNG validation failure with the rejected dimensions when they were readable. */
export class PngValidationError extends Error {
  readonly code: PngValidationErrorCode;
  readonly width?: number;
  readonly height?: number;

  /**
   * Create one validation error.
   *
   * `width` and `height` are present only when the header was valid and the
   * dimensions exceeded the caller's limits.
   */
  constructor(code: PngValidationErrorCode, width?: number, height?: number) {
    super(
      code === "invalidImage"
        ? "The image is not a valid PNG."
        : `PNG dimensions ${width}x${height} exceed the allowed limit.`,
    );
    this.name = "PngValidationError";
    this.code = code;
    this.width = width;
    this.height = height;
  }
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

/**
 * Read PNG dimensions from a complete 33-byte signature and IHDR prefix.
 *
 * Returns null for bytes that are not a PNG or lack the initial IHDR chunk.
 * No size cap is applied; callers that accept untrusted packages use
 * `validatePngDimensions` instead.
 */
export function readPngDimensions(bytes: Uint8Array): PngDimensions | null {
  if (
    bytes.length < 33 ||
    !PNG_SIGNATURE.every((value, index) => bytes[index] === value) ||
    String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR"
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width && height ? { width, height } : null;
}

/**
 * Validate one PNG header against the shared signature and bounded dimensions.
 *
 * Throws `PngValidationError` when the bytes are not a valid PNG or exceed the
 * limits, so package validators, upload handlers, and tests share one policy.
 */
export function validatePngDimensions(
  bytes: Uint8Array,
  limits: PngLimits = DEFAULT_PNG_LIMITS,
): PngDimensions {
  const dimensions = readPngDimensions(bytes);
  if (!dimensions) {
    throw new PngValidationError("invalidImage");
  }
  const { width, height } = dimensions;
  if (width > limits.maxWidth || height > limits.maxHeight || width * height > limits.maxPixels) {
    throw new PngValidationError("dimensionsTooLarge", width, height);
  }
  return dimensions;
}
