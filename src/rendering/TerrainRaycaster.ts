import { GAME_CONFIG } from '../core/GameConfig';
import { PixelBuffer } from '../engine/PixelBuffer';
import type { CameraState } from '../types';
import type { WeatherMode } from '../world/Ocean';
import {
  CELL_SIZE,
  MAT_FOREST,
  MAT_LAVA,
  MAT_ROCK,
  MAT_SAND,
  MAT_SNOW,
  MAX_WORLD_HEIGHT,
  STRIDE,
  TERRACE_STEP,
  TILE_CELLS,
  TILE_SIZE,
  type RenderTileGrid,
  type TerrainAtlas,
  type TerrainTile,
} from '../world/TerrainAtlas';
import { BAYER_8X8, DITHER_INV_ZONE, sharpenFracInv } from './Dither';
import { WORLD_FOG_CACHES, WORLD_PALETTES } from './Palette';

export interface CloudShadowCaster {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
}

const SHADOW_GRID_RES = 256;
const SHADOW_WORLD_SPAN = 4096;
const SHADOW_HALF_SPAN = SHADOW_WORLD_SPAN * 0.5;
const SHADOW_CELL_SIZE = SHADOW_WORLD_SPAN / SHADOW_GRID_RES;
const INV_SHADOW_CELL = 1 / SHADOW_CELL_SIZE;
const INV_TILE_SIZE = 1 / TILE_SIZE;
const INV_CELL_SIZE = 1 / CELL_SIZE;
const WORLD_BIAS = 1048576;
const BIAS_TILES = 2048;
const FOG_STEPS_M1 = 9;

/** Sparkle density: tiny everywhere, higher only near the sun's reflection path. */
const SPARKLE_BASE = 0.0004;
const SPARKLE_SUN = 0.0045;
const SPARKLE_MAX_P = SPARKLE_BASE + SPARKLE_SUN;
const SPARKLE_SUN_ALIGN_MIN = 0.82;
const SPARKLE_DASH_CAP = 4096;

const SIN_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  SIN_LUT[i] = Math.sin((i / 256) * Math.PI * 2);
}

/** Bilinear read of the cloud shadow mask (0..255). Out of grid = no shadow. */
function sampleShadowBilinear(mask: Uint8Array, ox: number, oy: number, x: number, y: number): number {
  const gx = (x - ox) * INV_SHADOW_CELL - 0.5;
  const gy = (y - oy) * INV_SHADOW_CELL - 0.5;
  if (gx < 0 || gy < 0 || gx >= SHADOW_GRID_RES - 1 || gy >= SHADOW_GRID_RES - 1) return 0;
  const ix = gx | 0;
  const iy = gy | 0;
  const i = iy * SHADOW_GRID_RES + ix;
  const j = i + SHADOW_GRID_RES;
  // Most samples land in unshadowed cells: bilinear of all-zero corners is 0.
  if (mask[i] === 0 && mask[i + 1] === 0 && mask[j] === 0 && mask[j + 1] === 0) return 0;
  const fx = gx - ix;
  const fy = gy - iy;
  const a = mask[i] + (mask[i + 1] - mask[i]) * fx;
  const b = mask[j] + (mask[j + 1] - mask[j]) * fx;
  return a + (b - a) * fy;
}

function sampleWorldHeightFast(
  tiles: (TerrainTile | null)[],
  originTX: number,
  originTY: number,
  dim: number,
  wx: number,
  wy: number
): number {
  const tx = (((wx + WORLD_BIAS) * INV_TILE_SIZE) | 0) - BIAS_TILES;
  const ty = (((wy + WORLD_BIAS) * INV_TILE_SIZE) | 0) - BIAS_TILES;
  const gx = tx - originTX;
  const gy = ty - originTY;
  if (gx < 0 || gx >= dim || gy < 0 || gy >= dim) return 0;
  const tile = tiles[gy * dim + gx];
  if (!tile || tile.tileMaxH <= 0) return 0;
  // Nearest lattice sample to match the flat terraces / vertical risers.
  const gcx = (wx - tile.worldX) * INV_CELL_SIZE + 0.5;
  const gcy = (wy - tile.worldY) * INV_CELL_SIZE + 0.5;
  const ix = gcx < 0 ? 0 : gcx >= TILE_CELLS ? TILE_CELLS : gcx | 0;
  const iy = gcy < 0 ? 0 : gcy >= TILE_CELLS ? TILE_CELLS : gcy | 0;
  return tile.heights[iy * STRIDE + ix];
}

