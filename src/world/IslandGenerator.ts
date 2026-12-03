import { hash2D } from '../core/Random';
import { projectPoint } from '../engine/Projection';
import { TERRAIN_PALETTE } from '../sprites/SpritePalette';
import type { CameraState, IslandChunk, RenderableItem } from '../types';
import { clamp } from '../utils/MathUtils';
import { fbm2D } from '../utils/Noise';

export type LodLevel = 'near' | 'medium' | 'far';

export function selectTerrainLod(depth: number): LodLevel {
  if (depth < 900) return 'near';
  if (depth < 1800) return 'medium';
  return 'far';
}

export interface TerrainCell {
  worldX: number;
  worldY: number;
  height: number;
  level: number;
  isShoreline: boolean;
  isCoarse2: boolean;
  isCoarse4: boolean;
  jitterX: number;
  jitterY: number;
  hasTree: boolean;
  top: string;
  side: string;
  tree: number;
}

const LEVEL_HEIGHTS = [0, 4, 10, 17, 25, 34, 44, 55, 67, 79, 91, 103] as const;
const RAMP = ['', '#e8d08e', '#8cc863', '#78b852', '#64a548', '#528f3d', '#3a7a34', '#2f6a2d', '#7b8794', '#6b7785', '#a8b2bd', '#e8eef5'];
const SUN = { x: -0.6, y: -0.5 };
function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const m = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${m(n >> 16)},${m((n >> 8) & 255)},${m(n & 255)})`;
}


export function generateIslandChunk(
  seed: number,
  size = 68,
  cellSize = 18,
  worldX = 0,
  worldY = 0
): IslandChunk {
  const heightmap: number[][] = [];
  const half = size / 2;

  for (let gy = 0; gy < size; gy++) {
    const row: number[] = [];
    for (let gx = 0; gx < size; gx++) {
      const nx = (gx - half) / half;
      const ny = (gy - half) / half;
      const dist = Math.sqrt(nx * nx + ny * ny);

      // Scale noise coordinates by cellSize so finer grids preserve island proportions
      const ns = cellSize / 14;
      const sx = gx * ns;
      const sy = gy * ns;

      // Domain warp for organic coastline
      const warpX = fbm2D(sx * 0.06, sy * 0.06, seed + 17, 3) - 0.5;
      const warpY = fbm2D(sx * 0.06 + 5.2, sy * 0.06 + 1.3, seed + 53, 3) - 0.5;
      const elevationNoise = fbm2D(
        (sx + warpX * 10) * 0.075,
        (sy + warpY * 10) * 0.075,
        seed,
        4
      );

      const radialFalloff = clamp(1 - dist * 1.08, -0.4, 1);
      const raw = radialFalloff * 0.72 + (elevationNoise - 0.38) * 0.78;

      const level = raw > 0.1 ? clamp(1 + Math.floor((raw - 0.1) / 0.065), 1, 11) : 0;
      row.push(level);
    }
    heightmap.push(row);
  }

  return {
    id: `island_${worldX}_${worldY}_${seed}`,
    worldX,
    worldY,
    seed,
    size,
    cellSize,
    heightmap,
  };
}

export class IslandTerrain {
  readonly chunk: IslandChunk;
  private readonly cells: TerrainCell[] = [];

  constructor(seed: number, size = 68, cellSize = 18, worldX = 0, worldY = 0) {
    this.chunk = generateIslandChunk(seed, size, cellSize, worldX, worldY);
    this.buildCells();
  }

  private buildCells(): void {
    const { size, cellSize, heightmap, seed, worldX, worldY } = this.chunk;
    const halfWorld = (size * cellSize) / 2;

    for (let gy = 0; gy < size; gy++) {
      for (let gx = 0; gx < size; gx++) {
        const level = heightmap[gy][gx];
        if (level === 0) continue;

        const isShoreline =
          level === 1 &&
          (gy === 0 ||
            gy === size - 1 ||
            gx === 0 ||
            gx === size - 1 ||
            heightmap[gy - 1][gx] === 0 ||
            heightmap[gy + 1][gx] === 0 ||
            heightmap[gy][gx - 1] === 0 ||
            heightmap[gy][gx + 1] === 0);

        const jitterX = (hash2D(gx, gy, seed + 311) - 0.5) * cellSize * 0.28;
        const jitterY = (hash2D(gx, gy, seed + 617) - 0.5) * cellSize * 0.28;
        const hasTree =
          level >= 2 && level <= 7 && hash2D(gx, gy, seed + 991) > 0.62;
        const g = (x: number, y: number) => (heightmap[y]?.[x] ?? 0);
        const slope = (g(gx - 1, gy) - g(gx + 1, gy)) * SUN.x + (g(gx, gy - 1) - g(gx, gy + 1)) * SUN.y;
        const lum = 1 + Math.max(-0.28, Math.min(0.28, slope * 0.07)) + (hash2D(gx, gy, seed + 5) - 0.5) * 0.12;
        const ramp = RAMP[level];

        this.cells.push({
          worldX: worldX - halfWorld + (gx + 0.5) * cellSize + jitterX,
          worldY: worldY - halfWorld + (gy + 0.5) * cellSize + jitterY,
          height: LEVEL_HEIGHTS[level],
          level,
          isShoreline,
          isCoarse2: (gx & 1) === 0 && (gy & 1) === 0,
          isCoarse4: (gx & 3) === 0 && (gy & 3) === 0,
          jitterX,
          jitterY,
          hasTree,
          top: shade(ramp, lum),
          side: shade(ramp, lum * 0.58),
          tree: hash2D(gx, gy, seed + 77),
        });
      }
    }
  }

  getHeightAt(x: number, y: number): number {
    const { size, cellSize, heightmap, worldX, worldY } = this.chunk;
    const halfWorld = (size * cellSize) / 2;
    const gx = Math.floor((x - (worldX - halfWorld)) / cellSize);
    const gy = Math.floor((y - (worldY - halfWorld)) / cellSize);
    if (gx < 0 || gx >= size || gy < 0 || gy >= size) {
      return 0;
    }
    const level = heightmap[gy][gx];
    return LEVEL_HEIGHTS[level] ?? 0;
  }

  collectRenderables(
    camera: CameraState,
    time: number,
    out: RenderableItem[],
    width = 640,
    height = 360
  ): void {
    const cellSize = this.chunk.cellSize;
    const islandRadius = this.chunk.size * cellSize * 0.72;
    const icx = this.chunk.worldX - camera.position.x;
    const icy = this.chunk.worldY - camera.position.y;
    const sinYaw = Math.sin(camera.yaw);
    const cosYaw = Math.cos(camera.yaw);
    const islandForward = icx * sinYaw + icy * cosYaw;
    if (islandForward < -islandRadius - 60 || islandForward > 4200 + islandRadius) {
      return;
    }

    const foamPulse = 0.5 + 0.5 * Math.sin(time * 2.4);
    const ke = Math.max(0.22, Math.min(1, 0.22 + Math.abs(Math.sin(camera.pitch)) * 0.9));

    for (let i = 0; i < this.cells.length; i++) {
      const cell = this.cells[i];

      const dx = cell.worldX - camera.position.x;
      const dy = cell.worldY - camera.position.y;
      const approxDistSq = dx * dx + dy * dy;

      let strideScale = 1;
      if (approxDistSq > 1750 * 1750) {
        if (!cell.isCoarse4) continue;
        strideScale = 3.6;
      } else if (approxDistSq > 720 * 720) {
        if (!cell.isCoarse2) continue;
        strideScale = 2.0;
      }

      const topProj = projectPoint(
        { x: cell.worldX, y: cell.worldY, z: cell.height },
        camera,
        { width, height }
      );
      if (!topProj.visible) continue;

      const lod = selectTerrainLod(topProj.depth);
      const radiusMul = lod === 'far' ? 1.05 : 0.72;
      const radiusPx = Math.max(2, Math.ceil(cellSize * strideScale * radiusMul * topProj.scale));
      if (
        topProj.screenX + radiusPx < 0 ||
        topProj.screenX - radiusPx > width ||
        topProj.screenY + radiusPx * 3 < 0 ||
        topProj.screenY - radiusPx * 2 > height
      ) {
        continue;
      }

      const baseProj = projectPoint(
        { x: cell.worldX, y: cell.worldY, z: 0 },
        camera,
        { width, height }
      );

      const cx = Math.round(topProj.screenX);
      const cy = Math.round(topProj.screenY);
      const baseY = baseProj.visible ? Math.round(baseProj.screenY) : cy + Math.ceil(cell.height * topProj.scale);
      const colHeight = Math.max(1, baseY - cy);
      const capH = Math.max(2, Math.round(radiusPx * 2 * ke));

      out.push({
        depth: topProj.depth,
        draw: (ctx) => {
          if (cell.isShoreline && lod !== 'far') {
            const foamPad = Math.max(1, Math.round((1.5 + foamPulse * 1.4) * topProj.scale));
            ctx.fillStyle = TERRAIN_PALETTE.foam;
            ctx.fillRect(cx - radiusPx - foamPad, baseY - Math.max(1, Math.round(radiusPx * 0.45)), (radiusPx + foamPad) * 2, Math.max(2, Math.round(radiusPx * 0.9)));
          }
          if (colHeight > 1) {
            ctx.fillStyle = cell.side;
            ctx.fillRect(cx - radiusPx, cy, radiusPx * 2, colHeight);
            if (lod !== 'far' && colHeight > 4) {
              ctx.fillStyle = 'rgba(0,0,0,0.22)';
              ctx.fillRect(cx - radiusPx, cy + Math.floor(colHeight * 0.62), radiusPx * 2, colHeight - Math.floor(colHeight * 0.62));
              ctx.fillStyle = 'rgba(0,0,0,0.12)';
              ctx.fillRect(cx - radiusPx, cy + Math.floor(colHeight * 0.3), radiusPx * 2, Math.max(1, Math.floor(colHeight * 0.08)));
            }
          }
          ctx.fillStyle = cell.top;
          ctx.fillRect(cx - radiusPx, cy - Math.floor(capH * 0.5), radiusPx * 2, capH);
          if (lod !== 'far' && radiusPx >= 3) {
            ctx.fillStyle = 'rgba(255,255,255,0.18)';
            ctx.fillRect(cx - radiusPx, cy - Math.floor(capH * 0.5), radiusPx * 2, 1);
            ctx.fillStyle = 'rgba(0,0,0,0.16)';
            ctx.fillRect(cx - radiusPx, cy - Math.floor(capH * 0.5) + capH - 1, radiusPx * 2, 1);
          }
          if (cell.hasTree && lod !== 'far') {
            // stacked pine: 3 shaded tiers + trunk (palm-like on low cells is skipped for clarity)
            const th = Math.max(4, Math.round(radiusPx * (1.5 + cell.tree * 1.1)));
            const base = cy + Math.floor(capH * 0.15);
            ctx.fillStyle = '#4a2f1a';
            ctx.fillRect(cx, base - Math.max(1, Math.round(th * 0.2)), Math.max(1, Math.round(radiusPx * 0.25)), Math.max(1, Math.round(th * 0.2)));
            for (let t = 0; t < 3; t++) {
              const rowY = base - Math.round(th * 0.2) - Math.round(((t + 1) * th * 0.8) / 3);
              const half = Math.max(1, Math.round(radiusPx * (0.75 - t * 0.2)));
              const rh = Math.max(2, Math.round((th * 0.8) / 3) + 1);
              ctx.fillStyle = '#17391f';
              ctx.fillRect(cx - half, rowY, half * 2, rh);
              ctx.fillStyle = t === 2 ? '#3f8a45' : '#2a6a35';
              ctx.fillRect(cx - half, rowY, Math.max(1, Math.round(half * 1.1)), rh);
            }
          }
        },
      });
    }
  }
}
