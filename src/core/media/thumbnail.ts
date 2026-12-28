/** Creates a bounded preview image for documentStore cards without changing source media. */
import { createImageThumbnail } from "../platform/browser/mediaHost.ts";

/** The reserved document store asset name attached to one project's generated cover. */
export const DOCUMENT_THUMBNAIL_ASSET = "__redux/thumbnail.png";

/** The image formats the browser can decode for a documentStore cover. */
const IMAGE_ASSET_PATTERN = /\.(png|jpe?g|webp|gif|bmp|avif|apng)$/i;

/** Generate the small documentStore preview from one image asset. */
export async function generateDocumentThumbnail(bytes: Uint8Array): Promise<Uint8Array | null> {
  return createImageThumbnail(bytes, 480, 270);
}

/** Whether a stored asset can be considered as a fallback cover. */
export function isDocumentImageAsset(name: string): boolean {
  return IMAGE_ASSET_PATTERN.test(name);
}
