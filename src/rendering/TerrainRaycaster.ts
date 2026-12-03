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
  TILE_CELLS,
  TILE_SIZE,
  type RenderTileGrid,
  type TerrainAtlas,
  type TerrainTile,
} from '../world/TerrainAtlas';
import { BAYER_8X8, ditherRamp } from './Dither';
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

const SIN_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  SIN_LUT[i] = Math.sin((i / 256) * Math.PI * 2);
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
  const gcx = (wx - tile.worldX) * INV_CELL_SIZE;
  const gcy = (wy - tile.worldY) * INV_CELL_SIZE;
  const ix = gcx < 0 ? 0 : gcx >= TILE_CELLS ? TILE_CELLS - 1 : gcx | 0;
  const iy = gcy < 0 ? 0 : gcy >= TILE_CELLS ? TILE_CELLS - 1 : gcy | 0;
  const fx = gcx - ix;
  const fy = gcy - iy;
  const idx = iy * STRIDE + ix;
  const heights = tile.heights;
  const h00 = heights[idx];
  const h10 = heights[idx + 1];
  const h01 = heights[idx + STRIDE];
  const h11 = heights[idx + STRIDE + 1];
  const h0 = h00 + (h10 - h00) * fx;
  const h1 = h01 + (h11 - h01) * fx;
  return h0 + (h1 - h0) * fy;
}

export class TerrainRaycaster {
  depthBuffer: Float32Array = new Float32Array(GAME_CONFIG.INTERNAL_WIDTH * GAME_CONFIG.INTERNAL_HEIGHT);
  private readonly shadowMask = new Uint8Array(SHADOW_GRID_RES * SHADOW_GRID_RES);
  private shadowOriginX = 0;
  private shadowOriginY = 0;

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
    this.shadowOriginX = Math.floor(centerX * INV_SHADOW_CELL) * SHADOW_CELL_SIZE - SHADOW_HALF_SPAN;
    this.shadowOriginY = Math.floor(centerY * INV_SHADOW_CELL) * SHADOW_CELL_SIZE - SHADOW_HALF_SPAN;
    this.shadowMask.fill(0);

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
    const cloudShadowAbgr = pal.cloudShadowAbgr;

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

    this.buildCloudShadowMask(camera.position.x, camera.position.y, clouds, sunX, sunY, sunZ);
    const shadowMask = this.shadowMask;
    const shadowOrigX = this.shadowOriginX;
    const shadowOrigY = this.shadowOriginY;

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
          pixels[idx] = ditherRamp(skyRamp, skyT < 0 ? 0 : skyT > 1 ? 1 : skyT, sx, sy);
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

            const step = t < 220 ? 5.0 : t < 950 ? t * 0.022 : t < 2500 ? t * 0.025 : 64;

            if (wz > tile!.blockMaxH[bIdx] + 0.5) {
              const nextT = t + (step > 24 ? step : 24);
              tPrev = t;
              tLastValid = t;
              t = nextT >= tMax && t < tMax - 0.15 ? tMax - 0.05 : nextT;
              continue;
            }

            // Fast bounding-cell test with bilinear verification before accepting hit (eliminates beach comb!)
            const cx = Math.min(TILE_CELLS, Math.max(0, (lx * INV_CELL_SIZE + 0.5) | 0));
            const cy = Math.min(TILE_CELLS, Math.max(0, (ly * INV_CELL_SIZE + 0.5) | 0));
            const hCell = tile!.heights[cy * STRIDE + cx];

            if (wz <= hCell + 4.0) {
              const h = tile!.sampleHeightLocal(lx, ly);
              if (wz <= h) {
                let lo = tPrev;
                let hi = t;
                for (let b = 0; b < 4; b++) {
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
                  } else {
                    lo = mid;
                  }
                }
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
              for (let b = 0; b < 5; b++) {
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
                } else {
                  lo = mid;
                }
              }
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

              const ndotl =
                tile.lightNx[cIdx] * sunX +
                tile.lightNy[cIdx] * sunY +
                tile.lightNz[cIdx] * sunZ;

              let lightT = 0.28 + ndotl * 0.72 + tile.grain[cIdx];
              if (lightT < 0.06) lightT = 0.06;
              else if (lightT > 0.9999) lightT = 0.9999;

