import { GAME_CONFIG } from '../core/GameConfig';
import { hash2D } from '../core/Random';
import type { IslandBiome } from './IslandGenerator';

export const TILE_SIZE = 512;
export const TILE_CELLS = 64;
export const CELL_SIZE = TILE_SIZE / TILE_CELLS; // 8 world units per cell
export const STRIDE = TILE_CELLS + 1; // 65 samples per side for boundary-free bilinear filtering
export const MACRO_SIZE = 768;
export const MAX_WORLD_HEIGHT = 136;

export const MAT_SAND = 0;
export const MAT_GRASS = 1;
export const MAT_FOREST = 2;
export const MAT_ROCK = 3;
export const MAT_SNOW = 4;
export const MAT_LAVA = 5;

export interface IslandFeature {
  x: number;
  y: number;
  radius: number;
  peakH: number;
  biome: IslandBiome;
  plateau: boolean;
  caldera: boolean;
  elongX: number;
  elongY: number;
  cosRot: number;
  sinRot: number;
  seed: number;
}

function fastHashInt(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) * (1 / 4294967296);
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);

  const a = fastHashInt(ix, iy, seed);
  const b = fastHashInt(ix + 1, iy, seed);
  const c = fastHashInt(ix, iy + 1, seed);
  const d = fastHashInt(ix + 1, iy + 1, seed);

  const ab = a + (b - a) * fx;
  const cd = c + (d - c) * fx;
  return ab + (cd - ab) * fy;
}

function fbm3(x: number, y: number, seed: number): number {
  return (
    valueNoise2D(x, y, seed) * 0.56 +
    valueNoise2D(x * 2.03 + 13.7, y * 2.03 - 9.1, seed + 101) * 0.29 +
    valueNoise2D(x * 4.11 - 7.3, y * 4.11 + 19.4, seed + 211) * 0.15
  );
}

function macroBiome(mx: number, my: number, seed: number): IslandBiome {
  if (mx === 0 && my === 0) return 'tropical';
  const r = hash2D(mx, my, seed + 709);
  if (r < 0.44) return 'tropical';
  if (r < 0.66) return 'atoll';
  if (r < 0.84) return 'volcanic';
  return 'rocky';
}

export class TerrainTile {
  readonly tx: number;
  readonly ty: number;
  readonly worldX: number;
  readonly worldY: number;
  readonly elev: Float32Array;
  readonly heights: Float32Array;
  readonly matId: Uint8Array;
  readonly lightNx: Float32Array;
  readonly lightNy: Float32Array;
  readonly lightNz: Float32Array;
  readonly grain: Float32Array;
  readonly blockMaxH: Float32Array;
  readonly biome: IslandBiome;
  readonly tileMaxH: number;

  constructor(
    tx: number,
    ty: number,
    elev: Float32Array,
    heights: Float32Array,
    matId: Uint8Array,
    lightNx: Float32Array,
    lightNy: Float32Array,
    lightNz: Float32Array,
    grain: Float32Array,
    blockMaxH: Float32Array,
    biome: IslandBiome,
    tileMaxH: number
  ) {
    this.tx = tx;
    this.ty = ty;
    this.worldX = tx * TILE_SIZE;
    this.worldY = ty * TILE_SIZE;
    this.elev = elev;
    this.heights = heights;
    this.matId = matId;
    this.lightNx = lightNx;
    this.lightNy = lightNy;
    this.lightNz = lightNz;
    this.grain = grain;
    this.blockMaxH = blockMaxH;
    this.biome = biome;
    this.tileMaxH = tileMaxH;
  }

  sampleHeightLocal(lx: number, ly: number): number {
    const gx = lx * (1 / CELL_SIZE);
    const gy = ly * (1 / CELL_SIZE);
    const ix = gx < 0 ? 0 : gx >= TILE_CELLS ? TILE_CELLS - 1 : gx | 0;
    const iy = gy < 0 ? 0 : gy >= TILE_CELLS ? TILE_CELLS - 1 : gy | 0;
    const fx = gx - ix;
    const fy = gy - iy;
    const idx = iy * STRIDE + ix;
    const h00 = this.heights[idx];
    const h10 = this.heights[idx + 1];
    const h01 = this.heights[idx + STRIDE];
    const h11 = this.heights[idx + STRIDE + 1];
    const h0 = h00 + (h10 - h00) * fx;
    const h1 = h01 + (h11 - h01) * fx;
    return h0 + (h1 - h0) * fy;
  }

