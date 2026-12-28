/**
 * The shared PNG header policy: valid IHDR dimensions, strict header rejection,
 * and bounded image sizes used by every skin and extension asset caller.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_PNG_LIMITS,
  PngValidationError,
  readPngDimensions,
  validatePngDimensions,
} from "../../core/media/png.ts";

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** A minimal header-valid PNG prefix at the requested dimensions. */
function png(width, height) {
  const bytes = new Uint8Array(33);
  bytes.set(PNG_SIGNATURE, 0);
  bytes.set([0, 0, 0, 13], 8);
  bytes.set([73, 72, 68, 82], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

test("shared PNG header reader accepts valid IHDR dimensions", () => {
  assert.deepEqual(readPngDimensions(png(64, 32)), { width: 64, height: 32 });
  assert.deepEqual(validatePngDimensions(png(64, 32)), {
    width: 64,
    height: 32,
  });
});

test("PNG validation rejects truncated headers, a bad signature, or a missing IHDR", () => {
  const valid = png(8, 8);
  for (const candidate of [
    valid.slice(0, 24),
    new Uint8Array(),
    new Uint8Array(valid).fill(0),
    (() => {
      const noIhdr = new Uint8Array(valid);
      noIhdr.set([0, 0, 0, 0], 12);
      return noIhdr;
    })(),
    png(0, 8),
    png(8, 0),
  ]) {
    assert.equal(readPngDimensions(candidate), null);
    assert.throws(
      () => validatePngDimensions(candidate),
      (error) => error instanceof PngValidationError && error.code === "invalidImage",
    );
  }
});

test("PNG validation rejects both edge and total-pixel overflows", () => {
  for (const [width, height] of [
    [DEFAULT_PNG_LIMITS.maxWidth + 1, 1],
    [1, DEFAULT_PNG_LIMITS.maxHeight + 1],
    [DEFAULT_PNG_LIMITS.maxWidth, DEFAULT_PNG_LIMITS.maxHeight + 1],
  ]) {
    assert.throws(
      () => validatePngDimensions(png(width, height)),
      (error) =>
        error instanceof PngValidationError &&
        error.code === "dimensionsTooLarge" &&
        error.width === width &&
        error.height === height,
    );
  }
  const wide = Math.floor(Math.sqrt(DEFAULT_PNG_LIMITS.maxPixels)) + 1;
  assert.throws(
    () => validatePngDimensions(png(wide, wide)),
    (error) => error instanceof PngValidationError && error.code === "dimensionsTooLarge",
  );
  assert.deepEqual(
    validatePngDimensions(png(11, 10), {
      maxWidth: 11,
      maxHeight: 10,
      maxPixels: 110,
    }),
    { width: 11, height: 10 },
  );
});