/** Picks a discrete band color from a packed ABGR ramp without dithering. */
function sampleRampBanded(ramp: readonly number[], t: number): number {
  const n = ramp.length;
  if (n === 0) return 0;
  if (n === 1 || t <= 0) return ramp[0];
  if (t >= 1) return ramp[n - 1];
  const idx = Math.min(n - 1, (t * n) | 0);
  return ramp[idx];
}

export class TerrainRaycaster {
  depthBuffer: Float32Array = new Float32Array(GAME_CONFIG.INTERNAL_WIDTH * GAME_CONFIG.INTERNAL_HEIGHT);
  private readonly shadowMask = new Uint8Array(SHADOW_GRID_RES * SHADOW_GRID_RES);
  private shadowOriginX = 0;
  private shadowOriginY = 0;
  private shadowCenterX = 1e9;
  private shadowCenterY = 1e9;
  private shadowRebuildCounter = 0;
  private shadowAny = false;
  private readonly sparkleList = new Int32Array(SPARKLE_DASH_CAP);

  private ensureDepthSize(size: number): void {
    if (this.depthBuffer.length !== size) {
      this.depthBuffer = new Float32Array(size);
    }
  }

  private buildCloudShadowMask(
    centerX: number,
    centerY: number,
    clouds: readonly CloudShadowCaster[],
    sunX: number,
    sunY: number,
    sunZ: number
  ): void {
    this.shadowCenterX = centerX;
    this.shadowCenterY = centerY;
    this.shadowOriginX = Math.floor(centerX * INV_SHADOW_CELL) * SHADOW_CELL_SIZE - SHADOW_HALF_SPAN;
    this.shadowOriginY = Math.floor(centerY * INV_SHADOW_CELL) * SHADOW_CELL_SIZE - SHADOW_HALF_SPAN;
    this.shadowMask.fill(0);
    this.shadowAny = false;

    if (clouds.length === 0) return;

    const invSunZ = 1 / Math.max(0.25, sunZ);
    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i];
      const drop = Math.max(0, c.z - 15) * invSunZ;
      const sxWorld = c.x - sunX * drop;
      const syWorld = c.y - sunY * drop;

      const rx = c.rx * 0.92;
      const ry = c.ry * 0.92;
      const gx0 = Math.max(0, Math.floor((sxWorld - rx - this.shadowOriginX) * INV_SHADOW_CELL));
      const gx1 = Math.min(SHADOW_GRID_RES - 1, Math.ceil((sxWorld + rx - this.shadowOriginX) * INV_SHADOW_CELL));
      const gy0 = Math.max(0, Math.floor((syWorld - ry - this.shadowOriginY) * INV_SHADOW_CELL));
      const gy1 = Math.min(SHADOW_GRID_RES - 1, Math.ceil((syWorld + ry - this.shadowOriginY) * INV_SHADOW_CELL));

      if (gx1 < 0 || gy1 < 0 || gx0 >= SHADOW_GRID_RES || gy0 >= SHADOW_GRID_RES) continue;

      const invRx2 = 1 / Math.max(1, rx * rx);
      const invRy2 = 1 / Math.max(1, ry * ry);

