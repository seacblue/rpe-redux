/**
 * Signal primitives shared by the beat-activation and onset-envelope analyzers.
 *
 * Both timing estimators resample PCM onto their analysis rate and compute
 * spectral flux with an in-place radix-2 Fourier transform. Keeping those two
 * numeric kernels here makes their behavior identical across the old and DBN
 * detector paths.
 */

/** Clamp a numeric option into bounds, falling back for non-finite input. */
export function clampNumber(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(minimum, Math.min(maximum, number)) : fallback;
}

/** Linearly resample mono PCM onto the analysis sample rate. */
export function resampleLinear(
  samples: Float32Array,
  sourceRate: number,
  targetRate: number,
): Float32Array {
  if (!Number.isFinite(sourceRate) || sourceRate <= 0 || sourceRate === targetRate) {
    return samples;
  }
  const length = Math.max(1, Math.round((samples.length * targetRate) / sourceRate));
  const result = new Float32Array(length);
  const step = sourceRate / targetRate;
  for (let index = 0; index < length; index += 1) {
    const position = index * step;
    const floor = Math.floor(position);
    const fraction = position - floor;
    const left = samples[floor] ?? 0;
    const right = samples[floor + 1] ?? left;
    result[index] = left + (right - left) * fraction;
  }
  return result;
}

/** In-place radix-2 FFT on matching real and imaginary coefficient arrays. */
export function fftRadix2(real: Float64Array, imaginary: Float64Array): void {
  const length = real.length;
  for (let index = 1, reverse = 0; index < length; index += 1) {
    let bit = length >> 1;
    for (; reverse & bit; bit >>= 1) {
      reverse ^= bit;
    }
    reverse ^= bit;
    if (index < reverse) {
      [real[index], real[reverse]] = [real[reverse], real[index]];
      [imaginary[index], imaginary[reverse]] = [imaginary[reverse], imaginary[index]];
    }
  }
  for (let size = 2; size <= length; size <<= 1) {
    const angle = (-2 * Math.PI) / size;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const half = size >> 1;
    for (let start = 0; start < length; start += size) {
      let cos = 1;
      let sin = 0;
      for (let offset = 0; offset < half; offset += 1) {
        const target = start + offset;
        const paired = target + half;
        const valueReal = real[paired] * cos - imaginary[paired] * sin;
        const valueImaginary = real[paired] * sin + imaginary[paired] * cos;
        real[paired] = real[target] - valueReal;
        imaginary[paired] = imaginary[target] - valueImaginary;
        real[target] += valueReal;
        imaginary[target] += valueImaginary;
        const nextCos = cos * cosine - sin * sine;
        sin = cos * sine + sin * cosine;
        cos = nextCos;
      }
    }
  }
}
