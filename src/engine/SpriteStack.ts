import type { SpriteStackData } from '../types';

export interface SpriteStackRenderParams {
  screenX: number;
  screenY: number;
  scale: number;
  relativeYaw: number;
  cameraPitch: number;
  aircraftPitch: number;
  aircraftRoll: number;
  cameraRoll: number;
  debugMode?: boolean;
  /** Rotate the whole model about a hinge (e.g. canopy opening) before the aircraft orientation. */
  part?: { pitch: number; hingeF: number; hingeZ: number; slideF: number };
}

const SHADES = 10;
const BUCKETS = 96;
// Light in view space: x right, f forward (away from camera), z up
const LX = -0.45, LF = -0.35, LZ = 0.82;
const LN = Math.hypot(LX, LF, LZ);

/**
 * Voxel-splat sprite stack. The slice atlas is read back into a 3D voxel grid
 * and every surface voxel is rotated with full yaw/pitch/roll, lit per-voxel
 * and painted back-to-front, so the stack holds up from ANY viewing angle
 * (top, behind, belly, banking) instead of only from above.
 */
export class SpriteStackRenderer {
  private n = 0;
  private vx!: Float32Array; private vf!: Float32Array; private vz!: Float32Array;
  private nx!: Float32Array; private nf!: Float32Array; private nz!: Float32Array;
  private ci!: Uint8Array;
  private styles: string[] = [];
  private sx!: Float32Array; private sy!: Float32Array; private dp!: Float32Array; private lit!: Uint8Array;
  private order!: Int32Array; private bucket!: Int32Array;
  private shadowCanvas: HTMLCanvasElement | null = null;
  private shadowCtx: CanvasRenderingContext2D | null = null;

