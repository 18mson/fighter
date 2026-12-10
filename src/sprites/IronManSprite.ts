import type { SpriteSlice } from '../types';
import type { GeneratedSpriteAtlas } from './AircraftSprite';

/**
 * Articulated voxel model of the final boss ("Iron Man" placeholder, see plan section 2.6).
 *
 * Model frame (same as the jet): X = right, F = forward (head direction in flight), Z = up (the BACK side in flight).
 * The suit flies belly-down like a superhero: chest/face are on -Z, backpack + missile pods on +Z.
 * Every atlas uses the same 64-wide grid, so all parts render with the same voxel size.
 */

export const IM_S = 64;
export const IM_NZ = 24;
const PIVOT_Z = 12;

// Joint layout in the BODY frame (voxel units), shared with IronManRig.
export const IM_JOINTS = {
  shoulderX: 9.8,
  shoulderF: 7.6,
  shoulderZ: 0,
  armLength: 22,
  armSplay: 0.16, // outward lean baked into the arm atlas (x per unit f)
  upperArmLength: 11,
  forearmLength: 11.4,
  hipX: 3.1,
  hipF: -11,
  hipZ: 0.2,
  thighLength: 8.6,
  shinLength: 10.4,
  footX: 3.05,
  footF: -30.2,
  footZ: 0.2,
  reactorF: 4.6,
  reactorZ: -5.4,
  tubes: [
    { x: -6, f: -0.5 }, { x: 6, f: -0.5 },
    { x: -6, f: 2.7 }, { x: 6, f: 2.7 },
    { x: -6, f: 5.9 }, { x: 6, f: 5.9 },
  ],
  packTopZ: 7.8,
} as const;

const DARK = '#353b4d';
const DARK_D = '#14161f';
const DARK_L = '#586279';
const SILVER = '#c4cad8';
const SILVER_D = '#838ca6';
const METAL = '#3a3f4f';
const METAL_D = '#12141b';
const GLOW = '#c7f0ff';
const GLOW_B = '#38bdf8';
const GLOW_D = '#1e6fe0';
const SPARK = '#4cc9ff';

type Shape = (X: number, F: number, Z: number) => string | null;

function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(a + 1013, 73856093) ^ Math.imul(b + 2027, 19349663) ^ Math.imul(c + 3041, 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function makeAtlas(name: string, shape: Shape): GeneratedSpriteAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = IM_S * IM_NZ;
  canvas.height = IM_S;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('IronMan atlas context unavailable');
  const img = ctx.createImageData(canvas.width, canvas.height);
  const d = img.data;
  const slices: SpriteSlice[] = [];
  for (let iz = 0; iz < IM_NZ; iz++) {
    const Z = iz - PIVOT_Z;
    for (let iy = 0; iy < IM_S; iy++) {
      const F = -(iy - IM_S / 2 + 0.5);
      for (let ix = 0; ix < IM_S; ix++) {
        const X = ix - IM_S / 2 + 0.5;
        const c = shape(X, F, Z);
        if (!c) continue;
        const i = (iy * canvas.width + iz * IM_S + ix) * 4;
        const n = parseInt(c.slice(1), 16);
        d[i] = n >> 16;
        d[i + 1] = (n >> 8) & 255;
        d[i + 2] = n & 255;
        d[i + 3] = 255;
      }
    }
    const frame = { x: iz * IM_S, y: 0, width: IM_S, height: IM_S };
    slices.push({ depth: iz, offsetX: 0, offsetY: 0, views: [frame, frame, frame, frame] });
  }
  ctx.putImageData(img, 0, 0);
  return {
    canvas,
    stack: { name, sliceWidth: IM_S, sliceHeight: IM_S, pivotX: IM_S / 2, pivotY: IM_S / 2, pivotZ: PIVOT_Z, sliceSpacing: 1, slices },
  };
}

