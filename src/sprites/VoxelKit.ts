import { EMISSIVE_ALPHA } from '../engine/SpriteStack';
import type { SpriteSlice } from '../types';
import type { GeneratedSpriteAtlas } from './AircraftSprite';

/**
 * Small toolkit for authoring articulated voxel parts procedurally.
 *
 * Model frame (identical to the jet / Iron Man): X = right, F = forward (head
 * direction), Z = up (the BACK side of a body in flight). Every part is baked
 * into a 64 x 64 x 24 grid so all parts share the same voxel size.
 *
 * NOTE: IronManSprite.ts still carries its own private copy of these helpers;
 * new models should use this file.
 */

export const VOXEL_GRID = 64;
export const VOXEL_LAYERS = 24;
export const VOXEL_PIVOT_Z = 12;

export type Shape = (X: number, F: number, Z: number) => string | null;

export function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(a + 1013, 73856093) ^ Math.imul(b + 2027, 19349663) ^ Math.imul(c + 3041, 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export interface VoxelAtlasOptions {
  /** Colors (#rrggbb) that are written with the emissive alpha, so they ignore scene lighting. */
  emissive?: ReadonlySet<string>;
}

export function makeVoxelAtlas(name: string, shape: Shape, opts: VoxelAtlasOptions = {}): GeneratedSpriteAtlas {
  const S = VOXEL_GRID;
  const NZ = VOXEL_LAYERS;
  const canvas = document.createElement('canvas');
  canvas.width = S * NZ;
  canvas.height = S;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error(`Voxel atlas context unavailable (${name})`);
  const img = ctx.createImageData(canvas.width, canvas.height);
  const d = img.data;
  const slices: SpriteSlice[] = [];
  for (let iz = 0; iz < NZ; iz++) {
    const Z = iz - VOXEL_PIVOT_Z;
    for (let iy = 0; iy < S; iy++) {
      const F = -(iy - S / 2 + 0.5);
      for (let ix = 0; ix < S; ix++) {
        const X = ix - S / 2 + 0.5;
        const c = shape(X, F, Z);
        if (!c) continue;
        const i = (iy * canvas.width + iz * S + ix) * 4;
        const n = parseInt(c.slice(1), 16);
        d[i] = n >> 16;
        d[i + 1] = (n >> 8) & 255;
        d[i + 2] = n & 255;
        d[i + 3] = opts.emissive?.has(c) ? EMISSIVE_ALPHA : 255;
      }
    }
    const frame = { x: iz * S, y: 0, width: S, height: S };
    slices.push({ depth: iz, offsetX: 0, offsetY: 0, views: [frame, frame, frame, frame] });
  }
  ctx.putImageData(img, 0, 0);
  return {
    canvas,
    stack: { name, sliceWidth: S, sliceHeight: S, pivotX: S / 2, pivotY: S / 2, pivotZ: VOXEL_PIVOT_Z, sliceSpacing: 1, slices },
  };
}

type Prim = (X: number, F: number, Z: number) => string | null;
type Col = string | Shape;

/** Painter-style sculpt helper: later primitives override earlier ones. `mirror` folds X so one call builds both sides. */
export class Sculpt {
  private readonly prims: Prim[] = [];

  add(p: Prim): this {
    this.prims.push(p);
    return this;
  }

  ell(cx: number, cf: number, cz: number, rx: number, rf: number, rz: number, col: Col, mirror = false): this {
    return this.add((X, F, Z) => {
      const x = mirror ? Math.abs(X) : X;
      const a = (x - cx) / rx, b = (F - cf) / rf, c = (Z - cz) / rz;
      if (a * a + b * b + c * c > 1) return null;
      return typeof col === 'string' ? col : col(X, F, Z);
    });
  }

  box(x0: number, x1: number, f0: number, f1: number, z0: number, z1: number, col: Col, mirror = false): this {
    return this.add((X, F, Z) => {
      const x = mirror ? Math.abs(X) : X;
      if (x < x0 || x > x1 || F < f0 || F > f1 || Z < z0 || Z > z1) return null;
      return typeof col === 'string' ? col : col(X, F, Z);
    });
  }

  /** Cylinder along F, centred at (cx, cz). */
  cylF(cx: number, cz: number, r: number, f0: number, f1: number, col: Col, mirror = false): this {
    return this.add((X, F, Z) => {
      const x = mirror ? Math.abs(X) : X;
      if (F < f0 || F > f1) return null;
      if ((x - cx) * (x - cx) + (Z - cz) * (Z - cz) > r * r) return null;
      return typeof col === 'string' ? col : col(X, F, Z);
    });
  }

  /** Cylinder along Z, centred at (cx, cf). */
  cylZ(cx: number, cf: number, r: number, z0: number, z1: number, col: Col, mirror = false): this {
    return this.add((X, F, Z) => {
      const x = mirror ? Math.abs(X) : X;
      if (Z < z0 || Z > z1) return null;
      if ((x - cx) * (x - cx) + (F - cf) * (F - cf) > r * r) return null;
      return typeof col === 'string' ? col : col(X, F, Z);
    });
  }

  /** Cylinder along X, centred at (cf, cz); x0..x1 are |X| bounds when mirror is true. */
  cylX(cf: number, cz: number, r: number, x0: number, x1: number, col: Col, mirror = false): this {
    return this.add((X, F, Z) => {
      const x = mirror ? Math.abs(X) : X;
      if (x < x0 || x > x1) return null;
      if ((F - cf) * (F - cf) + (Z - cz) * (Z - cz) > r * r) return null;
      return typeof col === 'string' ? col : col(X, F, Z);
    });
  }

  shape(): Shape {
    const prims = this.prims;
    return (X, F, Z) => {
      let out: string | null = null;
      for (let i = 0; i < prims.length; i++) {
        const c = prims[i](X, F, Z);
        if (c) out = c;
      }
      return out;
    };
  }
}
