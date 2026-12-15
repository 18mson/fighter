import { BAYER_4X4 } from '../rendering/Dither';
import type { SpriteStackData } from '../types';
import { packAbgr } from './PixelBuffer';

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
  ambientBoost?: number;
  /** 0 = off, 1 = cruise flame, 2 = full afterburner boost. */
  flameLevel?: number;
  /** Animation phase in seconds for flickering afterburner exhaust cones. */
  flameTime?: number;
  /** Rotate/offset the model in local voxel units before aircraft rotation (e.g. hinged canopy, seated pilot offset). */
  part?: {
    pitch: number;
    /** Rotation about Z (in the X-F plane) applied before pitch; 0 = unchanged legacy behavior. */
    yaw?: number;
    hingeF: number;
    hingeZ: number;
    slideF: number;
    offset?: { x: number; f: number; z: number };
  };
}

const SHADES = 10;
const BUCKETS = 96;
const DEFAULT_BUF_SIZE = 256;
export const EMISSIVE_ALPHA = 250;
const OUTLINE_ABGR = packAbgr(10, 15, 28, 255) >>> 0;
const SHADOW_ABGR = packAbgr(8, 16, 32, 230) >>> 0;

// Afterburner cone color ramp (outer ember -> orange -> gold -> white-hot core)
const FLAME_TIP = packAbgr(220, 62, 18) >>> 0;
const FLAME_MID = packAbgr(249, 115, 22) >>> 0;
const FLAME_HOT = packAbgr(251, 191, 36) >>> 0;
const FLAME_CORE = packAbgr(254, 249, 195) >>> 0;

// Light in view space: x right, f forward (away from camera), z up
const LX = -0.45, LF = -0.35, LZ = 0.82;
const LN = Math.hypot(LX, LF, LZ);

interface FlameVoxel {
  vx: number;
  vf: number;
  vz: number;
  abgr: number;
}

/**
 * Afterburner cone placement in model voxel units. `xs` are the lateral nozzle
 * positions, `tailF` is where the cones start (just past the rearmost hull),
 * `vz` is the nozzle height (default -0.3, the legacy jet position).
 */
export interface FlameConfig {
  xs: readonly number[];
  tailF: number;
  vz?: number;
}

/**
 * Signed sprite elevation (radians) from the camera pitch, following the same
 * convention as Projection.worldToCameraSpace: camera pitch is negative when
 * looking down (chase/overhead), positive when looking up (cockpit climbing,
 * or any view from below the aircraft). Positive elevation = viewed from
 * above, negative = viewed from below (belly visible, nose-up reads as climb).
 * The previous implementation used |cameraPitch|, which discarded the sign and
 * drew every view from above.
 */
export function spriteElevation(cameraPitch: number): number {
  return Math.max(-1.5, Math.min(1.5, -cameraPitch)) + 0;
}

/**
 * 1:1 pixel-grid voxel-splat sprite stack renderer.
 * Draws rotated voxels + optional 3D twin afterburner cones into an integer offscreen buffer
 * and applies a crisp 1px silhouette outline pass before blitting onto the main canvas.
 */
export class SpriteStackRenderer {
  private n = 0;
  private vx!: Float32Array;
  private vf!: Float32Array;
  private vz!: Float32Array;
  private nx!: Float32Array;
  private nf!: Float32Array;
  private nz!: Float32Array;
  private ao!: Float32Array;
  private ci!: Uint8Array;
  private stylesAbgr!: Uint32Array;
  private sx!: Float32Array;
  private sy!: Float32Array;
  private dp!: Float32Array;
  private lit!: Uint8Array;
  private order!: Int32Array;
  private bucket!: Int32Array;

  private spriteCanvas: HTMLCanvasElement | null = null;
  private spriteCtx: CanvasRenderingContext2D | null = null;
  private spriteImg: ImageData | null = null;
  private spritePx!: Uint32Array;

  private shadowCanvas: HTMLCanvasElement | null = null;
  private shadowCtx: CanvasRenderingContext2D | null = null;
  private shadowImg: ImageData | null = null;
  private shadowPx!: Uint32Array;

  private readonly flameWork: FlameVoxel[] = [];
  private readonly bufSize: number;
  private readonly bufHalf: number;
  private readonly flameConfig: FlameConfig | false | undefined;

