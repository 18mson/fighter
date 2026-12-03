import type { SpriteSlice, SpriteStackData } from '../types';
import { AIRCRAFT_PALETTE, type AircraftPalette } from './SpritePalette';

// 48x48 footprint x 24 height layers of cubic voxels (was 32x32x20 thin slices).
const SLICE_SIZE = 48;
const SLICE_COUNT = 24;
const CX = 23.5, ZC = 8, Y0 = 5, LEN = 38;
/** Rear canopy hinge in model voxels (f = forward from pivot, z = up from pivot). */
export const CANOPY_HINGE = { f: 1.3, z: 1.2 } as const;

export interface GeneratedSpriteAtlas { canvas: HTMLCanvasElement; stack: SpriteStackData }
export interface RescueJetAtlases { bodyOpen: GeneratedSpriteAtlas; canopyOnly: GeneratedSpriteAtlas }
type Mode = 'closed' | 'open-cavity' | 'canopy-only';

function voxel(x: number, y: number, z: number, p: AircraftPalette, mode: Mode): string | null {
  const u = Math.abs(x - CX), t = (y - Y0) / LEN, v = z - ZC;
  if (t < 0 || t > 1) return null;
  const cdy = (y - (Y0 + LEN * 0.3)) / 5.8, cdu = u / 2.7, cdv = (v - 2.4) / 3.3;
  const cq = cdu * cdu + cdy * cdy + cdv * cdv;
  const canopy = cq <= 1 && v >= 1.2;
  if (mode === 'canopy-only') return canopy ? (v >= 4.2 || cdy < -0.5 ? p.canopyHighlight : cq > 0.78 ? p.canopyDark : p.canopyMain) : null;
  let col: string | null = null;
  // fuselage: elliptical cross-section, pointed nose, tapered tail
  const r = t < 0.34 ? 5.4 * Math.pow(t / 0.34, 0.62) : t < 0.82 ? 5.4 : 5.4 * (1 - ((t - 0.82) / 0.18) * 0.42);
  if (r > 0) {
    const vv = v < 0 ? v / 0.78 : v / 0.95;
    if (u * u + vv * vv <= r * r) col = t < 0.08 ? p.hullDark : v < -2.4 ? p.hullDark : v > 2.6 ? p.hullLight : p.hullMid;
  }
  // side intakes
  if (t >= 0.3 && t < 0.56 && u >= 3.2 && u <= 6.6 && v >= -3 && v <= 0.9) col = t < 0.34 ? p.engineDark : p.hullDark;
  // delta wings with dihedral
  const wu = 5 + (t - 0.35) * (12.5 / 0.37);
  if (t >= 0.35 && u >= 3 && u <= Math.min(17.5, wu) && t <= 0.9 - u * 0.004 && Math.abs(v + 0.6 - u * 0.045) <= 0.95)
    col = u > 15.5 ? p.accentOrange : t > 0.62 && t < 0.69 && u > 6 && u < 14 ? p.accentRed : p.hullMid;
  // tailplanes
  if (t >= 0.8 && t <= 0.97 && u >= 3.5 && u <= 3.5 + (t - 0.78) * 42 && Math.abs(v + 0.3) <= 0.95) col = u > 8 ? p.accentRed : p.hullDark;
  // twin canted fins
  const fv = v - 2.2, fu = u - 4.3 - fv * 0.05;
  if (Math.abs(fu) <= 1 && fv >= 0 && fv <= 10.5 && t >= 0.7 + fv * 0.011 && t <= 0.985 - fv * 0.006) col = fv >= 8.2 ? p.accentRed : p.hullLight;
  // engine nozzles
  if (t >= 0.9 && (u - 2.9) * (u - 2.9) + (v + 0.3) * (v + 0.3) <= 5.8) col = t > 0.985 ? p.engineDark : t > 0.95 ? p.engineRim : p.hullDark;
  // canopy / cockpit cavity
  if (mode === 'open-cavity') {
    if (canopy) return null;
    if (col && cq <= 1.35 && v >= -0.2) col = '#0f172a';
  } else if (canopy) col = v >= 4.2 || cdy < -0.5 ? p.canopyHighlight : cq > 0.78 ? p.canopyDark : p.canopyMain;
  return col;
}

export function createAircraftSpriteAtlas(
  palette: AircraftPalette = AIRCRAFT_PALETTE,
  name = 'fighter-v2',
  cockpitMode: Mode = 'closed'
): GeneratedSpriteAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = SLICE_SIZE * SLICE_COUNT; canvas.height = SLICE_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Failed to create aircraft sprite atlas context.');
  const img = ctx.createImageData(canvas.width, canvas.height), d = img.data;
  const cache = new Map<string, number[]>();
  const slices: SpriteSlice[] = [];
  for (let z = 0; z < SLICE_COUNT; z++) {
    for (let y = 0; y < SLICE_SIZE; y++) for (let x = 0; x < SLICE_SIZE; x++) {
      const c = voxel(x, y, z, palette, cockpitMode); if (!c) continue;
      let rgb = cache.get(c);
      if (!rgb) { const h = c.replace('#', ''); rgb = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; cache.set(c, rgb); }
      const i = (y * canvas.width + z * SLICE_SIZE + x) * 4;
      d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255;
    }
    const frame = { x: z * SLICE_SIZE, y: 0, width: SLICE_SIZE, height: SLICE_SIZE };
    slices.push({ depth: z, offsetX: 0, offsetY: 0, views: [frame, frame, frame, frame] });
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, stack: { name, sliceWidth: SLICE_SIZE, sliceHeight: SLICE_SIZE, pivotX: SLICE_SIZE / 2, pivotY: SLICE_SIZE / 2, pivotZ: ZC, sliceSpacing: 1, slices } };
}

export function createRescueJetAtlases(palette: AircraftPalette = AIRCRAFT_PALETTE): RescueJetAtlases {
  return {
    bodyOpen: createAircraftSpriteAtlas(palette, 'fighter-open', 'open-cavity'),
    canopyOnly: createAircraftSpriteAtlas(palette, 'fighter-canopy', 'canopy-only'),
  };
}
