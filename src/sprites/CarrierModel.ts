/**
 * Level 7 boss "CARRIER" — Mega-Wing MK-X heavy gunship.
 *
 * Pure voxel description (no DOM) so it can be unit-tested and previewed headlessly.
 * Axes follow AircraftSprite: x = span, y = length (nose at LOW y, tail at HIGH y), z = up.
 *
 * Scale: one boss voxel is 1.5x a standard fighter voxel (see CARRIER_VOXEL_RATIO), and the model is
 * ~104 voxels long / 120 wide, so the boss is ~4x the length and ~5x the wingspan of a drone or regular jet.
 */

export const CARRIER_GRID = {
  /** Footprint (x span, y length) and layer count (z height) of the atlas. */
  W: 128,
  H: 128,
  D: 40,
  SPAN: 120,
  /** Centre line of the model in x, nose y, hull length in voxels, and z of the wing plane. */
  CX: 63.5,
  Y0: 8,
  LEN: 104,
  ZC: 14,
} as const;

/** Boss voxel size relative to a standard fighter voxel (drives the size comparison). */
export const CARRIER_VOXEL_RATIO = 1.5;

export const CC = {
  NONE: 0,
  RED_L: 1,
  RED: 2,
  RED_D: 3,
  STEEL_L: 4,
  STEEL: 5,
  STEEL_D: 6,
  BLACK: 7,
  GLASS_HI: 8,
  GLASS: 9,
  GLASS_D: 10,
  GLOW_CORE: 11,
  GLOW_MID: 12,
  GLOW_EDGE: 13,
  LIGHT_Y: 14,
  WHITE: 15,
  FLAME_TIP: 16,
} as const;
export type CC = (typeof CC)[keyof typeof CC];

export interface CarrierColor {
  hex: string;
  /** Emissive voxels ignore lighting (engine glow, warning lights). */
  emissive: boolean;
}

export const CARRIER_PALETTE: readonly CarrierColor[] = [
  { hex: '#000000', emissive: false }, // NONE (unused)
  { hex: '#e2483a', emissive: false }, // RED_L
  { hex: '#bd2f2b', emissive: false }, // RED
  { hex: '#862121', emissive: false }, // RED_D
  { hex: '#939daa', emissive: false }, // STEEL_L
  { hex: '#5d6674', emissive: false }, // STEEL
  { hex: '#3a414d', emissive: false }, // STEEL_D
  { hex: '#161a21', emissive: false }, // BLACK
  { hex: '#9cc3d6', emissive: false }, // GLASS_HI
  { hex: '#3b6078', emissive: false }, // GLASS
  { hex: '#21374a', emissive: false }, // GLASS_D
  { hex: '#fff4b8', emissive: true }, // GLOW_CORE
  { hex: '#ffb82e', emissive: true }, // GLOW_MID
  { hex: '#ff7a1a', emissive: true }, // GLOW_EDGE
  { hex: '#ffd33d', emissive: true }, // LIGHT_Y
  { hex: '#dfe4ec', emissive: false }, // WHITE
  { hex: '#ff5a14', emissive: true }, // FLAME_TIP
];

const { CX, Y0, LEN, ZC } = CARRIER_GRID;

/** Half-width of the central fuselage at normalized length t (0 nose .. 1 tail). */
function hullHalfWidth(t: number): number {
  if (t < 0.25) return 1.5 + 7.5 * Math.pow(t / 0.25, 0.75);
  if (t < 0.62) return 9 + ((t - 0.25) / 0.37) * 2;
  return 11 - ((t - 0.62) / 0.38) * 4;
}

/** Wing-plane height (v) at span u: slight anhedral toward the tips. */
function wingV(u: number): number {
  return 0.5 - 0.06 * Math.max(0, u - 11);
}

const ENGINE_U = 13.5;
const ENGINE_R = 8;
const POD_U = 31;
const POD_V = -5;
const POD_R = 5;
const GUN_U = 15.5;

function glowDisc(r: number, rCore: number, rMid: number): CC {
  return r <= rCore ? CC.GLOW_CORE : r <= rMid ? CC.GLOW_MID : CC.GLOW_EDGE;
}