  constructor(
    atlas: HTMLCanvasElement,
    private readonly data: SpriteStackData,
    opts: { bufSize?: number; keepInterior?: boolean; flames?: FlameConfig | false } = {}
  ) {
    this.flameConfig = opts.flames;
    this.bufSize = opts.bufSize ?? DEFAULT_BUF_SIZE;
    this.bufHalf = this.bufSize >> 1;
    const W = data.sliceWidth;
    const H = data.sliceHeight;
    const NZ = data.slices.length;
    const ctx = atlas.getContext('2d');
    if (!ctx) throw new Error('Atlas context unavailable');
    const px = ctx.getImageData(0, 0, atlas.width, atlas.height).data;
    const idx = (x: number, y: number, z: number) => (y * atlas.width + z * W + x) * 4;
    const solid = (x: number, y: number, z: number) =>
      x >= 0 && y >= 0 && z >= 0 && x < W && y < H && z < NZ && px[idx(x, y, z) + 3] > 0;

    const pal = new Map<number, number>();
    const rgb: number[] = [];
    const emis: boolean[] = [];
    const vox: number[][] = [];
    let zSum = 0;

    for (let z = 0; z < NZ; z++) {
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (!solid(x, y, z)) continue;
          // Interior voxels are normally culled (neighbors paint over them).
          // Thin shapes like the mech's thruster flames (radius ~2 voxels) must
          // keep them: with the center column culled, block rounding at some
          // scales/yaws leaves a 1px uncovered slot down the middle of the
          // flame, which the outline pass then paints as a dark line.
          if (
            !opts.keepInterior &&
            solid(x - 1, y, z) &&
            solid(x + 1, y, z) &&
            solid(x, y - 1, z) &&
            solid(x, y + 1, z) &&
            solid(x, y, z - 1) &&
            solid(x, y, z + 1)
          ) {
            continue;
          }
          let ax = 0;
          let ay = 0;
          let az = 0;
          let occ = 0;
          for (let dz = -1; dz <= 1; dz++) {
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (!solid(x + dx, y + dy, z + dz)) {
                  ax += dx;
                  ay += dy;
                  az += dz;
                } else {
                  occ++;
                }
              }
            }
          }
          const l = Math.hypot(ax, ay, az) || 1;
          const aoVal = Math.max(0.62, 1 - Math.max(0, occ - 12) * 0.032);
          const i = idx(x, y, z);
          const emissive = px[i + 3] < 255;
          const key = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2] | (emissive ? 0x1000000 : 0);
          if (!pal.has(key)) {
            pal.set(key, rgb.length / 3);
            rgb.push(px[i], px[i + 1], px[i + 2]);
            emis.push(emissive);
          }
          vox.push([x, y, z, ax / l, -ay / l, az / l, pal.get(key)!, aoVal]);
          zSum += z;
        }
      }
    }

    const n = (this.n = vox.length);
    const zc = data.pivotZ ?? zSum / Math.max(1, n);
    const sp = data.sliceSpacing;
    this.vx = new Float32Array(n);
    this.vf = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.nx = new Float32Array(n);
    this.nf = new Float32Array(n);
    this.nz = new Float32Array(n);
    this.ao = new Float32Array(n);
    this.ci = new Uint8Array(n);

    for (let i = 0; i < n; i++) {
      const v = vox[i];
      this.vx[i] = v[0] - data.pivotX + 0.5;
      this.vf[i] = -(v[1] - data.pivotY + 0.5);
      this.vz[i] = (v[2] - zc) * sp;
      this.nx[i] = v[3];
      this.nf[i] = v[4];
      this.nz[i] = v[5];
      this.ci[i] = v[6];
      this.ao[i] = v[7];
    }

    const numCols = rgb.length / 3;
    this.stylesAbgr = new Uint32Array(numCols * SHADES);
    for (let c = 0; c < numCols; c++) {
      for (let s = 0; s < SHADES; s++) {
        const f = 0.42 + (emis[c] ? 7 : s) * 0.08;
        const w = !emis[c] && s >= 8 ? (s - 7) * 0.12 : 0;
        const m = (v: number) => Math.min(255, Math.round(v * f + (255 - v * f) * w));
        this.stylesAbgr[c * SHADES + s] =
          packAbgr(m(rgb[c * 3]), m(rgb[c * 3 + 1]), m(rgb[c * 3 + 2])) >>> 0;
      }
    }

    // Reserve extra slots for twin 3D afterburner cones
    const cap = n + 260;
    this.sx = new Float32Array(cap);
    this.sy = new Float32Array(cap);
    this.dp = new Float32Array(cap);
    this.lit = new Uint8Array(n);
    this.order = new Int32Array(n);
    this.bucket = new Int32Array(BUCKETS + 1);
  }

  private ensureBuffers(): boolean {
    if (!this.spriteCanvas) {
      if (typeof document === 'undefined') return false;
      this.spriteCanvas = document.createElement('canvas');
      this.spriteCanvas.width = this.bufSize;
      this.spriteCanvas.height = this.bufSize;
      this.spriteCtx = this.spriteCanvas.getContext('2d');
      if (!this.spriteCtx) return false;
      this.spriteImg = this.spriteCtx.createImageData(this.bufSize, this.bufSize);
      this.spritePx = new Uint32Array(this.spriteImg.data.buffer);
    }
    return this.spriteCtx !== null && this.spriteImg !== null;
  }

  private buildAfterburnerVoxels(flameLevel: number, flameTime: number): void {
    this.flameWork.length = 0;
    if (flameLevel <= 0 || this.flameConfig === false) return;

    const frame = Math.floor(flameTime * 28);
    const flicker = ((Math.imul(frame + 17, 1103515245) >>> 16) & 7) / 7;
    const len = flameLevel >= 2 ? Math.round(12 + flicker * 5) : Math.round(8 + flicker * 3);
    // Default preserves the legacy jet exactly: twin nozzles at ±2.9, cones start
    // crisply past the tail tip (vf = -19.5). Models pass their own config.
    const nozzleXs = this.flameConfig?.xs ?? [-2.9, 2.9];
    const tailF = this.flameConfig?.tailF ?? -20.0;
    const baseVz = this.flameConfig?.vz ?? -0.3;

    for (const nozzleX of nozzleXs) {
      for (let d = 0; d < len; d++) {
        const t = d / Math.max(1, len - 1);
        const rad = t < 0.25 ? 1.8 : 1.8 * (1 - (t - 0.25) * 1.15);
        if (rad < 0.35) break;

        const rInt = rad >= 1.2 ? 1 : 0;
        const vf = tailF - d * 1.05;
        const coreAbgr =
          t < 0.22 ? FLAME_CORE : t < 0.52 ? FLAME_HOT : t < 0.8 ? FLAME_MID : FLAME_TIP;

        this.flameWork.push({ vx: nozzleX, vf, vz: baseVz, abgr: coreAbgr });
        if (rInt >= 1) {
          const rimAbgr = t < 0.3 ? FLAME_HOT : t < 0.68 ? FLAME_MID : FLAME_TIP;
          this.flameWork.push({ vx: nozzleX - 1, vf, vz: baseVz, abgr: rimAbgr });
          this.flameWork.push({ vx: nozzleX + 1, vf, vz: baseVz, abgr: rimAbgr });
          this.flameWork.push({ vx: nozzleX, vf, vz: baseVz + 1, abgr: rimAbgr });
          this.flameWork.push({ vx: nozzleX, vf, vz: baseVz - 1, abgr: rimAbgr });
        }
      }
    }
  }

  render(ctx: CanvasRenderingContext2D, p: SpriteStackRenderParams): void {
    const n = this.n;
    if (!n || !this.ensureBuffers()) return;

    const spImg = this.spriteImg!;
    const spCtx = this.spriteCtx!;
    const px = this.spritePx;
    px.fill(0);

    const unit = Math.max(0.2, p.scale) * (32 / this.data.sliceWidth);
    const e = spriteElevation(p.cameraPitch);
    const se = Math.sin(e);
    const ce = Math.cos(e);
    const cr = Math.cos(p.aircraftRoll);
    const sr = Math.sin(p.aircraftRoll);
    const cp = Math.cos(p.aircraftPitch);
    const sp = Math.sin(p.aircraftPitch);
    const cy = Math.cos(p.relativeYaw);
    const sy = Math.sin(p.relativeYaw);
    const ca = Math.cos(-p.cameraRoll);
    const sa = Math.sin(-p.cameraRoll);
    const part = p.part;
    const pc = part ? Math.cos(part.pitch) : 1;
    const pps = part ? Math.sin(part.pitch) : 0;
    const partOff = part?.offset;

    let dmin = 1e9;
    let dmax = -1e9;
    for (let i = 0; i < n; i++) {
      let X = this.vx[i];
      let F = this.vf[i];
      let Z = this.vz[i];
      let NX = this.nx[i];
      let NF = this.nf[i];
      let NZ = this.nz[i];
      if (part) {
        if (part.yaw) {
          const cyaw = Math.cos(part.yaw);
          const syaw = Math.sin(part.yaw);
          const df0 = F - part.hingeF;
          const rx = X * cyaw - df0 * syaw;
          F = part.hingeF + X * syaw + df0 * cyaw;
          X = rx;
          const nnx = NX * cyaw - NF * syaw;
          NF = NX * syaw + NF * cyaw;
          NX = nnx;
        }
        if (part.pitch !== 0 || part.slideF !== 0) {
          const dF = F - part.hingeF;
          const dZ = Z - part.hingeZ;
          F = part.hingeF + dF * pc - dZ * pps + part.slideF;
          Z = part.hingeZ + dF * pps + dZ * pc;
          const nf = NF * pc - NZ * pps;
          NZ = NF * pps + NZ * pc;
          NF = nf;
        }
        if (partOff) {
          X += partOff.x;
          F += partOff.f;
          Z += partOff.z;
        }
      }
      const x1 = X * cr + Z * sr;
      const z1 = -X * sr + Z * cr;
      const f2 = F * cp - z1 * sp;
      const z2 = F * sp + z1 * cp;
      const x3 = x1 * cy + f2 * sy;
      const f3 = -x1 * sy + f2 * cy;
      const gx = NX * cr + NZ * sr;
      const gz = -NX * sr + NZ * cr;
      const gf = NF * cp - gz * sp;
      const gz2 = NF * sp + gz * cp;
      const nX = gx * cy + gf * sy;
      const nF = -gx * sy + gf * cy;
      const d = (LX * nX + LF * nF + LZ * gz2) / LN;
      const amb = p.ambientBoost ?? 1;
      const shadeVal = (0.5 + 0.62 * d) * 7.5 * this.ao[i] * amb;
      this.lit[i] = Math.max(0, Math.min(SHADES - 1, Math.round(shadeVal)));

      const ux = x3 * unit;
      const uy = -(z2 * ce + f3 * se) * unit;
      this.sx[i] = this.bufHalf + ux * ca - uy * sa;
      this.sy[i] = this.bufHalf + ux * sa + uy * ca;
      const dep = f3 * ce - z2 * se;
      this.dp[i] = dep;
      if (dep < dmin) dmin = dep;
      if (dep > dmax) dmax = dep;
    }

    const bk = this.bucket;
    bk.fill(0);
    const span = dmax - dmin + 1e-6;
    for (let i = 0; i < n; i++) {
      bk[Math.floor(((dmax - this.dp[i]) / span) * (BUCKETS - 1)) + 1]++;
    }
    for (let b = 1; b <= BUCKETS; b++) {
      bk[b] += bk[b - 1];
    }
    for (let i = 0; i < n; i++) {
      this.order[bk[Math.floor(((dmax - this.dp[i]) / span) * (BUCKETS - 1))]++] = i;
    }

    const s = Math.max(1, Math.round(unit + 0.45));
    const halfS = s * 0.5;
    let minX = this.bufSize - 2;
    let minY = this.bufSize - 2;
    let maxX = 1;
    let maxY = 1;

    const plotBlock = (bx: number, by: number, size: number, abgr: number): void => {
      const rx0 = Math.round(bx - size * 0.5);
      const ry0 = Math.round(by - size * 0.5);
      const rx1 = rx0 + size - 1;
      const ry1 = ry0 + size - 1;
      if (rx1 < 1 || ry1 < 1 || rx0 > this.bufSize - 2 || ry0 > this.bufSize - 2) return;

      const x0 = Math.max(1, rx0);
      const y0 = Math.max(1, ry0);
      const x1 = Math.min(this.bufSize - 2, rx1);
      const y1 = Math.min(this.bufSize - 2, ry1);
      if (x0 < minX) minX = x0;
      if (y0 < minY) minY = y0;
      if (x1 > maxX) maxX = x1;
      if (y1 > maxY) maxY = y1;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * this.bufSize;
        for (let xx = x0; xx <= x1; xx++) {
          px[row + xx] = abgr;
        }
      }
    };

    // Draw flame voxels first if flying away or angled back-on, or paint depth-aware
    this.buildAfterburnerVoxels(p.flameLevel ?? 0, p.flameTime ?? 0);
    const flames = this.flameWork;
    const fSize = Math.max(1, Math.round(unit * 1.1));

    // Paint afterburners with depth test against center dmin..dmax (behind fuselage paints first, trailing forward paints after!)
    const fBehind: { sx: number; sy: number; abgr: number }[] = [];
    const fFront: { sx: number; sy: number; abgr: number }[] = [];
    const midDepth = (dmin + dmax) * 0.45;
    for (let fi = 0; fi < flames.length; fi++) {
      const fv = flames[fi];
      const x1 = fv.vx * cr + fv.vz * sr;
      const z1 = -fv.vx * sr + fv.vz * cr;
      const f2 = fv.vf * cp - z1 * sp;
      const z2 = fv.vf * sp + z1 * cp;
      const x3 = x1 * cy + f2 * sy;
      const f3 = -x1 * sy + f2 * cy;
      const ux = x3 * unit;
      const uy = -(z2 * ce + f3 * se) * unit;
      const fsx = this.bufHalf + ux * ca - uy * sa;
      const fsy = this.bufHalf + ux * sa + uy * ca;
      const dep = f3 * ce - z2 * se;
      if (dep > midDepth) {
        fBehind.push({ sx: fsx, sy: fsy, abgr: fv.abgr });
      } else {
        fFront.push({ sx: fsx, sy: fsy, abgr: fv.abgr });
      }
    }

    for (let i = 0; i < fBehind.length; i++) {
      plotBlock(fBehind[i].sx, fBehind[i].sy, fSize, fBehind[i].abgr);
    }

    // Back-to-front solid voxels
    // Back-to-front solid voxels
    for (let k = 0; k < n; k++) {
      const i = this.order[k];
      const rx0 = Math.round(this.sx[i] - halfS);
      const ry0 = Math.round(this.sy[i] - halfS);
      const rx1 = rx0 + s - 1;
      const ry1 = ry0 + s - 1;
      if (rx1 < 1 || ry1 < 1 || rx0 > this.bufSize - 2 || ry0 > this.bufSize - 2) continue;

      const abgr = this.stylesAbgr[this.ci[i] * SHADES + this.lit[i]];
      const x0 = Math.max(1, rx0);
      const y0 = Math.max(1, ry0);
      const x1 = Math.min(this.bufSize - 2, rx1);
      const y1 = Math.min(this.bufSize - 2, ry1);
      if (x0 < minX) minX = x0;
      if (y0 < minY) minY = y0;
      if (x1 > maxX) maxX = x1;
      if (y1 > maxY) maxY = y1;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * this.bufSize;
        for (let xx = x0; xx <= x1; xx++) {
          px[row + xx] = abgr;
        }
      }
    }

    for (let i = 0; i < fFront.length; i++) {
      plotBlock(fFront[i].sx, fFront[i].sy, fSize, fFront[i].abgr);
    }

    if (maxX < minX || maxY < minY) return;

    // 4-neighbor crisp 1px silhouette outline pass directly on offscreen pixel buffer
    if (p.scale >= 0.48) {
      const ox0 = minX - 1;
      const oy0 = minY - 1;
      const ox1 = maxX + 1;
      const oy1 = maxY + 1;
      for (let y = oy0; y <= oy1; y++) {
        const row = y * this.bufSize;
        for (let x = ox0; x <= ox1; x++) {
          if (px[row + x] !== 0) continue;
          const up = px[row - this.bufSize + x];
          const dn = px[row + this.bufSize + x];
          const lt = px[row + x - 1];
          const rt = px[row + x + 1];
          if (
            (up !== 0 && up !== OUTLINE_ABGR) ||
            (dn !== 0 && dn !== OUTLINE_ABGR) ||
            (lt !== 0 && lt !== OUTLINE_ABGR) ||
            (rt !== 0 && rt !== OUTLINE_ABGR)
          ) {
            px[row + x] = OUTLINE_ABGR;
          }
        }
      }
      minX = ox0;
      minY = oy0;
      maxX = ox1;
      maxY = oy1;
    }

    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;
    spCtx.putImageData(spImg, 0, 0, minX, minY, cropW, cropH);

    const destX = Math.round(p.screenX - (this.bufHalf - minX));
    const destY = Math.round(p.screenY - (this.bufHalf - minY));
    ctx.drawImage(this.spriteCanvas!, minX, minY, cropW, cropH, destX, destY, cropW, cropH);

    if (p.debugMode) {
      ctx.fillStyle = '#f43f5e';
      ctx.fillRect(Math.round(p.screenX) - 1, Math.round(p.screenY) - 1, 3, 3);
    }
  }

  /**
   * Projects the aircraft's rotated 3D silhouette onto the horizontal ground plane
   * using Bayer 4x4 alpha dithering (crisp pixel shadow without globalAlpha smudge).
   */
  renderShadow(ctx: CanvasRenderingContext2D, p: SpriteStackRenderParams, density: number): void {
    const n = this.n;
    if (!n) return;

    if (!this.shadowCanvas) {
      if (typeof document === 'undefined') return;
      this.shadowCanvas = document.createElement('canvas');
      this.shadowCanvas.width = this.bufSize;
      this.shadowCanvas.height = this.bufSize;
      this.shadowCtx = this.shadowCanvas.getContext('2d');
      if (!this.shadowCtx) return;
      this.shadowImg = this.shadowCtx.createImageData(this.bufSize, this.bufSize);
      this.shadowPx = new Uint32Array(this.shadowImg.data.buffer);
    }

    const sCtx = this.shadowCtx;
    const sImg = this.shadowImg;
    const sCan = this.shadowCanvas;
    if (!sCtx || !sImg || !sCan) return;

    const px = this.shadowPx;
    px.fill(0);

    const unit = Math.min(2.2, Math.max(0.2, p.scale) * (32 / this.data.sliceWidth));
    // Ground shadows are a top-down projection by nature: keep the absolute
    // elevation here even though the sprite itself now supports from-below.
    const e = Math.min(1.5, Math.max(0.1, Math.abs(p.cameraPitch) + 0.1));
    const se = Math.sin(e);
    const cr = Math.cos(p.aircraftRoll);
    const sr = Math.sin(p.aircraftRoll);
    const cp = Math.cos(p.aircraftPitch);
    const sp = Math.sin(p.aircraftPitch);
    const cy = Math.cos(p.relativeYaw);
    const sy = Math.sin(p.relativeYaw);
    const ca = Math.cos(-p.cameraRoll);
    const sa = Math.sin(-p.cameraRoll);

    const s = Math.max(1, Math.round(unit + 0.4));
    const halfS = s * 0.5;
    let minX = this.bufSize - 1;
    let minY = this.bufSize - 1;
    let maxX = 0;
    let maxY = 0;

    for (let i = 0; i < n; i += 2) {
      const X = this.vx[i];
      const F = this.vf[i];
      const Z = this.vz[i];
      const x1 = X * cr + Z * sr;
      const z1 = -X * sr + Z * cr;
      const f2 = F * cp - z1 * sp;
      const x3 = x1 * cy + f2 * sy;
      const f3 = -x1 * sy + f2 * cy;

      const ux = x3 * unit;
      const uy = -(f3 * se) * unit;
      const x0 = Math.max(0, Math.round(this.bufHalf + ux * ca - uy * sa - halfS));
      const y0 = Math.max(0, Math.round(this.bufHalf + ux * sa + uy * ca - halfS));
      const x1p = Math.min(this.bufSize - 1, x0 + s - 1);
      const y1p = Math.min(this.bufSize - 1, y0 + s - 1);
      if (x0 < minX) minX = x0;
      if (y0 < minY) minY = y0;
      if (x1p > maxX) maxX = x1p;
      if (y1p > maxY) maxY = y1p;
      for (let yy = y0; yy <= y1p; yy++) {
        const row = yy * this.bufSize;
        for (let xx = x0; xx <= x1p; xx++) {
          if (density > BAYER_4X4[((yy & 3) << 2) | (xx & 3)]) {
            px[row + xx] = SHADOW_ABGR;
          }
        }
      }
    }

    if (maxX < minX || maxY < minY) return;
    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;
    sCtx.putImageData(sImg, 0, 0, minX, minY, cropW, cropH);

    const destX = Math.round(p.screenX - (this.bufHalf - minX));
    const destY = Math.round(p.screenY - (this.bufHalf - minY));
    ctx.drawImage(sCan, minX, minY, cropW, cropH, destX, destY, cropW, cropH);
  }
}
