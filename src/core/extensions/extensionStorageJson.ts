/**
 * JSON encoding helpers for the owner-scoped Extension storage handle.
 *
 * The host keeps storage as strings. These helpers validate that a package
 * value is plain JSON before serializing it, keep the existing 256 KB bound,
 * and treat unparseable stored text as a missing value rather than a package
 * crash.
 */
import { isPlainJsonValue } from "./plainJsonValue.ts";
import { utf8ByteLength } from "../utils/text.ts";
import { ApiProtocolError } from "../contracts/result.ts";

/** Maximum byte length of one stored Extension value, shared with string writes. */
export const MAX_EXTENSION_STORE_VALUE_BYTES = 256_000;

/** Stable failure codes carried by `ExtensionStorageJsonError`. */
export type ExtensionStorageJsonErrorCode = "storageValueNotJson" | "storageValueTooLarge";

/** A rejected storage JSON value with a stable code for the sandbox bridge. */
export class ExtensionStorageJsonError extends ApiProtocolError {
  readonly code: ExtensionStorageJsonErrorCode;

  /** Build one JSON storage failure. */
  constructor(code: ExtensionStorageJsonErrorCode, message: string) {
    super(code, message);
    this.name = "ExtensionStorageJsonError";
    this.code = code;
  }
}

/**
 * Serialize one JSON value for storage.
 *
 * A non-JSON value throws `storageValueNotJson`; an encoded string over 256 KB
 * throws `storageValueTooLarge` before it reaches the preference store.
 */
export function encodeExtensionStorageJson(value: unknown): string {
  if (!isPlainJsonValue(value)) {
    throw new ExtensionStorageJsonError(
      "storageValueNotJson",
      "Extension storage value must be JSON data",
    );
  }
  const text = JSON.stringify(value);
  if (typeof text !== "string") {
    throw new ExtensionStorageJsonError(
      "storageValueNotJson",
      "Extension storage value must be JSON data",
    );
  }
  if (utf8ByteLength(text) > MAX_EXTENSION_STORE_VALUE_BYTES) {
    throw new ExtensionStorageJsonError(
      "storageValueTooLarge",
      `Extension stored JSON exceeds ${MAX_EXTENSION_STORE_VALUE_BYTES} bytes`,
    );
  }
  return text;
}

/**
 * Parse one stored value, or return null when it is missing or invalid.
 *
 * An oversized value is treated as missing too: the string store refuses such
 * writes, and a preference file edited outside the host must not turn into a
 * multi-megabyte parse on the UI thread.
 */
export function decodeExtensionStorageJson(text: string | null): unknown | null {
  if (typeof text !== "string") {
    return null;
  }
  if (utf8ByteLength(text) > MAX_EXTENSION_STORE_VALUE_BYTES) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