  sampleElevLocal(lx: number, ly: number): number {
    const gx = lx * (1 / CELL_SIZE);
    const gy = ly * (1 / CELL_SIZE);
    const ix = gx < 0 ? 0 : gx >= TILE_CELLS ? TILE_CELLS - 1 : gx | 0;
    const iy = gy < 0 ? 0 : gy >= TILE_CELLS ? TILE_CELLS - 1 : gy | 0;
    const fx = gx - ix;
    const fy = gy - iy;
    const idx = iy * STRIDE + ix;
    const e00 = this.elev[idx];
    const e10 = this.elev[idx + 1];
    const e01 = this.elev[idx + STRIDE];
    const e11 = this.elev[idx + STRIDE + 1];
    const e0 = e00 + (e10 - e00) * fx;
    const e1 = e01 + (e11 - e01) * fx;
    return e0 + (e1 - e0) * fy;
  }
}

function tileKey(tx: number, ty: number): number {
  return (tx + 32768) * 65536 + (ty + 32768);
}

export interface RenderTileGrid {
  originTX: number;
  originTY: number;
  dim: number;
  tiles: (TerrainTile | null)[];
}

export class TerrainAtlas {
  seed: number;
  private readonly macroCache = new Map<number, IslandFeature[]>();
  private readonly tileCache = new Map<number, TerrainTile | null>();
  private cachedWindow: RenderTileGrid | null = null;

  constructor(seed: number = GAME_CONFIG.DEFAULT_ISLAND_SEED) {
    this.seed = seed >>> 0;
  }

  setSeed(seed: number): void {
    const next = seed >>> 0;
    if (next === this.seed) return;
    this.seed = next;
    this.macroCache.clear();
    this.tileCache.clear();
    this.cachedWindow = null;
  }

  getCachedTileCount(): number {
    let count = 0;
    for (const v of this.tileCache.values()) {
      if (v !== null) count++;
    }
    return count;
  }

  private getMacroFeatures(mx: number, my: number): IslandFeature[] {
    const key = tileKey(mx, my);
    const cached = this.macroCache.get(key);
    if (cached) return cached;

    const features: IslandFeature[] = [];
    const baseSeed = (this.seed ^ Math.imul(mx + 4096, 73856093) ^ Math.imul(my + 4096, 19349663)) >>> 0;
    const isOrigin = mx === 0 && my === 0;
    const biome = macroBiome(mx, my, this.seed);

    const primaryRoll = hash2D(mx, my, this.seed + 17);
    if (isOrigin || primaryRoll > 0.55) {
      const cx = isOrigin ? 40 : mx * MACRO_SIZE + (hash2D(mx, my, this.seed + 31) - 0.5) * 380;
      const cy = isOrigin ? 180 : my * MACRO_SIZE + (hash2D(mx, my, this.seed + 53) - 0.5) * 380;
      const radius = isOrigin ? 360 : 210 + hash2D(mx, my, this.seed + 79) * 195;
      const peakH = isOrigin ? 98 : 54 + hash2D(mx, my, this.seed + 97) * 66;
      const rot = hash2D(mx, my, this.seed + 131) * Math.PI * 2;
      const elong = 0.72 + hash2D(mx, my, this.seed + 167) * 0.65;
      const styleRoll = hash2D(mx, my, this.seed + 199);

      features.push({
        x: cx,
        y: cy,
        radius,
        peakH,
        biome,
        plateau: isOrigin || styleRoll > 0.38,
        caldera: biome === 'volcanic' && styleRoll < 0.45,
        elongX: elong,
        elongY: 1 / elong,
        cosRot: Math.cos(rot),
        sinRot: Math.sin(rot),
        seed: baseSeed,
      });
    }

    // Companion islet / reef (like overhead islet or channel archipelago)
    const isletRoll = hash2D(mx, my, this.seed + 251);
    if (isOrigin || isletRoll > 0.72) {
      const ang = isOrigin ? -2.2 : hash2D(mx, my, this.seed + 277) * Math.PI * 2;
      const dist = isOrigin ? 420 : 240 + hash2D(mx, my, this.seed + 313) * 190;
      const ix = (isOrigin ? 0 : mx * MACRO_SIZE) + Math.cos(ang) * dist;
      const iy = (isOrigin ? 0 : my * MACRO_SIZE) + Math.sin(ang) * dist;
      const rot = hash2D(mx, my, this.seed + 349) * Math.PI * 2;

      features.push({
        x: ix,
        y: iy,
        radius: 85 + hash2D(mx, my, this.seed + 383) * 95,
        peakH: 20 + hash2D(mx, my, this.seed + 419) * 34,
        biome,
        plateau: false,
        caldera: false,
        elongX: 1.18,
        elongY: 0.85,
        cosRot: Math.cos(rot),
        sinRot: Math.sin(rot),
        seed: (baseSeed + 997) >>> 0,
      });
    }

    this.macroCache.set(key, features);
    return features;
  }

