import { SeededRandom } from '../core/Random';

/**
 * Voxel volume of one cloud, built as stacked horizontal layers (sprite-stacking look): every cloud lobe is a
 * dome of discs that shrink with height, so lower layers leave a lit ledge around the layers above them.
 *
 * Each voxel has `hp` (0..255). Aircraft erode voxels gradually: hp drops while the airframe is in contact, the
 * renderer dissolves a damaged voxel pixel by pixel, and the voxel disappears when hp falls under HP_MIN.
 * Eroded voxels slowly regrow from the walls inward. DOM-free so it can be unit-tested.
 */

/** World units per voxel at full detail. */
export const CLOUD_VS = 4;
export const HP_FULL = 255;
/** Below this a voxel no longer counts as solid. */
export const HP_MIN = 24;

export const FACE_PX = 1;
export const FACE_NX = 2;
export const FACE_PY = 4;
export const FACE_NY = 8;
export const FACE_PZ = 16;
export const FACE_NZ = 32;
/** Solid voxel with no 6-neighbour face, but an empty diagonal neighbour: a ray can
 * enter it through the corner, so the rasterizer must still draw it (synthesised vis). */
export const FACE_CORNER = 64;

/** Dome radius as a fraction of the puff radius, so lobes keep the footprint of the original layout. */
const DOME_R = 0.95;
/** Vertical squash: clouds are built at half their layout thickness. */
const HEIGHT_SCALE = 0.5;

/** Erosion: hp fraction lost per second at the contact centre, and how far the weaker "abrasion" band reaches. */
export const ERODE_RATE = 16;
const ABRASION_K = 1.8;
const ABRASION_W = 0.25;

/** Regrowth: delay before a voxel starts to heal (plus a per-voxel random spread), and hp per second. */
export const HEAL_DELAY = 5;
export const HEAL_SPREAD = 10;
const HEAL_RATE = 255 / 6;
const HEAL_TICK = 0.2;
const MIP_REBUILD_INTERVAL = 0.25;

export interface CloudPuffShape {
  dx: number;
  dy: number;
  dz: number;
  radius: number;
}

export interface CloudLevel {
  /** World units per voxel at this level (CLOUD_VS << level). */
  vs: number;
  nx: number;
  ny: number;
  nz: number;
  hp: Uint8Array;
  /** Bitmask of exposed faces per voxel (0 = not a surface voxel). */
  faces: Uint8Array;
  /** Surface voxels per row (index j + k * ny), so the rasterizer can skip empty rows outright. */
  rowSurf: Uint16Array;
  /** CloudVolume.version this level was built from. */
  version: number;
  builtAt: number;
}

function hash01(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function computeFaces(
  level: CloudLevel,
  i0: number,
  i1: number,
  j0: number,
  j1: number,
  k0: number,
  k1: number
): void {
  const { nx, ny, nz, hp, faces } = level;
  const sz = nx * ny;
  for (let k = k0; k <= k1; k++) {
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const idx = i + j * nx + k * sz;
        if (hp[idx] < HP_MIN) {
          faces[idx] = 0;
          continue;
        }
        let f = 0;
        if (i === nx - 1 || hp[idx + 1] < HP_MIN) f |= FACE_PX;
        if (i === 0 || hp[idx - 1] < HP_MIN) f |= FACE_NX;
        if (j === ny - 1 || hp[idx + nx] < HP_MIN) f |= FACE_PY;
        if (j === 0 || hp[idx - nx] < HP_MIN) f |= FACE_NY;
        if (k === nz - 1 || hp[idx + sz] < HP_MIN) f |= FACE_PZ;
        if (k === 0 || hp[idx - sz] < HP_MIN) f |= FACE_NZ;
        if (f === 0) {
          // Corner surface: no axis neighbour is empty, but a diagonal one is —
          // the rasterizer draws these so diagonal ray entries are not see-through.
          outer: for (let dk = -1; dk <= 1; dk++) {
            for (let dj = -1; dj <= 1; dj++) {
              for (let di = -1; di <= 1; di++) {
                if (di === 0 && dj === 0 && dk === 0) continue;
                const ni = i + di, nj = j + dj, nk = k + dk;
                if (ni < 0 || nj < 0 || nk < 0 || ni >= nx || nj >= ny || nk >= nz || hp[ni + nj * nx + nk * sz] < HP_MIN) {
                  f = FACE_CORNER;
                  break outer;
                }
              }
            }
          }
        }
        faces[idx] = f;
      }
    }
  }
  // recount the touched rows (the whole row: cells outside i0..i1 are unchanged but the count must be exact)
  const rowSurf = level.rowSurf;
  for (let k = k0; k <= k1; k++) {
    for (let j = j0; j <= j1; j++) {
      let n = 0;
      const base = j * nx + k * sz;
      for (let i = 0; i < nx; i++) if (faces[base + i] !== 0) n++;
      rowSurf[j + k * ny] = n;
    }
  }
}