/** Returns the palette index (CC) for the voxel at grid cell (x, y, z), or CC.NONE if empty. */
export function carrierVoxel(x: number, y: number, z: number): CC {
  const u = Math.abs(x - CX);
  if (u > 61) return CC.NONE;
  const yy = y - Y0;
  const t = yy / LEN;
  const v = z - ZC;
  if (t < -0.06 || t > 1.2) return CC.NONE;

  let col: CC = CC.NONE;

  // ── Central fuselage ──────────────────────────────────────────────────────
  if (t >= 0 && t <= 1) {
    const hw = hullHalfWidth(t);
    const nf = t < 0.2 ? 0.45 + 0.55 * (t / 0.2) : 1;
    const rz = v >= 0 ? 7.5 * nf : 5.5 * nf;
    const e = (u / hw) * (u / hw) + (v / rz) * (v / rz);
    if (e <= 1) {
      if (t < 0.035) col = CC.BLACK;
      else if (v < -3) col = CC.STEEL_D;
      else if (v >= 3.5 && u < 2.5) col = CC.STEEL_L;
      else if (v >= 2 && u > hw - 3.2) col = CC.RED_D;
      else if (t > 0.62 && v >= 2) col = CC.RED;
      else col = CC.STEEL;
      if (v >= 0 && col !== CC.BLACK && Math.floor(yy) % 12 === 0 && u < hw - 1) col = CC.STEEL_D;
    }
    // Rear plate between the engines: dark with vent slats.
    if (col !== CC.NONE && t >= 0.97) col = v % 2 === 0 ? CC.BLACK : CC.STEEL_D;

    // Struts tying the gun pods to the fuselage.
    if (((t >= 0.14 && t <= 0.18) || (t >= 0.28 && t <= 0.32)) && v >= -1 && v <= 1.5 && u >= hw * 0.6 && u <= 13)
      col = CC.STEEL_D;
  }

  // ── Main swept wing (red, steel leading edge, tip lights) ─────────────────
  if (u >= 8 && u <= 60) {
    const tl = 0.31 + (Math.max(6, u) - 6) * (0.19 / 54);
    const tt = 0.69;
    const vw = wingV(u);
    const half = Math.max(1.0, 1.4 - ((u - 11) / 60) * 0.5);
    if (t >= tl && t <= tt && Math.abs(v - vw) <= half) {
      if (v - vw < -0.4) col = CC.STEEL_D;
      else if (u >= 58.5 && t > tt - 0.04) col = CC.LIGHT_Y;
      else if (t < tl + 0.02) col = CC.STEEL;
      else if (t > tt - 0.015) col = CC.RED_D;
      else if (v - vw > 0.4) {
        const uu = Math.floor(u);
        col = uu === 24 || uu === 38 || uu === 50 ? CC.STEEL_D : CC.RED_L;
      } else col = CC.RED;
    }
  }

  // ── Wing-mounted ducted pods (glowing intake front and rear) ──────────────
  {
    const du = u - POD_U;
    const dv = v - POD_V;
    const r = Math.sqrt(du * du + dv * dv);
    if (t >= 0.37 && t <= 0.72 && r <= POD_R) {
      const front = t < 0.37 + 2 / LEN;
      const rear = t > 0.72 - 2 / LEN;
      if (front || rear) col = r > 3.2 ? CC.STEEL_D : glowDisc(r, 1.6, 2.6);
      else col = dv > 3 ? CC.RED_D : dv < -3.5 ? CC.STEEL_D : CC.STEEL;
    }
    // pylon
    if (Math.abs(du) <= 1.5 && v >= -2 && v <= 0.5 && t >= 0.42 && t <= 0.66) col = CC.STEEL_D;
    // small rear flame
    const yf = y - (Y0 + 0.72 * LEN);
    if (yf > 0 && yf <= 6) {
      const rf = 2.6 * (1 - yf / 6) + 0.3;
      if (r <= rf) col = yf < 2 ? CC.GLOW_CORE : yf < 4 ? CC.GLOW_MID : CC.GLOW_EDGE;
    }
  }

  // ── Under-wing missile pods (white/red warheads) ──────────────────────────
  {
    const du = u - 43;
    if (Math.abs(du) <= 2.5 && v >= -6.5 && v <= -3.5 && t >= 0.44 && t <= 0.62) {
      col = v >= -4 ? CC.RED_D : CC.STEEL;
    }
    if (Math.abs(du) <= 1.5 && v >= -3.5 && v <= -2 && t >= 0.47 && t <= 0.58) col = CC.STEEL_D;
    if (t >= 0.405 && t < 0.44) {
      const a = Math.abs(du);
      if (a >= 0.5 && a <= 1.5 && ((v >= -4.5 && v <= -3.7) || (v >= -6.3 && v <= -5.5))) col = CC.WHITE;
    }
  }

  // ── Twin main engines with big glowing nozzles ────────────────────────────
  {
    const du = u - ENGINE_U;
    const r = Math.sqrt(du * du + v * v);
    if (t >= 0.5 && t <= 1.0 && r <= ENGINE_R) {
      if (t >= 0.965) col = r > 5.2 ? CC.STEEL_D : glowDisc(r, 2.2, 4.0);
      else if (v > 4.5 && Math.abs(du) <= 5) col = CC.RED;
      else if (v < -4) col = CC.STEEL_D;
      else if (t < 0.52) col = CC.STEEL_D;
      else col = CC.STEEL;
    }
    // nozzle lip
    if (t > 1.0 && t <= 1.03 && r >= 5.6 && r <= ENGINE_R) col = CC.STEEL_D;
    // exhaust flame
    const yf = y - (Y0 + LEN + 1);
    if (yf >= 0 && yf < 13) {
      const rf = 5 * (1 - yf / 13) + 0.5;
      if (r <= rf) col = yf < 3 ? CC.GLOW_CORE : yf < 7 ? CC.GLOW_MID : yf < 10 ? CC.GLOW_EDGE : CC.FLAME_TIP;
    }
  }

  // ── Gun pods ("cheeks") with warning lights, vents and long barrels ───────
  {
    const du = u - GUN_U;
    const ad = Math.abs(du);
    // pod body
    if (ad <= 3.6 && v >= -3.5 && v <= 4.5 && t >= 0.08 && t <= 0.62) {
      const cut = t < 0.1 && v > 2.5 && ad > 2.5;
      if (!cut) {
        if (t < 0.095) {
          if ((u === 13.5 || u === 17.5) && (v === 0 || v === 1)) col = CC.LIGHT_Y;
          else if (v <= -2) col = CC.BLACK;
          else col = CC.STEEL;
        } else col = v >= 3.5 ? CC.RED_D : v <= -3 ? CC.STEEL_D : CC.STEEL;
      }
    }
    // barrel housing / turret
    if (ad <= 2.6 && v >= 4.5 && v <= 10.5 && t >= 0.3 && t <= 0.6) {
      col = v >= 10 ? CC.STEEL_L : u >= GUN_U + 1.5 ? CC.RED_D : CC.STEEL;
      if (t < 0.33 && ad <= 1.2 && v >= 6.5 && v <= 8.5) col = CC.BLACK;
      if (u >= 18 && t >= 0.49 && t <= 0.51 && v >= 8 && v <= 9) col = CC.LIGHT_Y;
    }
    // long barrel
    if (ad <= 1.2 && v >= 4.5 && v <= 7.5 && t >= -0.04 && t < 0.3) {
      col = v >= 7 ? CC.STEEL : CC.STEEL_D;
      if (t < -0.02) col = CC.BLACK;
    }
  }

  // ── Canted twin tail fins ─────────────────────────────────────────────────
  if (v >= 6 && v <= 24) {
    const uf = 17 + (v - 6) * 0.5;
    const ts = 0.74 + (v - 6) * 0.006;
    const te = 0.985 - (v - 6) * 0.003;
    if (Math.abs(u - uf) <= 1.0 && t >= ts && t <= te) {
      col = v >= 21 ? CC.RED_D : t < ts + 0.015 ? CC.RED_L : CC.RED;
    }
  }

  // ── Cockpit canopy ────────────────────────────────────────────────────────
  {
    const yc = Y0 + 0.26 * LEN;
    const a = (y - yc) / 13;
    const b = u / 5.6;
    const c = (v - 3) / 9;
    const e = a * a + b * b + c * c;
    if (e <= 1 && v >= 1.5) {
      if (u < 0.9 || Math.abs(y - yc) < 1) col = CC.STEEL_D;
      else if (e > 0.8) col = CC.GLASS_D;
      else if (v >= 8) col = CC.GLASS_HI;
      else col = CC.GLASS;
    }
  }

  return col;
}