/** Painter-style sculpt helper: later primitives override earlier ones. */
class Sculpt {
  private readonly prims: Array<(X: number, F: number, Z: number) => string | null> = [];
  add(p: (X: number, F: number, Z: number) => string | null): this { this.prims.push(p); return this; }
  ell(cx: number, cf: number, cz: number, rx: number, rf: number, rz: number, col: string | Shape, mirror = false): this {
    return this.add((X, F, Z) => {
      const x = mirror ? Math.abs(X) : X;
      const a = (x - cx) / rx, b = (F - cf) / rf, c = (Z - cz) / rz;
      if (a * a + b * b + c * c > 1) return null;
      return typeof col === 'string' ? col : col(X, F, Z);
    });
  }
  box(x0: number, x1: number, f0: number, f1: number, z0: number, z1: number, col: string | Shape, mirror = false): this {
    return this.add((X, F, Z) => {
      const x = mirror ? Math.abs(X) : X;
      if (x < x0 || x > x1 || F < f0 || F > f1 || Z < z0 || Z > z1) return null;
      return typeof col === 'string' ? col : col(X, F, Z);
    });
  }
  /** Cylinder along F, centred at (cx, cz). */
  cylF(cx: number, cz: number, r: number, f0: number, f1: number, col: string | Shape, mirror = false): this {
    return this.add((X, F, Z) => {
      const x = mirror ? Math.abs(X) : X;
      if (F < f0 || F > f1) return null;
      if ((x - cx) * (x - cx) + (Z - cz) * (Z - cz) > r * r) return null;
      return typeof col === 'string' ? col : col(X, F, Z);
    });
  }
  /** Cylinder along Z, centred at (cx, cf). */
  cylZ(cx: number, cf: number, r: number, z0: number, z1: number, col: string | Shape, mirror = false): this {
    return this.add((X, F, Z) => {
      const x = mirror ? Math.abs(X) : X;
      if (Z < z0 || Z > z1) return null;
      if ((x - cx) * (x - cx) + (F - cf) * (F - cf) > r * r) return null;
      return typeof col === 'string' ? col : col(X, F, Z);
    });
  }
  /** Cylinder along X, centred at (cf, cz); x0..x1 are |X| bounds when mirror is true. */
  cylX(cf: number, cz: number, r: number, x0: number, x1: number, col: string | Shape, mirror = false): this {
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

/** armor 0 = intact, 1 = plates missing, 2 = heavily damaged with glowing cracks. */
function damaged(armor: number, base: string, X: number, F: number, Z: number): string {
  if (armor <= 0) return base;
  const h = hash3(Math.floor(X * 1.3), Math.floor(F * 1.3), Math.floor(Z * 1.3));
  if (armor === 1) return h < 0.22 ? METAL : base;
  if (h < 0.18) return SPARK;
  if (h < 0.4) return METAL_D;
  return base;
}

// ───────────────────────────── body: torso, head, legs ─────────────────────────────

export function createIronManBodyAtlas(armor: number): GeneratedSpriteAtlas {
  const dm = (c: string): Shape => (X, F, Z) => damaged(armor, c, X, F, Z);
  const s = new Sculpt();
  // pelvis + belt
  s.ell(0, -11, 0, 5.9, 3.4, 4.5, dm(DARK_D));
  s.box(-5.6, 5.6, -9.6, -8.4, -4, 4, SILVER_D);
  // waist
  s.box(-4.4, 4.4, -8.4, -2.6, -3.4, 3.4, dm(DARK));
  // Legs are separate articulated segments now (see thigh/shin atlases below).
  // chest: dark shell, silver breastplate on the belly side
  s.ell(0, 4, 0, 9, 7.8, 5.3, (X, F, Z) => {
    if (Z < -3.6 && Math.abs(X) < 6.8 && F < 9.2 && F > -1.5) return damaged(armor, SILVER_D, X, F, Z);
    return damaged(armor, DARK, X, F, Z);
  });
  // abdomen plates
  s.box(-3.8, 3.8, -2.6, 0.2, -5.6, -4.4, dm(SILVER));
  s.box(-0.5, 0.5, -2.6, 0.2, -5.9, -4.4, DARK_D);
  // glowing plus emblem on the chest (belly side)
  s.box(-3.4, 3.4, 2, 8.8, -5.9, -5.0, DARK_D);
  s.box(-0.9, 0.9, 3, 7.8, -6.5, -5.0, GLOW);
  s.box(-2.3, 2.3, 4.6, 6.2, -6.5, -5.0, GLOW);
  // round reactor on the back, between the missile pods
  s.cylZ(0, 5.4, 3.6, 3.9, 5.5, SILVER_D);
  s.cylZ(0, 5.4, 2.5, 4.2, 6.0, DARK_D);
  s.cylZ(0, 5.4, 1.6, 4.4, 6.4, GLOW);
  // trapezius + broad shoulders with silver caps and a blue light
  s.box(-8.6, 8.6, 9, 11, -3, 3, dm(DARK), false);
  s.ell(IM_JOINTS.shoulderX, IM_JOINTS.shoulderF + 0.4, 0, 4.3, 4.1, 4.1, dm(DARK), true);
  s.ell(IM_JOINTS.shoulderX, IM_JOINTS.shoulderF + 0.6, 2.7, 3.7, 3.5, 1.8, SILVER_D, true);
  s.cylZ(IM_JOINTS.shoulderX, IM_JOINTS.shoulderF + 1.2, 0.8, 4.2, 4.9, GLOW_B, true);
  // neck + helmet
  s.cylF(0, 0, 2.3, 10.5, 13.4, METAL_D);
  s.ell(0, 16.4, 0, 4.2, 5, 4.6, dm(DARK));
  // silver face mask (belly side), dark visor band, glowing eyes, chin
  s.ell(0, 16.2, -1.6, 3.5, 4.4, 3.6, (_X, _F, Z) => (Z < -2.4 ? SILVER : null));
  s.box(-3.4, 3.4, 17, 18.9, -5.4, -3.2, DARK_D);
  s.box(0.8, 3.1, 17.5, 18.5, -5.7, -4.3, GLOW_B, true);
  s.box(-1.7, 1.7, 12.6, 14.6, -4.8, -3, SILVER_D);
  // ear discs with blue core
  s.cylX(16.2, 0.2, 2.1, 3.9, 5.5, SILVER_D, true);
  s.cylX(16.2, 0.2, 1.1, 5.3, 6, GLOW_B, true);
  // silver stripe over the back of the helmet
  s.box(-0.9, 0.9, 13, 20.8, 3.9, 5, SILVER);
  return makeAtlas(`ironman-body-${armor}`, s.shape());
}

// ───────────────────────────── backpack with 6 missile tubes ─────────────────────────────

/** open: 0 = closed lids, 0.5 = lids lifting, 1 = fully open with missile noses visible. */
export function createIronManPackAtlas(open: 0 | 1 | 2): GeneratedSpriteAtlas {
  const s = new Sculpt();
  // two missile pods flanking the back reactor, 3 tubes each
  s.box(4.3, 8.2, -2.6, 8.4, 3.4, 7.6, METAL, true);
  s.box(4.3, 8.2, -2.6, 8.4, 7.0, 7.6, METAL_D, true);
  s.box(4.3, 8.2, -2.6, -1.8, 3.4, 7.6, SILVER_D, true);
  for (const t of IM_JOINTS.tubes) {
    const sx = t.x < 0 ? -1 : 1;
    s.cylZ(t.x, t.f, 1.25, 6.8, 7.9, open === 0 ? METAL_D : '#05070b');
    if (open === 0) {
      s.cylZ(t.x, t.f, 1.5, 7.4, 8.2, SILVER_D);
    } else {
      s.box(t.x + sx * 1.3, t.x + sx * 1.9, t.f - 1.5, t.f + 1.5, 7.6, open === 2 ? 11 : 9.6, SILVER_D);
      s.cylZ(t.x, t.f, 0.95, 7.2, open === 2 ? 9.6 : 8.6, '#e2e8f0');
      s.cylZ(t.x, t.f, 0.5, open === 2 ? 9.6 : 8.6, open === 2 ? 10.8 : 9.4, GLOW_B);
    }
  }
  return makeAtlas(`ironman-pack-${open}`, s.shape());
}

// ───────────────────────────── arms ─────────────────────────────

function armColor(t: number, perp: number, zSign: number): string | null {
  if (t < 0 || t > 22.4) return null;
  let r: number;
  let col: string;
  if (t < 8) { r = 2.6; col = zSign > 0.4 ? DARK_L : DARK; }
  else if (t < 9.6) { r = 3.0; col = SILVER_D; }
  else if (t < 13) { r = 2.4; col = DARK; }
  else if (t < 18) { r = 2.8; col = t > 15.4 && t < 16.2 ? GLOW_B : zSign > 0.4 ? SILVER : SILVER_D; }
  else if (t < 20.4) { r = 2.4; col = DARK_D; }
  else { r = 1.8; col = t > 21 ? GLOW : GLOW_B; }
  return perp <= r ? col : null;
}

/** variant 'fwd': arm along +F with a slight outward splay. 'out': arm along the lateral axis (T-pose). side -1 = left, +1 = right. */
export function createIronManArmAtlas(variant: 'fwd' | 'out', side: -1 | 1): GeneratedSpriteAtlas {
  const shape: Shape = (X, F, Z) => {
    if (variant === 'fwd') return armColor(F, Math.hypot(X - side * IM_JOINTS.armSplay * F, Z), Z > 0 ? 1 : 0);
    return armColor(side * X, Math.hypot(F, Z), Z > 0 ? 1 : 0);
  };
  return makeAtlas(`ironman-arm-${variant}-${side}`, shape);
}

/**
 * Two-segment arm pieces along +F from their joint origin (shoulder for the
 * upper arm, elbow for the forearm), sliced from the same armColor profile as
 * the one-piece arm so the elbow seam matches the original silhouette.
 */
export function createIronManUpperArmAtlas(side: -1 | 1): GeneratedSpriteAtlas {
  const shape: Shape = (X, F, Z) => {
    if (F < -0.6 || F > IM_JOINTS.upperArmLength + 0.6) return null;
    return armColor(F, Math.hypot(X, Z), Z > 0 ? 1 : 0);
  };
  return makeAtlas(`ironman-upperarm-${side}`, shape);
}

export function createIronManForearmAtlas(side: -1 | 1): GeneratedSpriteAtlas {
  const shape: Shape = (X, F, Z) => {
    if (F < -0.6 || F > IM_JOINTS.forearmLength + 0.6) return null;
    return armColor(F + IM_JOINTS.upperArmLength, Math.hypot(X, Z), Z > 0 ? 1 : 0);
  };
  return makeAtlas(`ironman-forearm-${side}`, shape);
}

// ───────────────────────────── leg segments ─────────────────────────────

/** Thigh along +F from the hip joint (length = thighLength, knee plate at the far end). */
export function createIronManThighAtlas(armor: number): GeneratedSpriteAtlas {
  const dm = (c: string): Shape => (X, F, Z) => damaged(armor, c, X, F - IM_JOINTS.hipF, Z);
  const s = new Sculpt();
  s.cylF(0, 0.4, 3.0, 0, IM_JOINTS.thighLength - 0.2, dm(DARK));
  s.ell(0, IM_JOINTS.thighLength, -1.6, 2.6, 2, 2.2, SILVER);
  s.ell(0, IM_JOINTS.thighLength + 0.2, -3.4, 0.9, 0.9, 0.9, GLOW_B);
  return makeAtlas(`ironman-thigh-${armor}`, s.shape());
}

/** Shin + boot along +F from the knee joint (length = shinLength, toe glow at the far end). */
export function createIronManShinAtlas(armor: number): GeneratedSpriteAtlas {
  const s = new Sculpt();
  s.cylF(0, 0.2, 2.6, 0, 6, (X, F, Z) => (Z > 1 ? SILVER_D : damaged(armor, DARK, X, F - 19.6, Z)));
  s.cylF(0, 0.2, 3.0, 6, 9.6, DARK_D);
  s.box(-2, 2, 9.2, 10, -3.4, -1.2, SILVER_D);
  s.cylF(0, 0.2, 1.6, 9.4, 10.8, GLOW_B);
  return makeAtlas(`ironman-shin-${armor}`, s.shape());
}

// ───────────────────────────── thruster flame (hands, boots, dash) ─────────────────────────────

/**
 * Flame cone along +F starting at F = 0. length in voxels, radius0 at the nozzle, frame 0..2 flicker variant.
 * Palette is white-hot -> pale blue -> blue -> orange tip so it reads as suit thrusters rather than jet exhaust.
 */
export function createIronManFlameAtlas(length: number, radius0: number, frame: number): GeneratedSpriteAtlas {
  const shape: Shape = (X, F, Z) => {
    if (F < 0 || F > length) return null;
    const t = F / length;
    const wob = 0.78 + 0.4 * hash3(Math.floor(F / 2), frame, 7);
    const r = radius0 * (1 - Math.pow(t, 1.5)) * wob;
    // the grid has no centre cell, so measure from the middle 2x2 block to keep the cone continuous
    const d2 = Math.hypot(Math.max(0, Math.abs(X) - 0.5), Math.max(0, Math.abs(Z) - 0.5));
    if (d2 > r - 0.3) return null;
    const core = d2 < r * 0.4;
    if (core && t < 0.4) return '#ffffff';
    if (core && t < 0.7) return GLOW;
    if (t < 0.35) return GLOW;
    if (t < 0.6) return GLOW_B;
    if (t < 0.8) return GLOW_D;
    return hash3(Math.floor(X), Math.floor(F), frame) < 0.6 ? SPARK : GLOW_D;
  };
  return makeAtlas(`ironman-flame-${length}-${radius0}-${frame}`, shape);
}

// ───────────────────────────── glow orb (chest charge, repulsor flash) ─────────────────────────────

export function createIronManGlowAtlas(radius: number): GeneratedSpriteAtlas {
  const shape: Shape = (X, F, Z) => {
    const d2 = Math.sqrt(X * X + F * F + Z * Z);
    if (d2 > radius) return null;
    if (d2 < radius * 0.4) return '#ffffff';
    if (d2 < radius * 0.75) return GLOW;
    return GLOW_B;
  };
  return makeAtlas(`ironman-glow-${radius}`, shape);
}

// ───────────────────────────── micro missile (back pods volley) ─────────────────────────────

/** Missile along +F; drawn with part.pitch = PI/2 to point out of the back (+Z). */
export function createIronManMissileAtlas(): GeneratedSpriteAtlas {
  const shape: Shape = (X, F, Z) => {
    const d2 = Math.hypot(X, Z);
    if (F < -4 || F > 4.5) return null;
    if (F > 3 && d2 <= 1.4 - (F - 3) * 0.9) return GLOW_B;
    if (F <= 3 && d2 <= 1.05) return '#e2e8f0';
    if (F < -2.2 && (Math.abs(X) <= 1.9 && Math.abs(Z) <= 0.4 || Math.abs(Z) <= 1.9 && Math.abs(X) <= 0.4)) return METAL;
    if (F < -3.2 && d2 <= 0.8) return GLOW_B;
    return null;
  };
  return makeAtlas('ironman-missile', shape);
}
