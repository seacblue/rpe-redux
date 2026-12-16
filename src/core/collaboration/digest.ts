/** SHA-256 helpers shared by room clients and tests. */
const digestCache = new WeakMap<object, string>();

/** SHA-256 as lowercase hex, cached per input byte array identity. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const cached = digestCache.get(bytes);
  if (cached) {
    return cached;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy.buffer);
  const hash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  digestCache.set(bytes, hash);
  return hash;
}

/** Uniform random request ids for asset transfers and room messages. */
export function randomToken(length = 16): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
