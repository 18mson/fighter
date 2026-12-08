import { EMISSIVE_ALPHA } from '../engine/SpriteStack';
import type { SpriteSlice, SpriteStackData } from '../types';
import { CARRIER_GRID, CARRIER_PALETTE, CC, carrierVoxel } from './CarrierModel';
import type { GeneratedSpriteAtlas } from './AircraftSprite';

const { W, H, D, ZC } = CARRIER_GRID;

/**
 * Builds the sprite-stack atlas for the level-7 Carrier boss (Mega-Wing MK-X).
 * 128x128 footprint x 40 layers; emissive voxels (engine glow, warning lights) are stored with alpha 250.
 * Generation evaluates ~650k cells, so call it lazily (first time the boss is drawn), not at startup.
 */
export function createCarrierSpriteAtlas(name = 'boss-carrier-megawing'): GeneratedSpriteAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = W * D;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Failed to create carrier sprite atlas context.');
  const img = ctx.createImageData(canvas.width, canvas.height);
  const d = img.data;

  const rgb = CARRIER_PALETTE.map((c) => {
    const h = c.hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)] as const;
  });

  const slices: SpriteSlice[] = [];
  for (let z = 0; z < D; z++) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const c = carrierVoxel(x, y, z);
        if (c === CC.NONE) continue;
        const [r, g, b] = rgb[c];
        const i = (y * canvas.width + z * W + x) * 4;
        d[i] = r;
        d[i + 1] = g;
        d[i + 2] = b;
        d[i + 3] = CARRIER_PALETTE[c].emissive ? EMISSIVE_ALPHA : 255;
      }
    }
    const frame = { x: z * W, y: 0, width: W, height: H };
    slices.push({ depth: z, offsetX: 0, offsetY: 0, views: [frame, frame, frame, frame] });
  }
  ctx.putImageData(img, 0, 0);

  const stack: SpriteStackData = {
    name,
    sliceWidth: W,
    sliceHeight: H,
    pivotX: W / 2,
    // centre of the hull (nose at Y0, tail at Y0 + LEN) so pitch/yaw rotate about the middle of the ship
    pivotY: CARRIER_GRID.Y0 + CARRIER_GRID.LEN / 2,
    pivotZ: ZC,
    sliceSpacing: 1,
    slices,
  };
  return { canvas, stack };
}