  private collectOverlappingFeatures(tx: number, ty: number): IslandFeature[] {
    const x0 = tx * TILE_SIZE - 96;
    const y0 = ty * TILE_SIZE - 96;
    const x1 = (tx + 1) * TILE_SIZE + 96;
    const y1 = (ty + 1) * TILE_SIZE + 96;

    const minMX = Math.floor((x0 - 1050) / MACRO_SIZE);
    const maxMX = Math.floor((x1 + 1050) / MACRO_SIZE);
    const minMY = Math.floor((y0 - 1050) / MACRO_SIZE);
    const maxMY = Math.floor((y1 + 1050) / MACRO_SIZE);

    const list: IslandFeature[] = [];
    for (let my = minMY; my <= maxMY; my++) {
      for (let mx = minMX; mx <= maxMX; mx++) {
        const feats = this.getMacroFeatures(mx, my);
        for (let i = 0; i < feats.length; i++) {
          const f = feats[i];
          const reach = f.radius * Math.max(f.elongX, f.elongY) * 1.65 + 110;
          if (f.x + reach >= x0 && f.x - reach <= x1 && f.y + reach >= y0 && f.y - reach <= y1) {
            list.push(f);
          }
        }
      }
    }
    return list;
  }

  getTile(tx: number, ty: number): TerrainTile | null {
    const key = tileKey(tx, ty);
    if (this.tileCache.has(key)) {
      return this.tileCache.get(key) ?? null;
    }

    const features = this.collectOverlappingFeatures(tx, ty);
    if (features.length === 0) {
      this.tileCache.set(key, null);
      return null;
    }

    const elev = new Float32Array(STRIDE * STRIDE);
    const heights = new Float32Array(STRIDE * STRIDE);
    const cellBiome = new Uint8Array(STRIDE * STRIDE);
    const matId = new Uint8Array(STRIDE * STRIDE);
    const lightNx = new Float32Array(STRIDE * STRIDE);
    const lightNy = new Float32Array(STRIDE * STRIDE);
    const lightNz = new Float32Array(STRIDE * STRIDE);
    const grain = new Float32Array(STRIDE * STRIDE);
    const blockMaxH = new Float32Array(64);

    const wxBase = tx * TILE_SIZE;
    const wyBase = ty * TILE_SIZE;
    let maxLand = 0;
    let dominantBiome: IslandBiome = features[0].biome;

    const biomeCode = (b: IslandBiome): number =>
      b === 'tropical' ? 0 : b === 'atoll' ? 1 : b === 'volcanic' ? 2 : 3;

    // Evaluate continuous heightfield across the 65x65 tile lattice
    for (let gy = 0; gy < STRIDE; gy++) {
      const wy = wyBase + gy * CELL_SIZE;
      for (let gx = 0; gx < STRIDE; gx++) {
        const wx = wxBase + gx * CELL_SIZE;
        let bestElev = -36;
        let bestBiomeCode = biomeCode(features[0].biome);

        // Cheap coarse proximity reject before any noise evaluation
        let nearAny = false;
        for (let fi = 0; fi < features.length; fi++) {
          const f = features[fi];
          const reach = f.radius * Math.max(f.elongX, f.elongY) * 1.65 + 110;
          const dx0 = wx - f.x;
          const dy0 = wy - f.y;
          if (dx0 * dx0 + dy0 * dy0 <= reach * reach) {
            nearAny = true;
            break;
          }
        }

        if (nearAny) {
          const warpX = (valueNoise2D(wx * 0.0024 + 5.1, wy * 0.0024 - 3.4, this.seed + 503) - 0.5) * 88;
          const warpY = (valueNoise2D(wx * 0.0024 - 8.2, wy * 0.0024 + 7.6, this.seed + 607) - 0.5) * 88;

          for (let fi = 0; fi < features.length; fi++) {
            const f = features[fi];
            const dx = wx + warpX - f.x;
            const dy = wy + warpY - f.y;
            const rx = (dx * f.cosRot + dy * f.sinRot) * f.elongX;
            const ry = (-dx * f.sinRot + dy * f.cosRot) * f.elongY;
            const distSq = rx * rx + ry * ry;
            const maxR = f.radius * 1.62;
            if (distSq > maxR * maxR) continue;

            const norm = Math.sqrt(distSq) / f.radius;
            const n = fbm3(wx * 0.0055, wy * 0.0055, f.seed + 19);
            const detail = valueNoise2D(wx * 0.021, wy * 0.021, f.seed + 71) - 0.5;

            const coastal = 1 - norm * (0.94 + (0.5 - n) * 0.34);
            let rawH: number;
            if (coastal <= 0) {
              rawH = Math.max(-36, coastal * 92);
            } else {
              const shape = Math.pow(coastal, 0.92);
              rawH = shape * f.peakH * (0.72 + n * 0.55) + detail * 6.5;

              if (f.plateau && rawH > 42) {
                const cap = f.peakH * 0.68;
                if (rawH > cap) {
                  rawH = cap + (rawH - cap) * 0.16;
                }
              }
              if (f.caldera && norm < 0.24) {
                const rim = 1 - norm / 0.24;
                rawH -= rim * f.peakH * 0.42;
              }

              const step = 6.0;
              const terraced = Math.floor(rawH / step) * step;
              rawH = rawH * 0.72 + terraced * 0.28;
            }

            if (rawH > bestElev) {
              bestElev = rawH;
              if (rawH > 0) {
                dominantBiome = f.biome;
                bestBiomeCode = biomeCode(f.biome);
              }
            }
          }
        }

        const idx = gy * STRIDE + gx;
        elev[idx] = bestElev;
        const clampedH = bestElev > 0 ? Math.min(MAX_WORLD_HEIGHT, bestElev) : 0;
        heights[idx] = clampedH;
        cellBiome[idx] = bestBiomeCode;
        if (clampedH > maxLand) maxLand = clampedH;
      }
    }

    // Bake unit normals, organic foliage material & micro-grain once per tile (eliminates 4 bilinear lookups per pixel!)
    if (maxLand > 0) {
      const twoCell = CELL_SIZE * 2;
      for (let gy = 0; gy < STRIDE; gy++) {
        const wy = wyBase + gy * CELL_SIZE;
        const gyD = gy > 0 ? gy - 1 : 0;
        const gyU = gy < STRIDE - 1 ? gy + 1 : STRIDE - 1;
        for (let gx = 0; gx < STRIDE; gx++) {
          const idx = gy * STRIDE + gx;
          const hz = heights[idx];
          if (hz <= 0) {
            lightNz[idx] = 1;
            continue;
          }
          const wx = wxBase + gx * CELL_SIZE;
          const gxL = gx > 0 ? gx - 1 : 0;
          const gxR = gx < STRIDE - 1 ? gx + 1 : STRIDE - 1;
          const nx = heights[gy * STRIDE + gxL] - heights[gy * STRIDE + gxR];
          const ny = heights[gyD * STRIDE + gx] - heights[gyU * STRIDE + gx];
          const nz = twoCell;
          const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
          lightNx[idx] = nx * invLen;
          lightNy[idx] = ny * invLen;
          lightNz[idx] = nz * invLen;
          const slope = 1 - nz * invLen;

          // Continuous organic noise for forest groves (zero blocky squares!)
          const groveNoise = fbm3(wx * 0.012 + 3.1, wy * 0.012 - 2.7, this.seed + 811);
          const fineGrain = (fastHashInt(tx * 64 + gx, ty * 64 + gy, 17) - 0.5) * 0.16;
          grain[idx] = fineGrain;

          const b = cellBiome[idx];
          if (hz < 3.6 && slope < 0.27) {
            matId[idx] = b === 3 && groveNoise > 0.45 ? MAT_ROCK : MAT_SAND;
          } else if (slope > 0.24) {
            matId[idx] = b === 2 && hz > 54 && groveNoise > 0.56 ? MAT_LAVA : MAT_ROCK;
          } else if (b === 3) {
            matId[idx] = hz > 56 ? MAT_SNOW : slope > 0.14 || hz > 24 ? MAT_ROCK : MAT_GRASS;
          } else if (b === 2) {
            matId[idx] = hz > 64 && groveNoise > 0.55 ? MAT_LAVA : hz > 32 ? MAT_ROCK : MAT_FOREST;
          } else if (b === 1) {
            matId[idx] =
              hz < 8.5 ? MAT_SAND : hz > 48 ? MAT_ROCK : groveNoise > 0.56 ? MAT_FOREST : MAT_GRASS;
          } else {
            matId[idx] =
              hz > 76 ? MAT_SNOW : hz > 54 ? MAT_ROCK : groveNoise > 0.53 ? MAT_FOREST : MAT_GRASS;
          }
        }
      }
    }

    // Build conservative 8x8 blockMaxH (each block covers cells [bx*8 .. (bx+1)*8] inclusive of right/bottom border!)
    for (let by = 0; by < 8; by++) {
      for (let bx = 0; bx < 8; bx++) {
        let bMax = 0;
        const cyStart = by * 8;
        const cyEnd = cyStart + 8;
        const cxStart = bx * 8;
        const cxEnd = cxStart + 8;
        for (let cy = cyStart; cy <= cyEnd; cy++) {
          const rowOff = cy * STRIDE;
          for (let cx = cxStart; cx <= cxEnd; cx++) {
            const h = heights[rowOff + cx];
            if (h > bMax) bMax = h;
          }
        }
        blockMaxH[(by << 3) | bx] = bMax;
      }
    }

    const tile = new TerrainTile(
      tx,
      ty,
      elev,
      heights,
      matId,
      lightNx,
      lightNy,
      lightNz,
      grain,
      blockMaxH,
      dominantBiome,
      maxLand
    );
    if (this.tileCache.size > 1800) {
      this.tileCache.clear();
    }
    this.tileCache.set(key, tile);
    return tile;
  }