  constructor(atlas: HTMLCanvasElement, private readonly data: SpriteStackData) {
    const W = data.sliceWidth, H = data.sliceHeight, NZ = data.slices.length;
    const ctx = atlas.getContext('2d');
    if (!ctx) throw new Error('Atlas context unavailable');
    const px = ctx.getImageData(0, 0, atlas.width, atlas.height).data;
    const idx = (x: number, y: number, z: number) => ((y * atlas.width) + z * W + x) * 4;
    const solid = (x: number, y: number, z: number) =>
      x >= 0 && y >= 0 && z >= 0 && x < W && y < H && z < NZ && px[idx(x, y, z) + 3] > 0;

    const pal = new Map<number, number>(); const rgb: number[] = [];
    const vox: number[][] = []; let zSum = 0;
    for (let z = 0; z < NZ; z++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!solid(x, y, z)) continue;
      if (solid(x - 1, y, z) && solid(x + 1, y, z) && solid(x, y - 1, z) && solid(x, y + 1, z) && solid(x, y, z - 1) && solid(x, y, z + 1)) continue;
      let ax = 0, ay = 0, az = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
        if (!solid(x + dx, y + dy, z + dz)) { ax += dx; ay += dy; az += dz; }
      const l = Math.hypot(ax, ay, az) || 1;
      const i = idx(x, y, z); const key = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2];
      if (!pal.has(key)) { pal.set(key, rgb.length / 3); rgb.push(px[i], px[i + 1], px[i + 2]); }
      vox.push([x, y, z, ax / l, -ay / l, az / l, pal.get(key)!]); zSum += z;
    }
    const n = (this.n = vox.length), zc = data.pivotZ ?? zSum / Math.max(1, n);
    const sp = data.sliceSpacing;
    this.vx = new Float32Array(n); this.vf = new Float32Array(n); this.vz = new Float32Array(n);
    this.nx = new Float32Array(n); this.nf = new Float32Array(n); this.nz = new Float32Array(n);
    this.ci = new Uint8Array(n);
    vox.forEach((v, i) => {
      this.vx[i] = v[0] - data.pivotX + 0.5; this.vf[i] = -(v[1] - data.pivotY + 0.5); this.vz[i] = (v[2] - zc) * sp;
      this.nx[i] = v[3]; this.nf[i] = v[4]; this.nz[i] = v[5]; this.ci[i] = v[6];
    });
    for (let c = 0; c < rgb.length / 3; c++) for (let s = 0; s < SHADES; s++) {
      const f = 0.42 + s * 0.08, w = s >= 8 ? (s - 7) * 0.12 : 0;
      const m = (v: number) => Math.min(255, Math.round(v * f + (255 - v * f) * w));
      this.styles.push(`rgb(${m(rgb[c * 3])},${m(rgb[c * 3 + 1])},${m(rgb[c * 3 + 2])})`);
    }
    this.sx = new Float32Array(n); this.sy = new Float32Array(n); this.dp = new Float32Array(n);
    this.lit = new Uint8Array(n); this.order = new Int32Array(n); this.bucket = new Int32Array(BUCKETS + 1);
  }

  render(ctx: CanvasRenderingContext2D, p: SpriteStackRenderParams): void {
    const n = this.n; if (!n) return;
    const unit = Math.max(0.2, p.scale) * (32 / this.data.sliceWidth);
    const e = Math.min(1.5, Math.max(0.1, Math.abs(p.cameraPitch) + 0.1)), se = Math.sin(e), ce = Math.cos(e);
    const cr = Math.cos(p.aircraftRoll), sr = Math.sin(p.aircraftRoll);
    const cp = Math.cos(p.aircraftPitch), sp = Math.sin(p.aircraftPitch);
    const cy = Math.cos(p.relativeYaw), sy = Math.sin(p.relativeYaw);
    const ca = Math.cos(-p.cameraRoll), sa = Math.sin(-p.cameraRoll);
    const part = p.part, pc = part ? Math.cos(part.pitch) : 1, pps = part ? Math.sin(part.pitch) : 0;
    let dmin = 1e9, dmax = -1e9;
    for (let i = 0; i < n; i++) {
      let X = this.vx[i], F = this.vf[i], Z = this.vz[i];
      let NX = this.nx[i], NF = this.nf[i], NZ = this.nz[i];
      if (part) {
        const dF = F - part.hingeF, dZ = Z - part.hingeZ;
        F = part.hingeF + dF * pc - dZ * pps + part.slideF; Z = part.hingeZ + dF * pps + dZ * pc;
        const nf = NF * pc - NZ * pps; NZ = NF * pps + NZ * pc; NF = nf;
      }
      let x1 = X * cr + Z * sr, z1 = -X * sr + Z * cr;
      let f2 = F * cp - z1 * sp, z2 = F * sp + z1 * cp;
      const x3 = x1 * cy + f2 * sy, f3 = -x1 * sy + f2 * cy;
      const gx = NX * cr + NZ * sr, gz = -NX * sr + NZ * cr;
      const gf = NF * cp - gz * sp, gz2 = NF * sp + gz * cp;
      const nX = gx * cy + gf * sy, nF = -gx * sy + gf * cy;
      const d = (LX * nX + LF * nF + LZ * gz2) / LN;
      this.lit[i] = Math.max(0, Math.min(SHADES - 1, Math.round((0.5 + 0.62 * d) * 7.5)));
      const ux = x3 * unit, uy = -(z2 * ce + f3 * se) * unit;
      this.sx[i] = p.screenX + ux * ca - uy * sa; this.sy[i] = p.screenY + ux * sa + uy * ca;
      const dep = f3 * ce - z2 * se; this.dp[i] = dep;
      if (dep < dmin) dmin = dep; if (dep > dmax) dmax = dep;
    }
    const bk = this.bucket; bk.fill(0); const span = dmax - dmin + 1e-6;
    for (let i = 0; i < n; i++) bk[Math.floor(((dmax - this.dp[i]) / span) * (BUCKETS - 1)) + 1]++;
    for (let b = 1; b <= BUCKETS; b++) bk[b] += bk[b - 1];
    for (let i = 0; i < n; i++) this.order[bk[Math.floor(((dmax - this.dp[i]) / span) * (BUCKETS - 1))]++] = i;
    const s = Math.ceil(unit + 0.6);
    ctx.fillStyle = '#0a0f1c';
    for (let i = 0; i < n; i++) ctx.fillRect(Math.round(this.sx[i] - s / 2) - 1, Math.round(this.sy[i] - s / 2) - 1, s + 2, s + 2);
    for (let k = 0; k < n; k++) {
      const i = this.order[k];
      ctx.fillStyle = this.styles[this.ci[i] * SHADES + this.lit[i]];
      ctx.fillRect(Math.round(this.sx[i] - s / 2), Math.round(this.sy[i] - s / 2), s, s);
    }
    if (p.debugMode) { ctx.fillStyle = '#f43f5e'; ctx.fillRect(Math.round(p.screenX) - 1, Math.round(p.screenY) - 1, 3, 3); }
  }

  /**
   * Projects the aircraft's rotated 3D voxels onto the horizontal ground plane
   * into an offscreen buffer and blits it once so shadow opacity stays uniform.
   */
  renderShadow(ctx: CanvasRenderingContext2D, p: SpriteStackRenderParams, alpha: number): void {
    const n = this.n;
    if (!n) return;

    if (!this.shadowCanvas) {
      this.shadowCanvas = document.createElement('canvas');
      this.shadowCanvas.width = 128;
      this.shadowCanvas.height = 128;
      this.shadowCtx = this.shadowCanvas.getContext('2d');
    }
    const sCtx = this.shadowCtx;
    const sCan = this.shadowCanvas;
    if (!sCtx || !sCan) return;

    const unit = Math.min(2.2, Math.max(0.2, p.scale) * (32 / this.data.sliceWidth));
    const e = Math.min(1.5, Math.max(0.1, Math.abs(p.cameraPitch) + 0.1));
    const se = Math.sin(e);
    const cr = Math.cos(p.aircraftRoll), sr = Math.sin(p.aircraftRoll);
    const cp = Math.cos(p.aircraftPitch), sp = Math.sin(p.aircraftPitch);
    const cy = Math.cos(p.relativeYaw), sy = Math.sin(p.relativeYaw);
    const ca = Math.cos(-p.cameraRoll), sa = Math.sin(-p.cameraRoll);

    sCtx.clearRect(0, 0, sCan.width, sCan.height);
    sCtx.fillStyle = '#081020';
    const half = sCan.width * 0.5;
    const s = Math.max(1, Math.ceil(unit + 0.5));

    for (let i = 0; i < n; i += 2) {
      const X = this.vx[i], F = this.vf[i], Z = this.vz[i];
      const x1 = X * cr + Z * sr;
      const z1 = -X * sr + Z * cr;
      const f2 = F * cp - z1 * sp;
      const x3 = x1 * cy + f2 * sy;
      const f3 = -x1 * sy + f2 * cy;

      const ux = x3 * unit;
      const uy = -(f3 * se) * unit;
      const px = half + ux * ca - uy * sa;
      const py = half + ux * sa + uy * ca;
      sCtx.fillRect(Math.round(px - s * 0.5), Math.round(py - s * 0.5), s, s);
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(sCan, Math.round(p.screenX - half), Math.round(p.screenY - half));
    ctx.restore();
  }
}
