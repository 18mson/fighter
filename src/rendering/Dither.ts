/**
 * Normalized Bayer 4x4 and 8x8 ordered dithering matrices.
 */
// prettier-ignore
export const BAYER_4X4 = new Float32Array([
   0 / 16,  8 / 16,  2 / 16, 10 / 16,
  12 / 16,  4 / 16, 14 / 16,  6 / 16,
   3 / 16, 11 / 16,  1 / 16,  9 / 16,
  15 / 16,  7 / 16, 13 / 16,  5 / 16,
]);

// prettier-ignore
export const BAYER_8X8 = new Float32Array([
   0/64, 32/64,  8/64, 40/64,  2/64, 34/64, 10/64, 42/64,
  48/64, 16/64, 56/64, 24/64, 50/64, 18/64, 58/64, 26/64,
  12/64, 44/64,  4/64, 36/64, 14/64, 46/64,  6/64, 38/64,
  60/64, 28/64, 52/64, 20/64, 62/64, 30/64, 54/64, 22/64,
   3/64, 35/64, 11/64, 43/64,  1/64, 33/64,  9/64, 41/64,
  51/64, 19/64, 59/64, 27/64, 49/64, 17/64, 57/64, 25/64,
  15/64, 47/64,  7/64, 39/64, 13/64, 45/64,  5/64, 37/64,
  63/64, 31/64, 55/64, 23/64, 61/64, 29/64, 53/64, 21/64,
]);

export function bayer4(x: number, y: number): number {
  return BAYER_4X4[((y & 3) << 2) | (x & 3)];
}

export function bayer8(x: number, y: number): number {
  return BAYER_8X8[((y & 7) << 3) | (x & 7)];
}

/**
 * Picks between `a` and `b` using ordered 8x8 Bayer dithering for blend `t` in [0, 1].
 */
export function ditherPick(a: number, b: number, t: number, x: number, y: number): number {
  if (t <= 0) return a;
  if (t >= 1) return b;
  return t > bayer8(x, y) ? b : a;
}

/**
 * Quantizes a [0, 1] scalar into `steps` discrete levels [0, steps - 1].
 */
export function quantize(t: number, steps: number): number {
  if (steps <= 1) return 0;
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.min(steps - 1, Math.floor(clamped * steps));
}

/**
 * Picks a ramp index using Bayer 8x8 dithering across `ramp.length` colors.
 */
export function ditherRamp(ramp: readonly number[], t: number, x: number, y: number): number {
  const n = ramp.length;
  if (n === 0) return 0;
  if (n === 1 || t <= 0) return ramp[0];
  if (t >= 1) return ramp[n - 1];
  const scaled = t * (n - 1);
  const idx = scaled | 0;
  const frac = scaled - idx;
  return frac > bayer8(x, y) ? ramp[Math.min(n - 1, idx + 1)] : ramp[idx];
}

/**
 * Width of the dithered transition window around the midpoint of each color band.
 * Outside the window a band is a single flat color (clean pixel-art look);
 * inside it Bayer dithering blends the two neighbouring colors.
 * 1 = classic full-range dithering, smaller = flatter bands with thinner transitions.
 */
export const DITHER_ZONE = {
  sky: 0.38,
  water: 0.34,
  foam: 0.4,
  shadow: 0.35,
  fog: 0.4,
  light: 0.45,
} as const;

/**
 * Remaps a band fraction in [0, 1] so only a `zone`-wide window around 0.5 stays fractional.
 * Returns exactly 0 or 1 outside of that window (never dithers there).
 */
export function sharpenFrac(frac: number, zone: number): number {
  const f = (frac - 0.5) / zone + 0.5;
  return f <= 0 ? 0 : f >= 1 ? 1 : f;
}

/**
 * Like `ditherRamp`, but bands are flat and Bayer dithering only occurs in a narrow window
 * (`zone`) around the boundary between two ramp colors. Uses the finer 4x4 matrix.
 */
export function ditherRampBanded(
  ramp: readonly number[],
  t: number,
  x: number,
  y: number,
  zone: number = DITHER_ZONE.sky
): number {
  const n = ramp.length;
  if (n === 0) return 0;
  if (n === 1 || t <= 0) return ramp[0];
  if (t >= 1) return ramp[n - 1];
  const scaled = t * (n - 1);
  const idx = scaled | 0;
  const frac = sharpenFrac(scaled - idx, zone);
  return frac > bayer4(x, y) ? ramp[Math.min(n - 1, idx + 1)] : ramp[idx];
}

/** Precomputed reciprocals of DITHER_ZONE for hot loops (multiply instead of divide). */
export const DITHER_INV_ZONE = {
  sky: 1 / DITHER_ZONE.sky,
  water: 1 / DITHER_ZONE.water,
  foam: 1 / DITHER_ZONE.foam,
  shadow: 1 / DITHER_ZONE.shadow,
  fog: 1 / DITHER_ZONE.fog,
  light: 1 / DITHER_ZONE.light,
} as const;

/** `sharpenFrac` taking the reciprocal of the zone width (hot-loop variant). */
export function sharpenFracInv(frac: number, invZone: number): number {
  const f = (frac - 0.5) * invZone + 0.5;
  return f <= 0 ? 0 : f >= 1 ? 1 : f;
}

/** `ditherRampBanded` taking the reciprocal of the zone width (hot-loop variant). */
export function ditherRampBandedInv(
  ramp: readonly number[],
  t: number,
  x: number,
  y: number,
  invZone: number
): number {
  const n = ramp.length;
  if (n === 0) return 0;
  if (n === 1 || t <= 0) return ramp[0];
  if (t >= 1) return ramp[n - 1];
  const scaled = t * (n - 1);
  const idx = scaled | 0;
  const frac = sharpenFracInv(scaled - idx, invZone);
  return frac > bayer4(x, y) ? ramp[Math.min(n - 1, idx + 1)] : ramp[idx];
}