function makeLevel(vs: number, nx: number, ny: number, nz: number): CloudLevel {
  return {
    vs,
    nx,
    ny,
    nz,
    hp: new Uint8Array(nx * ny * nz),
    faces: new Uint8Array(nx * ny * nz),
    rowSurf: new Uint16Array(ny * nz),
    version: 0,
    builtAt: 0,
  };
}

/** Halves resolution: each coarse cell takes the (boosted) average hp of its 2x2x2 children. */
function downsample(src: CloudLevel, dst: CloudLevel): void {
  const sz = src.nx * src.ny;
  for (let k = 0; k < dst.nz; k++) {
    for (let j = 0; j < dst.ny; j++) {
      for (let i = 0; i < dst.nx; i++) {
        let sum = 0;
        let count = 0;
        let anyDamaged = false;
        for (let dk = 0; dk < 2; dk++) {
          const sk = k * 2 + dk;
          if (sk >= src.nz) continue;
          for (let dj = 0; dj < 2; dj++) {
            const sj = j * 2 + dj;
            if (sj >= src.ny) continue;
            for (let di = 0; di < 2; di++) {
              const si = i * 2 + di;
              if (si >= src.nx) continue;
              const h = src.hp[si + sj * src.nx + sk * sz];
              if (h >= HP_MIN) {
                sum += h;
                count++;
                if (h < HP_FULL) anyDamaged = true;
              }
            }
          }
        }
        const v = (sum / 8) * 1.7;
        dst.hp[i + j * dst.nx + k * dst.nx * dst.ny] =
          v < HP_MIN || count === 0 ? 0 : !anyDamaged || v >= HP_FULL ? HP_FULL : v;
      }
    }
  }
  computeFaces(dst, 0, dst.nx - 1, 0, dst.ny - 1, 0, dst.nz - 1);
}

export class CloudVolume {
  /** Local-space position of the grid's minimum corner. */
  readonly ox: number;
  readonly oy: number;
  readonly oz: number;
  /** levels[0] is full detail and the only level that is eroded; the rest are mips derived from it. */
  readonly levels: CloudLevel[] = [];
  /** Bumped whenever level 0 changes. */
  version = 1;
  clock = 0;

  private lastHit: Float32Array | null = null;
  private inList: Uint8Array | null = null;
  private readonly list: number[] = [];
  private healAcc = 0;

  constructor(seed: number, puffs: readonly CloudPuffShape[]) {
    const vs = CLOUD_VS;
    const rng = new SeededRandom(seed);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of puffs) {
      const reach = p.radius * DOME_R * 1.3;
      minX = Math.min(minX, p.dx - reach);
      maxX = Math.max(maxX, p.dx + reach);
      minY = Math.min(minY, p.dy - reach);
      maxY = Math.max(maxY, p.dy + reach);
      minZ = Math.min(minZ, Math.floor(((p.dz - 0.3 * p.radius) * HEIGHT_SCALE) / vs) * vs);
      maxZ = Math.max(maxZ, (p.dz + 0.7 * p.radius + 4) * HEIGHT_SCALE);
    }
    this.ox = Math.floor(minX / vs - 1) * vs;
    this.oy = Math.floor(minY / vs - 1) * vs;
    this.oz = Math.floor(minZ / vs) * vs;
    const nx = Math.ceil((maxX - this.ox) / vs) + 2;
    const ny = Math.ceil((maxY - this.oy) / vs) + 2;
    const nz = Math.ceil((maxZ - this.oz) / vs) + 1;

