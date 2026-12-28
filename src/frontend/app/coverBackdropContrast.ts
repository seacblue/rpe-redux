/** Computes a brightened average edge color for the editor chrome. */

/** One averaged sRGB sample from the visible cover crop. */
export interface BackdropSampleColor {
  red: number;
  green: number;
  blue: number;
}

/** Convert an sRGB triplet into HSL while retaining its original hue and saturation. */
function rgbToHsl(red: number, green: number, blue: number): [number, number, number] {
  const r = Math.max(0, Math.min(255, red)) / 255;
  const g = Math.max(0, Math.min(255, green)) / 255;
  const b = Math.max(0, Math.min(255, blue)) / 255;
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  const lightness = (maximum + minimum) / 2;
  const delta = maximum - minimum;
  if (delta === 0) {
    return [0, 0, lightness];
  }
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  const hue =
    maximum === r
      ? ((g - b) / delta) % 6
      : maximum === g
        ? (b - r) / delta + 2
        : (r - g) / delta + 4;
  return [((hue * 60 + 360) % 360) / 360, saturation, lightness];
}

/** Brighten an averaged backdrop color without changing its hue or saturation. */
export function brightenedBackdropEdgeColor(red: number, green: number, blue: number): string {
  const [hue, saturation, lightness] = rgbToHsl(red, green, blue);
  const brightenedLightness = Math.min(0.88, Math.max(lightness + 0.16, lightness * 1.35));
  return `hsl(${Math.round(hue * 360) % 360} ${Math.round(saturation * 100)}% ${Math.round(
    brightenedLightness * 100,
  )}% / 0.72)`;
}

/** Sample the four edge bands of a cover-cropped image, where shell seams sit. */
export function sampleCoverChromeColor(
  image: HTMLImageElement,
  brightness: number,
  targetAspect: number,
): BackdropSampleColor {
  const canvas = document.createElement("canvas");
  canvas.width = 24;
  canvas.height = 24;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
    return { red: 128, green: 128, blue: 128 };
  }
  const imageAspect = image.naturalWidth / image.naturalHeight;
  const aspect = Number.isFinite(targetAspect) && targetAspect > 0 ? targetAspect : 1;
  const sourceWidth = imageAspect > aspect ? image.naturalHeight * aspect : image.naturalWidth;
  const sourceHeight = imageAspect > aspect ? image.naturalHeight : image.naturalWidth / aspect;
  const sourceLeft = (image.naturalWidth - sourceWidth) / 2;
  const sourceTop = (image.naturalHeight - sourceHeight) / 2;
  context.drawImage(
    image,
    sourceLeft,
    sourceTop,
    sourceWidth,
    sourceHeight,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const band = Math.max(1, Math.round(canvas.width * 0.08));
  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const nearEdge =
        x < band || x >= canvas.width - band || y < band || y >= canvas.height - band;
      if (!nearEdge) {
        continue;
      }
      const index = (y * canvas.width + x) * 4;
      if (pixels[index + 3] === 0) {
        continue;
      }
      red += Math.max(0, Math.min(255, pixels[index] * brightness));
      green += Math.max(0, Math.min(255, pixels[index + 1] * brightness));
      blue += Math.max(0, Math.min(255, pixels[index + 2] * brightness));
      count++;
    }
  }
  return count
    ? { red: red / count, green: green / count, blue: blue / count }
    : { red: 128, green: 128, blue: 128 };
}