  prepareRenderWindow(centerX: number, centerY: number, viewDistance: number): RenderTileGrid {
    const centerTX = Math.floor(centerX / TILE_SIZE);
    const centerTY = Math.floor(centerY / TILE_SIZE);
    const rad = Math.ceil(viewDistance / TILE_SIZE) + 1;
    const dim = rad * 2 + 1;
    const originTX = centerTX - rad;
    const originTY = centerTY - rad;

    if (
      this.cachedWindow &&
      this.cachedWindow.originTX === originTX &&
      this.cachedWindow.originTY === originTY &&
      this.cachedWindow.dim === dim
    ) {
      return this.cachedWindow;
    }

    const tiles = new Array<TerrainTile | null>(dim * dim);
    for (let dy = 0; dy < dim; dy++) {
      const ty = originTY + dy;
      const row = dy * dim;
      for (let dx = 0; dx < dim; dx++) {
        tiles[row + dx] = this.getTile(originTX + dx, ty);
      }
    }

    this.cachedWindow = { originTX, originTY, dim, tiles };
    return this.cachedWindow;
  }

  getHeightAt(wx: number, wy: number): number {
    const tx = Math.floor(wx / TILE_SIZE);
    const ty = Math.floor(wy / TILE_SIZE);
    const tile = this.getTile(tx, ty);
    if (!tile || tile.tileMaxH <= 0) return 0;
    return tile.sampleHeightLocal(wx - tile.worldX, wy - tile.worldY);
  }

  getBiomeAt(wx: number, wy: number): IslandBiome {
    const tx = Math.floor(wx / TILE_SIZE);
    const ty = Math.floor(wy / TILE_SIZE);
    const tile = this.getTile(tx, ty);
    return tile ? tile.biome : 'tropical';
  }
}
