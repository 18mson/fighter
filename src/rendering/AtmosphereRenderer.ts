import { clamp } from '../utils/MathUtils';
import type { AtmospherePreset } from './LightingConfig';

/**
 * Computes distance fog blend factor in [0, 0.85] for a given camera depth.
 */
export function computeFogFactor(depth: number, preset: AtmospherePreset): number {
  if (depth <= preset.fogStart) return 0;
  const t = (depth - preset.fogStart) / Math.max(1, preset.fogEnd - preset.fogStart);
  return clamp(t * 0.85, 0, 0.85);
}

const fogColorCache = new Map<number, string>();

/**
 * Blends an RGB triplet toward the active atmosphere fog color with 16-step
 * quantization caching to avoid per-frame string allocations.
 */
export function blendRgbWithFog(
  r: number,
  g: number,
  b: number,
  fogFactor: number,
  fogRgb: readonly [number, number, number]
): string {
  const step = Math.round(fogFactor * 16);
  const qFog = step / 16;
  const key =
    ((r >> 2) << 24) |
    ((g >> 2) << 18) |
    ((b >> 2) << 12) |
    ((fogRgb[0] >> 4) << 8) |
    ((fogRgb[1] >> 4) << 4) |
    step;
  const cached = fogColorCache.get(key);
  if (cached !== undefined) return cached;

  const inv = 1 - qFog;
  const rr = Math.round(r * inv + fogRgb[0] * qFog);
  const gg = Math.round(g * inv + fogRgb[1] * qFog);
  const bb = Math.round(b * inv + fogRgb[2] * qFog);
  const res = `rgb(${rr},${gg},${bb})`;
  if (fogColorCache.size > 4096) fogColorCache.clear();
  fogColorCache.set(key, res);
  return res;
}

/**
 * Renders subtle screen-space cloud fog washout when the camera flies inside a cloud.
 */
export function renderCloudFogOverlay(
  ctx: CanvasRenderingContext2D,
  immersion: number,
  preset: AtmospherePreset,
  width: number,
  height: number
): void {
  if (immersion <= 0.01) return;
  const alpha = clamp(immersion * 0.58, 0, 0.58);
  const [r, g, b] = preset.fogRgb;
  ctx.save();
  ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}