      for (let gy = gy0; gy <= gy1; gy++) {
        const wy = this.shadowOriginY + (gy + 0.5) * SHADOW_CELL_SIZE;
        const dy = wy - syWorld;
        const dyNorm = dy * dy * invRy2;
        const row = gy * SHADOW_GRID_RES;
        for (let gx = gx0; gx <= gx1; gx++) {
          const wx = this.shadowOriginX + (gx + 0.5) * SHADOW_CELL_SIZE;
          const dx = wx - sxWorld;
          const d2 = dx * dx * invRx2 + dyNorm;
          if (d2 <= 1) {
            const strength = d2 < 0.55 ? 255 : Math.round((1 - (d2 - 0.55) / 0.45) * 255);
            if (strength > this.shadowMask[row + gx]) {
              this.shadowMask[row + gx] = strength;
              this.shadowAny = true;
            }
          }
        }
      }
    }
  }

  render(
    pixelBuffer: PixelBuffer,
    camera: CameraState,
    atlas: TerrainAtlas,
    weather: WeatherMode,
    time: number,
    viewDistance: number,
    clouds: readonly CloudShadowCaster[] = []
  ): void {
    const width = pixelBuffer.width;
    const height = pixelBuffer.height;
    const pixels = pixelBuffer.pixels;
    this.ensureDepthSize(width * height);
    const depthBuf = this.depthBuffer;

    const pal = WORLD_PALETTES[weather];
    const flat = WORLD_FOG_CACHES[weather].flat;
    const fogAbgr = pal.fogAbgr;
    const skyRamp = pal.skyRamp;
    const sunX = pal.sunDir.x;
    const sunY = pal.sunDir.y;
    const sunZ = pal.sunDir.z;
    const foamAbgr = pal.foamAbgr;
    const sparkleAbgr = pal.sparkleAbgr;
    const sparkleK = weather === 'overcast' ? 0.5 : weather === 'storm' ? 0.35 : 1;
    const sparkleList = this.sparkleList;
    let sparkleN = 0;

    const lutSand = flat.sand;
    const lutGrass = flat.grass;
    const lutForest = flat.forest;
    const lutRock = flat.rock;
    const lutSnow = flat.snow;
    const lutLava = flat.lava;
    const lutDeepWater = flat.deepWater;
    const lutShallowWater = flat.shallowWater;

    const windowGrid: RenderTileGrid = atlas.prepareRenderWindow(
      camera.position.x,
      camera.position.y,
      viewDistance
    );
    const { originTX, originTY, dim, tiles } = windowGrid;

    if (
      this.shadowRebuildCounter++ % 3 === 0 ||
      Math.abs(camera.position.x - this.shadowCenterX) > 64 ||
      Math.abs(camera.position.y - this.shadowCenterY) > 64
    ) {
      this.buildCloudShadowMask(camera.position.x, camera.position.y, clouds, sunX, sunY, sunZ);
    }
    const shadowMask = this.shadowMask;
    const shadowOrigX = this.shadowOriginX;
    const shadowOrigY = this.shadowOriginY;
    const shadowAny = this.shadowAny;

    const cosY = Math.cos(camera.yaw);
    const sinY = Math.sin(camera.yaw);
    const cosP = Math.cos(camera.pitch);
    const sinP = Math.sin(camera.pitch);
    const cosR = Math.cos(camera.roll);
    const sinR = Math.sin(camera.roll);

    const fx = cosP * sinY;
    const fy = cosP * cosY;
    const fz = sinP;

    const rAx = cosR * cosY + sinR * sinP * sinY;
    const rAy = -cosR * sinY + sinR * sinP * cosY;
    const rAz = -sinR * cosP;

    const uAx = sinR * cosY - cosR * sinP * sinY;
    const uAy = -sinR * sinY - cosR * sinP * cosY;
    const uAz = cosR * cosP;

    const invFocal = 1 / Math.max(1, camera.focalLength);
    const halfW = width * 0.5;
    const halfH = height * 0.5;

    const stepVX = -uAx * invFocal;
    const stepVY = -uAy * invFocal;
    const stepVZ = -uAz * invFocal;

    const camX = camera.position.x;
    const camY = camera.position.y;
    const camZ = camera.position.z;

    const nearPlane: number = GAME_CONFIG.NEAR_PLANE;
    const hazeStart = viewDistance * 0.16;
    const invHazeSpan = 1 / Math.max(1, viewDistance - hazeStart);
    const timeTick = Math.floor(time * 3.0);
    const surfPhase = time * 126;
    const wavePhase = time * 72;
    const maxLandZBound = MAX_WORLD_HEIGHT + 1;
    const minUpSlope = (maxLandZBound - camZ) / viewDistance;

    // Conservative coherent start backoff factor along bottom-to-top column sweep
    const absSinR = Math.abs(sinR);
    const colBackoff = absSinR < 0.02 ? 0.96 : Math.max(0.78, 0.95 - absSinR * 0.22);

    // Outer loop over columns (sx) going bottom-to-top (sy = height-1 .. 0) for ray-distance coherency!
    for (let sx = 0; sx < width; sx++) {
      const u = (sx - halfW) * invFocal;
      const baseV = (halfH - (height - 1)) * invFocal;

      let rayX = fx + rAx * u + uAx * baseV;
      let rayY = fy + rAy * u + uAy * baseV;
      let rayZ = fz + rAz * u + uAz * baseV;

      let prevHitT = nearPlane;
      let prevWasSky = false;

      for (let sy = height - 1; sy >= 0; sy--) {
        const idx = sy * width + sx;

        // 1. Sky fast-reject (if previous pixel below already entered clear sky cleanly above hills with small roll, fast fill!)
        if (
          (prevWasSky && absSinR < 0.02 && rayZ > 0) ||
          (rayZ > minUpSlope && (camZ > maxLandZBound || rayZ >= 0.34))
        ) {
          prevWasSky = true;
          const skyT = 1 - rayZ * 2.25;
          pixels[idx] = sampleRampBanded(skyRamp, skyT < 0 ? 0 : skyT > 1 ? 1 : skyT);
          depthBuf[idx] = 1e9;
          rayX -= stepVX;
          rayY -= stepVY;
          rayZ -= stepVZ;
          continue;
        }

        let tMin = nearPlane;
        let tMax = viewDistance;
        let hasWater = false;
        let tWater = 1e9;

        if (rayZ < -0.00025) {
          tWater = camZ / -rayZ;
          if (tWater <= viewDistance) {
            hasWater = true;
            tMax = tWater;
          }
          if (camZ > maxLandZBound) {
            const tEnter = (camZ - maxLandZBound) / -rayZ;
            if (tEnter > tMin) tMin = tEnter;
          }
        } else if (rayZ > 0.00025) {
          if (camZ < maxLandZBound) {
            const tExit = (maxLandZBound - camZ) / rayZ;
            if (tExit < tMax) tMax = tExit;
          } else {
            tMax = -1;
          }
        }

        // 2. Coherent DDA Heightfield Ray-March starting near previous vertical hit
        let hit = false;
        let hitT = tMax;
        // Height gained across the hit: >0 means the ray entered a higher terrace
        // from the side (riser face), ~0 means it descended onto a flat top.
        let hitRise = 0;
        let tLastValid = tMin;

        if (tMax > tMin) {
          const invRX = Math.abs(rayX) > 1e-6 ? 1 / rayX : 1e9;
          const invRY = Math.abs(rayY) > 1e-6 ? 1 / rayY : 1e9;

          let t = prevHitT * colBackoff;
          if (t < tMin) t = tMin;
          if (t > tMax) t = tMin;

          // Safety rewind if roll tilted ray directly inside terrain at coherent start
          if (t > tMin) {
            let sx0 = camX + rayX * t;
            let sy0 = camY + rayY * t;
            let sz0 = camZ + rayZ * t;
            let tries = 0;
            while (tries < 6 && sz0 <= sampleWorldHeightFast(tiles, originTX, originTY, dim, sx0, sy0)) {
              t = t * 0.72;
              if (t <= tMin) {
                t = tMin;
                break;
              }
              sx0 = camX + rayX * t;
              sy0 = camY + rayY * t;
              sz0 = camZ + rayZ * t;
              tries++;
            }
          }

          let tPrev = t;
          tLastValid = t;

          while (t < tMax) {
            const wx = camX + rayX * t;
            const wy = camY + rayY * t;
            const wz = camZ + rayZ * t;
            const tx = (((wx + WORLD_BIAS) * INV_TILE_SIZE) | 0) - BIAS_TILES;
            const ty = (((wy + WORLD_BIAS) * INV_TILE_SIZE) | 0) - BIAS_TILES;
            const gx = tx - originTX;
            const gy = ty - originTY;

            if (gx < 0 || gx >= dim || gy < 0 || gy >= dim) {
              tPrev = t;
              tLastValid = t;
              t += 64;
              continue;
            }

            const tile = tiles[gy * dim + gx];
            if (!tile || tile.tileMaxH <= 0 || wz > tile.tileMaxH + 0.5) {
              const nextX = rayX >= 0 ? (tx + 1) * TILE_SIZE : tx * TILE_SIZE;
              const nextY = rayY >= 0 ? (ty + 1) * TILE_SIZE : ty * TILE_SIZE;
              const tEx = (nextX - camX) * invRX;
              const tEy = (nextY - camY) * invRY;
              const tExit = (tEx < tEy ? tEx : tEy) + 1.0;

              if (!tile || tile.tileMaxH <= 0) {
                tPrev = t;
                tLastValid = t;
                t = tExit > t + 8 ? tExit : t + 24;
                continue;
              }
              if (camZ + rayZ * tExit > tile.tileMaxH + 0.5) {
                tPrev = t;
                tLastValid = t;
                t = tExit > t + 8 ? tExit : t + 24;
                continue;
              }
            }

            const lx = wx - tile!.worldX;
            const ly = wy - tile!.worldY;
            const bx = (lx * (1 / 64)) | 0;
            const by = (ly * (1 / 64)) | 0;
            const bIdx =
              ((by < 0 ? 0 : by > 7 ? 7 : by) << 3) |
              (bx < 0 ? 0 : bx > 7 ? 7 : bx);

            const step = t < 200 ? 6.0 : t < 900 ? t * 0.03 : t < 2400 ? t * 0.04 : 96;

            if (wz > tile!.blockMaxH[bIdx] + 0.5) {
              const nextT = t + (step > 24 ? step : 24);
              tPrev = t;
              tLastValid = t;
              t = nextT >= tMax && t < tMax - 0.15 ? tMax - 0.05 : nextT;
              continue;
            }

            // Fast bounding-cell test with terrace verification before accepting hit (eliminates beach comb!)
            const cx = Math.min(TILE_CELLS, Math.max(0, (lx * INV_CELL_SIZE + 0.5) | 0));
            const cy = Math.min(TILE_CELLS, Math.max(0, (ly * INV_CELL_SIZE + 0.5) | 0));
            const hCell = tile!.heights[cy * STRIDE + cx];

            if (wz <= hCell + 4.0) {
              const h = tile!.sampleHeightLocal(lx, ly);
              if (wz <= h) {
                let lo = tPrev;
                let hi = t;
                // Heights at lo/hi cached from the search itself (mh at each
                // moved bound); NaN = not sampled yet, sampled once below.
                let hLo = NaN;
                let hHi = NaN;
                for (let b = 0; b < 3; b++) {
                  const mid = (lo + hi) * 0.5;
                  const mh = sampleWorldHeightFast(
                    tiles,
                    originTX,
                    originTY,
                    dim,
                    camX + rayX * mid,
                    camY + rayY * mid
                  );
                  if (camZ + rayZ * mid <= mh) {
                    hi = mid;
                    hHi = mh;
                  } else {
                    lo = mid;
                    hLo = mh;
                  }
                }
                hitRise =
                  (Number.isNaN(hHi)
                    ? sampleWorldHeightFast(tiles, originTX, originTY, dim, camX + rayX * hi, camY + rayY * hi)
                    : hHi) -
                  (Number.isNaN(hLo)
                    ? sampleWorldHeightFast(tiles, originTX, originTY, dim, camX + rayX * lo, camY + rayY * lo)
                    : hLo);
                hit = true;
                hitT = hi;
                break;
              }
            }

            tPrev = t;
            tLastValid = t;
            t += step;
          }

          // Final shoreline guarantee: if ray reached water plane inside land (h > 0), resolve exact shoreline hit!
          if (!hit && hasWater) {
            const hWater = sampleWorldHeightFast(
              tiles,
              originTX,
              originTY,
              dim,
              camX + rayX * tWater,
              camY + rayY * tWater
            );
            if (hWater > 0.02) {
              let lo = Math.max(tMin, tLastValid - 28);
              let hi = tWater;
              let hLo = NaN;
              let hHi = hWater;
              for (let b = 0; b < 3; b++) {
                const mid = (lo + hi) * 0.5;
                const mh = sampleWorldHeightFast(
                  tiles,
                  originTX,
                  originTY,
                  dim,
                  camX + rayX * mid,
                  camY + rayY * mid
                );
                if (camZ + rayZ * mid <= mh) {
                  hi = mid;
                  hHi = mh;
                } else {
                  lo = mid;
                  hLo = mh;
                }
              }
              hitRise =
                hHi -
                (Number.isNaN(hLo)
                  ? sampleWorldHeightFast(tiles, originTX, originTY, dim, camX + rayX * lo, camY + rayY * lo)
                  : hLo);
              hit = true;
              hitT = hi;
            }
          }
        }

        const bayer = BAYER_8X8[((sy & 7) << 3) | (sx & 7)];

        // 3. Shade Pixel (Land / Ocean / Horizon / Sky)
        if (hit) {
          prevWasSky = false;
          prevHitT = hitT;
          const hx = camX + rayX * hitT;
          const hy = camY + rayY * hitT;
          const hazeT = (hitT - hazeStart) * invHazeSpan;
          depthBuf[idx] = hitT;

          if (hazeT >= 0.985) {
            pixels[idx] = fogAbgr;
          } else {
            const htx = (((hx + WORLD_BIAS) * INV_TILE_SIZE) | 0) - BIAS_TILES;
            const hty = (((hy + WORLD_BIAS) * INV_TILE_SIZE) | 0) - BIAS_TILES;
            const hgx = htx - originTX;
            const hgy = hty - originTY;
            const tile = hgx >= 0 && hgx < dim && hgy >= 0 && hgy < dim ? tiles[hgy * dim + hgx] : null;

            if (!tile) {
              pixels[idx] = fogAbgr;
            } else {
              const gcx = (hx - tile.worldX) * INV_CELL_SIZE;
              const gcy = (hy - tile.worldY) * INV_CELL_SIZE;
              const ix = gcx < 0 ? 0 : gcx >= TILE_CELLS ? TILE_CELLS - 1 : gcx | 0;
              const iy = gcy < 0 ? 0 : gcy >= TILE_CELLS ? TILE_CELLS - 1 : gcy | 0;
              const cIdx = iy * STRIDE + ix;

              // Voxel face shading: terrace tops are flat (normal straight up, one
              // solid band), riser faces are forced darker so stacked layers read
              // as separate cubes from any angle — sun-facing sides included.
              // One light band is 1/3 of lightT*3, so subtract a full band (two for
              // multi-step cliffs) to guarantee the side lands a band below the top.
              let lightT = 0.28 + sunZ * 0.72;
              if (hitRise > 0.5) {
                lightT -= hitRise > TERRACE_STEP * 1.5 ? 0.67 : 0.34;
              }
              if (lightT < 0.06) lightT = 0.06;
              else if (lightT > 0.9999) lightT = 0.9999;

              if (shadowAny) {
                const shByte = sampleShadowBilinear(shadowMask, shadowOrigX, shadowOrigY, hx, hy);
                if (shByte > 36) {
                  lightT *= 1 - shByte * (0.54 / 255);
                }
              }

              const mId = tile.matId[cIdx];
              const lut =
                mId === MAT_SAND
                  ? lutSand
                  : mId === MAT_FOREST
                    ? lutForest
                    : mId === MAT_ROCK
                      ? lutRock
                      : mId === MAT_SNOW
                        ? lutSnow
                        : mId === MAT_LAVA
                          ? lutLava
                          : lutGrass;

              // Hard banding on land (no Bayer dithering): each terrace is a flat
              // solid colour; fog/light step cleanly at band midpoints.
              const fScaled = (hazeT <= 0 ? 0 : hazeT) * FOG_STEPS_M1;
              const fIdx = Math.min(FOG_STEPS_M1, Math.floor(fScaled + 0.5));
              const lIdx = Math.min(3, Math.floor(lightT * 3 + 0.5));
              pixels[idx] = lut[(fIdx << 2) | lIdx];
            }
          }
        } else if (hasWater) {
          prevWasSky = false;
          prevHitT = tWater;
          const wx = camX + rayX * tWater;
          const wy = camY + rayY * tWater;
          const hazeT = (tWater - hazeStart) * invHazeSpan;
          depthBuf[idx] = tWater;

          if (hazeT >= 0.985) {
            pixels[idx] = fogAbgr;
          } else {
            const wtx = (((wx + WORLD_BIAS) * INV_TILE_SIZE) | 0) - BIAS_TILES;
            const wty = (((wy + WORLD_BIAS) * INV_TILE_SIZE) | 0) - BIAS_TILES;
            const wgx = wtx - originTX;
            const wgy = wty - originTY;
            const wTile = wgx >= 0 && wgx < dim && wgy >= 0 && wgy < dim ? tiles[wgy * dim + wgx] : null;

            let elev = -36;
            if (wTile) {
              // Nearest cell: shallow-water bands follow the same blocky terraces as the land.
              const gcx = (wx - wTile.worldX) * INV_CELL_SIZE + 0.5;
              const gcy = (wy - wTile.worldY) * INV_CELL_SIZE + 0.5;
              const ix = gcx < 0 ? 0 : gcx >= TILE_CELLS ? TILE_CELLS : gcx | 0;
              const iy = gcy < 0 ? 0 : gcy >= TILE_CELLS ? TILE_CELLS : gcy | 0;
              elev = wTile.elev[iy * STRIDE + ix];
            }

            const shadow = shadowAny
              ? sampleShadowBilinear(shadowMask, shadowOrigX, shadowOrigY, wx, wy) * (1 / 255)
              : 0;

            if (elev > -4.6 && hazeT < 0.85) {
              const sIdx = ((wx * 5.7 + wy * 5.7 - surfPhase) | 0) & 255;
              const foamMetric = elev + SIN_LUT[sIdx] * 0.9;
              if (
                foamMetric > -2.4 &&
                sharpenFracInv((foamMetric + 2.4) * (1 / 2.1), DITHER_INV_ZONE.foam) > bayer
              ) {
                pixels[idx] = foamAbgr;
                rayX -= stepVX;
                rayY -= stepVY;
                rayZ -= stepVZ;
                continue;
              }
            }

            // Sparse sparkles: rare overall, denser only along the sun's reflection path.
            if (shadow < 0.22 && hazeT < 0.4) {
              const glintScale = tWater < 450 ? 0.5 : 0.14;
              const gix = ((wx + WORLD_BIAS) * glintScale) | 0;
              const giy = ((wy + WORLD_BIAS) * glintScale) | 0;
              let gh =
                (Math.imul(gix, 374761393) + Math.imul(giy, 668265263) + Math.imul(timeTick + 313, 1274126177)) | 0;
              gh = (gh ^ (gh >>> 13)) | 0;
              gh = Math.imul(gh, 1103515245);
              const rnd = ((gh ^ (gh >>> 15)) >>> 0) * (1 / 4294967296);
              if (rnd > 1 - SPARKLE_MAX_P * sparkleK) {
                const invLen = 1 / Math.sqrt(rayX * rayX + rayY * rayY + rayZ * rayZ);
                const align = (rayX * sunX + rayY * sunY - rayZ * sunZ) * invLen;
                let boost = align > SPARKLE_SUN_ALIGN_MIN ? (align - SPARKLE_SUN_ALIGN_MIN) * 5.5 : 0;
                if (boost > 1) boost = 1;
                if (rnd > 1 - (SPARKLE_BASE + SPARKLE_SUN * boost) * sparkleK) {
                  pixels[idx] = sparkleAbgr;
                  if (sparkleN < SPARKLE_DASH_CAP) sparkleList[sparkleN++] = idx;
                  rayX -= stepVX;
                  rayY -= stepVY;
                  rayZ -= stepVZ;
                  continue;
                }
              }
            }

            // Water color on one combined 8-step ramp: deep 0..3, shallow 4..7.
            // Open sea rests at deep step 2; shore depth raises it; big flat patches lower it.
            let shallowT = 1 + elev * (1 / 25);
            if (shallowT < 0) shallowT = 0;
            else if (shallowT > 1) shallowT = 1;
            let pos = 2 + shallowT * 5;

            const patchFade = hazeT > 0.5 ? 0 : 1 - hazeT * 2;
            if (patchFade > 0) {
              // Domain-warped sines -> large irregular blobs instead of a regular lattice.
              const pc = SIN_LUT[((wx * 0.35 - wy * 0.45 + 41) | 0) & 255];
              const pa = SIN_LUT[((wx * 1.3 + wy * 0.7 + wavePhase * 0.35 + pc * 48) | 0) & 255];
              const pb = SIN_LUT[((wy * 1.1 - wx * 0.6 - wavePhase * 0.2 + 97 - pc * 36) | 0) & 255];
              const field = pa * pb * 0.6 + pc * 0.4;
              if (field > 0.3) pos -= (field - 0.3) * 2.6 * (1 - shallowT) * patchFade;
            }

            if (shadow > 0.15 && sharpenFracInv(shadow, DITHER_INV_ZONE.shadow) > bayer) {
              pos -= 1.4;
            }

            if (pos < 0) pos = 0;
            const pBase = pos | 0;
            const pIdx = sharpenFracInv(pos - pBase, DITHER_INV_ZONE.water) > bayer && pBase < 7 ? pBase + 1 : pBase;

            const fScaled = (hazeT <= 0 ? 0 : hazeT) * FOG_STEPS_M1;
            const fBase = fScaled | 0;
            const fIdx =
              sharpenFracInv(fScaled - fBase, DITHER_INV_ZONE.fog) > bayer && fBase < FOG_STEPS_M1 ? fBase + 1 : fBase;
            pixels[idx] = (pIdx < 4 ? lutDeepWater : lutShallowWater)[(fIdx << 2) | (pIdx & 3)];
          }
        } else if (rayZ < 0) {
          prevWasSky = false;
          prevHitT = viewDistance;
          pixels[idx] = fogAbgr;
          depthBuf[idx] = viewDistance;
        } else {
          prevWasSky = true;
          const skyT = 1 - rayZ * 2.25;
          pixels[idx] = sampleRampBanded(skyRamp, skyT < 0 ? 0 : skyT > 1 ? 1 : skyT);
          depthBuf[idx] = 1e9;
        }

        rayX -= stepVX;
        rayY -= stepVY;
        rayZ -= stepVZ;
      }
    }

    // Widen each sparkle into a short horizontal dash (2x1) on the same water surface.
    for (let i = 0; i < sparkleN; i++) {
      const si = sparkleList[i];
      if ((si % width) >= width - 1) continue;
      const di = si + 1;
      const d0 = depthBuf[si];
      if (Math.abs(depthBuf[di] - d0) > d0 * 0.04) continue;
      if (pixels[di] === foamAbgr) continue;
      pixels[di] = sparkleAbgr;
    }
  }
}
