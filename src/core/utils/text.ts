/** Decode chart text as UTF-8, falling back to GB18030 for existing chart files. */
export function decodeChartText(bytes: AllowSharedBufferSource): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030").decode(bytes);
  }
}

/** UTF-8 byte length of one JavaScript string, for byte-bounded text limits. */
export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}
