import type { SpriteSlice } from '../types';
import type { GeneratedSpriteAtlas } from './AircraftSprite';

const S = 16, NZ = 21;
export type PilotPose = 'standing' | 'seated';
const SUIT = '#596b22', SUIT_D = '#394719', SUIT_L = '#788638';
const DARK = '#252b28', HELM = '#3f7d24', HELM_L = '#65a832', VISOR = '#172f35', PACK = '#34402b';

function head(u: number, w: number, z: number, hc: number): string | null {
  const hz = z - hc;
  if (u * u + w * w + hz * hz > 8.6) return null;
  if (w < -1.5 && Math.abs(u) <= 2 && hz >= -0.5 && hz <= 1.5) return VISOR;
  if (Math.abs(u) > 2 && hz > -0.5) return HELM_L;
  if (w < -1.6 && hz < -0.5) return DARK;
  return HELM;
}

function pv(x: number, y: number, z: number, pose: PilotPose): string | null {
  const u = x - 7.5, w = y - 7.5, au = Math.abs(u), aw = Math.abs(w); // w < 0 = front
  if (pose === 'standing') {
    if (z <= 6 && au >= 0.5 && au <= 2.5 && aw <= 1.4) return z <= 1 ? DARK : z <= 3 ? SUIT_D : (z === 6 ? SUIT_L : SUIT);
    if (z >= 7 && z <= 13 && au <= 3 && aw <= 2.2) {
      if (z === 7) return DARK;
      if (au >= 1 && au <= 1.9 && w < -1.8) return DARK;
      if (au >= 1.5 && au <= 2.3 && w > 1.4) return DARK;
      if (z === 9 && w > 1.2) return SUIT_L;
      return z <= 9 ? SUIT_D : SUIT;
    }
    if (z >= 8 && z <= 13 && au <= 2.4 && w >= 2.2 && w <= 3.8) return PACK;
    // Arms are lifted toward the parachute risers rather than hanging at the pilot's sides.
    if (z >= 11 && z <= 20) {
      const ax = 3.6 + (z - 11) * 0.48;
      if (au >= ax - 0.45 && au <= ax + 0.9 && aw <= 1.25) {
        if (z >= 18) return DARK;
        return z === 12 || z === 13 ? SUIT_L : SUIT;
      }
    }
    if (z === 14 && au <= 1 && aw <= 1) return SUIT_L;
    return head(u, w, z, 17);
  }
  if (z >= 1 && z <= 2 && au >= 0.5 && au <= 2.5 && w >= -5.5 && w <= 0) return SUIT;
  if (z <= 2 && au >= 0.5 && au <= 2.5 && w >= -6.5 && w < -5) return z <= 1 ? DARK : SUIT_D;
  if (z >= 3 && z <= 9 && au <= 3 && aw <= 2.2) {
    if (au >= 1 && au <= 1.9 && w < -1.8) return DARK;
    if (au >= 1.5 && au <= 2.3 && w > 1.4) return DARK;
    return z <= 4 ? SUIT_D : z === 9 ? SUIT_L : SUIT;
  }
  if (z >= 4 && z <= 9 && au <= 2.4 && w >= 2.2 && w <= 3.8) return PACK;
  if (z >= 5 && z <= 6 && au >= 3 && au <= 4.2 && w >= -3.5 && w <= 0) return w < -2.5 ? DARK : SUIT_L;
  return head(u, w, z, 12);
}

export function createPilotAtlas(pose: PilotPose): GeneratedSpriteAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = S * NZ; canvas.height = S;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Pilot atlas context unavailable');
  const img = ctx.createImageData(canvas.width, canvas.height), d = img.data, slices: SpriteSlice[] = [];
  for (let z = 0; z < NZ; z++) {
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const c = pv(x, y, z, pose); if (!c) continue;
      const i = (y * canvas.width + z * S + x) * 4, n = parseInt(c.slice(1), 16);
      d[i] = n >> 16; d[i + 1] = (n >> 8) & 255; d[i + 2] = n & 255; d[i + 3] = 255;
    }
    const frame = { x: z * S, y: 0, width: S, height: S };
    slices.push({ depth: z, offsetX: 0, offsetY: 0, views: [frame, frame, frame, frame] });
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, stack: { name: `pilot-${pose}`, sliceWidth: S, sliceHeight: S, pivotX: S / 2, pivotY: S / 2, pivotZ: pose === 'standing' ? 6 : 3, sliceSpacing: 1, slices } };
}