    const base = makeLevel(vs, nx, ny, nz);
    this.fillStack(base, rng, puffs);
    computeFaces(base, 0, nx - 1, 0, ny - 1, 0, nz - 1);
    base.version = this.version;
    this.levels.push(base);

    for (let n = 1; n < 3; n++) {
      const prev = this.levels[n - 1];
      const lvl = makeLevel(prev.vs * 2, Math.ceil(prev.nx / 2), Math.ceil(prev.ny / 2), Math.ceil(prev.nz / 2));
      downsample(prev, lvl);
      lvl.version = this.version;
      this.levels.push(lvl);
    }
  }

  /** Each puff becomes a dome of discs; the union of domes is the cloud. */
  private fillStack(level: CloudLevel, rng: SeededRandom, puffs: readonly CloudPuffShape[]): void {
    const { nx, ny, nz, vs, hp } = level;
    for (const p of puffs) {
      const R = p.radius * DOME_R;
      const z0 = Math.floor(((p.dz - 0.3 * p.radius) * HEIGHT_SCALE) / vs) * vs;
      const height = (p.radius * 0.58 + 4) * HEIGHT_SCALE;
      const ph1 = rng.range(0, Math.PI * 2);
      const ph2 = rng.range(0, Math.PI * 2);
      const a1 = rng.range(0.08, 0.16);
      const a2 = rng.range(0.04, 0.1);
      const kLo = Math.max(0, Math.floor((z0 - this.oz) / vs));
      const kHi = Math.min(nz - 1, Math.ceil((z0 + height - this.oz) / vs));
      for (let k = kLo; k <= kHi; k++) {
        const zc = this.oz + (k + 0.5) * vs;
        const t = (zc - z0) / height;
        const jitter = rng.range(-0.07, 0.07); // uneven ledges between layers
        if (t < 0 || t >= 1) continue;
        const rk = R * Math.sqrt(1 - Math.pow(t, 2.3)) * (1 + jitter);
        if (rk < vs * 0.6) continue;
        const lim = rk * 1.3;
        const iLo = Math.max(0, Math.floor((p.dx - lim - this.ox) / vs));
        const iHi = Math.min(nx - 1, Math.ceil((p.dx + lim - this.ox) / vs));
        const jLo = Math.max(0, Math.floor((p.dy - lim - this.oy) / vs));
        const jHi = Math.min(ny - 1, Math.ceil((p.dy + lim - this.oy) / vs));
        for (let j = jLo; j <= jHi; j++) {
          const ddy = this.oy + (j + 0.5) * vs - p.dy;
          for (let i = iLo; i <= iHi; i++) {
            const ddx = this.ox + (i + 0.5) * vs - p.dx;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 > lim * lim) continue;
            const ang = Math.atan2(ddy, ddx);
            const rr = rk * (1 + a1 * Math.sin(2 * ang + ph1) + a2 * Math.sin(3 * ang + ph2));
            if (d2 <= rr * rr) hp[i + j * nx + k * nx * ny] = HP_FULL;
          }
        }
      }
    }
  }

  get base(): CloudLevel {
    return this.levels[0];
  }

  /** Number of solid voxels at full detail. */
  solidCount(): number {
    const hp = this.levels[0].hp;
    let n = 0;
    for (let i = 0; i < hp.length; i++) if (hp[i] >= HP_MIN) n++;
    return n;
  }

  /** Mip levels are rebuilt lazily (and throttled) after the base volume changed. */
  ensureLevel(n: number): CloudLevel {
    if (n <= 0) return this.levels[0];
    const lvl = this.levels[n];
    if (lvl.version !== this.version && this.clock - lvl.builtAt >= MIP_REBUILD_INTERVAL) {
      for (let m = 1; m <= n; m++) {
        const l = this.levels[m];
        if (l.version === this.version) continue;
        downsample(this.levels[m - 1], l);
        l.version = this.version;
        l.builtAt = this.clock;
      }
    }
    return lvl;
  }

  private markHit(idx: number): void {
    if (!this.lastHit || !this.inList) {
      const n = this.levels[0].hp.length;
      this.lastHit = new Float32Array(n);
      this.inList = new Uint8Array(n);
    }
    this.lastHit[idx] = this.clock;
    if (!this.inList[idx]) {
      this.inList[idx] = 1;
      this.list.push(idx);
    }
  }

  /**
   * Erodes voxels around (lx, ly, lz) (cloud-local). Inside `r` damage falls off smoothly from the centre; a
   * weaker abrasion band out to 1.8r frays the edges. Returns how many voxels were removed this call.
   * `onRemoved` receives the local position of each removed voxel.
   */
  erodeSphere(
    lx: number,
    ly: number,
    lz: number,
    r: number,
    dt: number,
    onRemoved?: (x: number, y: number, z: number) => void
  ): number {
    const L = this.levels[0];
    const { nx, ny, nz, vs, hp } = L;
    const R = r * ABRASION_K;
    const iLo = Math.max(0, Math.floor((lx - R - this.ox) / vs));
    const iHi = Math.min(nx - 1, Math.floor((lx + R - this.ox) / vs));
    const jLo = Math.max(0, Math.floor((ly - R - this.oy) / vs));
    const jHi = Math.min(ny - 1, Math.floor((ly + R - this.oy) / vs));
    const kLo = Math.max(0, Math.floor((lz - R - this.oz) / vs));
    const kHi = Math.min(nz - 1, Math.floor((lz + R - this.oz) / vs));
    if (iLo > iHi || jLo > jHi || kLo > kHi) return 0;

    const sz = nx * ny;
    let removed = 0;
    let changed = false;
    let ci0 = nx;
    let ci1 = -1;
    let cj0 = ny;
    let cj1 = -1;
    let ck0 = nz;
    let ck1 = -1;
    const gain = ERODE_RATE * dt * HP_FULL;

    for (let k = kLo; k <= kHi; k++) {
      const cz = this.oz + (k + 0.5) * vs - lz;
      for (let j = jLo; j <= jHi; j++) {
        const cy = this.oy + (j + 0.5) * vs - ly;
        for (let i = iLo; i <= iHi; i++) {
          const idx = i + j * nx + k * sz;
          const h = hp[idx];
          if (h === 0) continue;
          const cx = this.ox + (i + 0.5) * vs - lx;
          const d = Math.sqrt(cx * cx + cy * cy + cz * cz);
          if (d > R) continue;
          const w = d <= r ? 1 - (d / r) * (d / r) : ABRASION_W * (1 - (d - r) / (R - r));
          if (w <= 0) continue;
          const nh = Math.round(h - gain * w);
          if (nh === h) continue;
          changed = true;
          this.markHit(idx);
          if (nh < HP_MIN) {
            hp[idx] = 0;
            removed++;
            if (i < ci0) ci0 = i;
            if (i > ci1) ci1 = i;
            if (j < cj0) cj0 = j;
            if (j > cj1) cj1 = j;
            if (k < ck0) ck0 = k;
            if (k > ck1) ck1 = k;
            if (onRemoved) onRemoved(this.ox + (i + 0.5) * vs, this.oy + (j + 0.5) * vs, this.oz + (k + 0.5) * vs);
          } else {
            hp[idx] = nh;
          }
        }
      }
    }
    if (removed > 0) {
      computeFaces(
        L,
        Math.max(0, ci0 - 1),
        Math.min(nx - 1, ci1 + 1),
        Math.max(0, cj0 - 1),
        Math.min(ny - 1, cj1 + 1),
        Math.max(0, ck0 - 1),
        Math.min(nz - 1, ck1 + 1)
      );
    }
    if (changed) this.version++;
    return removed;
  }

  private hasSolidNeighbor(idx: number): boolean {
    const L = this.levels[0];
    const { nx, ny, nz, hp } = L;
    const sz = nx * ny;
    const k = Math.floor(idx / sz);
    const rem = idx - k * sz;
    const j = Math.floor(rem / nx);
    const i = rem - j * nx;
    if (i + 1 < nx && hp[idx + 1] >= HP_MIN) return true;
    if (i > 0 && hp[idx - 1] >= HP_MIN) return true;
    if (j + 1 < ny && hp[idx + nx] >= HP_MIN) return true;
    if (j > 0 && hp[idx - nx] >= HP_MIN) return true;
    if (k + 1 < nz && hp[idx + sz] >= HP_MIN) return true;
    if (k > 0 && hp[idx - sz] >= HP_MIN) return true;
    return false;
  }

  /** Advances the clock and regrows eroded voxels one by one, starting next to intact cloud. */
  update(dt: number): void {
    this.clock += dt;
    if (this.list.length === 0) return;
    this.healAcc += dt;
    if (this.healAcc < HEAL_TICK) return;
    const tick = this.healAcc;
    this.healAcc = 0;

    const L = this.levels[0];
    const { nx, ny, nz, hp } = L;
    const sz = nx * ny;
    const lastHit = this.lastHit as Float32Array;
    const inList = this.inList as Uint8Array;
    let changed = false;
    let aliveChanged = false;
    let ci0 = nx;
    let ci1 = -1;
    let cj0 = ny;
    let cj1 = -1;
    let ck0 = nz;
    let ck1 = -1;

    for (let n = this.list.length - 1; n >= 0; n--) {
      const idx = this.list[n];
      const delay = HEAL_DELAY + hash01(idx) * HEAL_SPREAD;
      if (this.clock - lastHit[idx] < delay) continue;
      const h = hp[idx];
      let nh: number;
      if (h < HP_MIN) {
        if (!this.hasSolidNeighbor(idx)) continue;
        nh = HP_MIN + HEAL_RATE * tick;
      } else {
        nh = h + HEAL_RATE * tick;
      }
      nh = nh >= HP_FULL ? HP_FULL : Math.round(nh);
      hp[idx] = nh;
      changed = true;
      if (h < HP_MIN && nh >= HP_MIN) {
        aliveChanged = true;
        const k = Math.floor(idx / sz);
        const rem = idx - k * sz;
        const j = Math.floor(rem / nx);
        const i = rem - j * nx;
        if (i < ci0) ci0 = i;
        if (i > ci1) ci1 = i;
        if (j < cj0) cj0 = j;
        if (j > cj1) cj1 = j;
        if (k < ck0) ck0 = k;
        if (k > ck1) ck1 = k;
      }
      if (nh >= HP_FULL) {
        inList[idx] = 0;
        const last = this.list.pop() as number;
        if (n < this.list.length) this.list[n] = last;
      }
    }
    if (aliveChanged) {
      computeFaces(
        L,
        Math.max(0, ci0 - 1),
        Math.min(nx - 1, ci1 + 1),
        Math.max(0, cj0 - 1),
        Math.min(ny - 1, cj1 + 1),
        Math.max(0, ck0 - 1),
        Math.min(nz - 1, ck1 + 1)
      );
    }
    if (changed) this.version++;
  }

  /** Voxels still damaged or missing (being healed). */
  get erodedCount(): number {
    return this.list.length;
  }

  /** Recomputes every face mask from hp (used by tests to verify the incremental updates). */
  recomputeAllFaces(level = this.levels[0]): void {
    computeFaces(level, 0, level.nx - 1, 0, level.ny - 1, 0, level.nz - 1);
  }

  /** 0..1 average solidity around a cloud-local point (3x3x3 voxels); used to thin the fog inside a tunnel. */
  solidity(lx: number, ly: number, lz: number): number {
    const L = this.levels[0];
    const ci = Math.floor((lx - this.ox) / L.vs);
    const cj = Math.floor((ly - this.oy) / L.vs);
    const ck = Math.floor((lz - this.oz) / L.vs);
    let sum = 0;
    for (let k = ck - 1; k <= ck + 1; k++) {
      for (let j = cj - 1; j <= cj + 1; j++) {
        for (let i = ci - 1; i <= ci + 1; i++) {
          if (i < 0 || j < 0 || k < 0 || i >= L.nx || j >= L.ny || k >= L.nz) continue;
          const h = L.hp[i + j * L.nx + k * L.nx * L.ny];
          if (h >= HP_MIN) sum += h / HP_FULL;
        }
      }
    }
    return sum / 27;
  }
}