              const jx = hx + (bayer - 0.5) * 18;
              const jy = hy + (bayer - 0.5) * 18;
              const sgx = ((jx - shadowOrigX) * INV_SHADOW_CELL) | 0;
              const sgy = ((jy - shadowOrigY) * INV_SHADOW_CELL) | 0;
              if (sgx >= 0 && sgx < SHADOW_GRID_RES && sgy >= 0 && sgy < SHADOW_GRID_RES) {
                const shByte = shadowMask[sgy * SHADOW_GRID_RES + sgx];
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

              const fScaled = (hazeT <= 0 ? 0 : hazeT) * FOG_STEPS_M1;
              const fBase = fScaled | 0;
              const fIdx = fScaled - fBase > bayer && fBase < FOG_STEPS_M1 ? fBase + 1 : fBase;
              const lScaled = lightT * 3;
              const lBase = lScaled | 0;
              const lIdx = lScaled - lBase > bayer && lBase < 3 ? lBase + 1 : lBase;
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
              const gcx = (wx - wTile.worldX) * INV_CELL_SIZE;
              const gcy = (wy - wTile.worldY) * INV_CELL_SIZE;
              const ix = gcx < 0 ? 0 : gcx >= TILE_CELLS ? TILE_CELLS - 1 : gcx | 0;
              const iy = gcy < 0 ? 0 : gcy >= TILE_CELLS ? TILE_CELLS - 1 : gcy | 0;
              const eIdx = iy * STRIDE + ix;
              if (tWater < 650) {
                const fxW = gcx - ix;
                const fyW = gcy - iy;
                const eArr = wTile.elev;
                const e0 = eArr[eIdx] + (eArr[eIdx + 1] - eArr[eIdx]) * fxW;
                const e1 = eArr[eIdx + STRIDE] + (eArr[eIdx + STRIDE + 1] - eArr[eIdx + STRIDE]) * fxW;
                elev = e0 + (e1 - e0) * fyW;
              } else {
                elev = wTile.elev[eIdx];
              }
            }

            let shadow = 0;
            const jx = wx + (bayer - 0.5) * 18;
            const jy = wy + (bayer - 0.5) * 18;
            const sgx = ((jx - shadowOrigX) * INV_SHADOW_CELL) | 0;
            const sgy = ((jy - shadowOrigY) * INV_SHADOW_CELL) | 0;
            if (sgx >= 0 && sgx < SHADOW_GRID_RES && sgy >= 0 && sgy < SHADOW_GRID_RES) {
              shadow = shadowMask[sgy * SHADOW_GRID_RES + sgx] * (1 / 255);
            }

            if (elev > -4.6 && hazeT < 0.85) {
              const sIdx = ((wx * 5.7 + wy * 5.7 - surfPhase) | 0) & 255;
              const foamMetric = elev + SIN_LUT[sIdx] * 0.9;
              if (foamMetric > -2.4 && (foamMetric + 2.4) * (1 / 2.1) > bayer) {
                pixels[idx] = foamAbgr;
                rayX -= stepVX;
                rayY -= stepVY;
                rayZ -= stepVZ;
                continue;
              }
            }

            const glintScale = tWater < 450 ? 0.5 : 0.14;
            const gix = ((wx + WORLD_BIAS) * glintScale) | 0;
            const giy = ((wy + WORLD_BIAS) * glintScale) | 0;
            let gh = (Math.imul(gix, 374761393) + Math.imul(giy, 668265263) + Math.imul(timeTick + 313, 1274126177)) | 0;
            gh = (gh ^ (gh >>> 13)) | 0;
            gh = Math.imul(gh, 1103515245);
            if (shadow < 0.22 && hazeT < 0.68 && (((gh ^ (gh >>> 15)) >>> 0) * (1 / 4294967296)) > 0.994) {
              pixels[idx] = sparkleAbgr;
              rayX -= stepVX;
              rayY -= stepVY;
              rayZ -= stepVZ;
              continue;
            }

            const shallowT = 1 + elev * (1 / 25);
            const useShallow = shallowT > bayer;
            const wIdx1 = ((wx * 2.1 + wy * 1.4 + wavePhase) | 0) & 255;
            let waterLight = 0.52 + SIN_LUT[wIdx1] * 0.08;

            if (shadow > 0.12 && shadow * 0.78 > bayer) {
              waterLight *= 0.22;
            }

            const fScaled = (hazeT <= 0 ? 0 : hazeT) * FOG_STEPS_M1;
            const fBase = fScaled | 0;
            const fIdx = fScaled - fBase > bayer && fBase < FOG_STEPS_M1 ? fBase + 1 : fBase;
            const lScaled = waterLight * 3;
            const lBase = lScaled | 0;
            const lIdx = lScaled - lBase > bayer && lBase < 3 ? lBase + 1 : lBase;
            let col = (useShallow ? lutShallowWater : lutDeepWater)[(fIdx << 2) | lIdx];

            if (shadow > 0.42 && hazeT < 0.65 && shadow * 0.65 > bayer) {
              col = cloudShadowAbgr;
            }
            pixels[idx] = col;
          }
        } else if (rayZ < 0) {
          prevWasSky = false;
          prevHitT = viewDistance;
          pixels[idx] = fogAbgr;
          depthBuf[idx] = viewDistance;
        } else {
          prevWasSky = true;
          const skyT = 1 - rayZ * 2.25;
          pixels[idx] = ditherRamp(skyRamp, skyT < 0 ? 0 : skyT > 1 ? 1 : skyT, sx, sy);
          depthBuf[idx] = 1e9;
        }

        rayX -= stepVX;
        rayY -= stepVY;
        rayZ -= stepVZ;
      }
    }
  }
}
