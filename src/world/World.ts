import { GAME_CONFIG } from '../core/GameConfig';
import { hash2D } from '../core/Random';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import { CloudField } from './CloudGenerator';
import { IslandTerrain } from './IslandGenerator';
import { OceanRenderer, type WeatherMode } from './Ocean';

const SECTOR_SIZE = 1350;
const ACTIVE_RADIUS = 1; // 3x3 sectors around aircraft
const WEATHER_ORDER: WeatherMode[] = ['daylight', 'sunset', 'storm'];

export class World {
  seed: number;
  time = 0;
  weather: WeatherMode = 'daylight';
  cloudCount = 30;
  private readonly islands = new Map<string, IslandTerrain>();
  readonly ocean = new OceanRenderer();
  clouds: CloudField;

  constructor(seed = GAME_CONFIG.DEFAULT_ISLAND_SEED) {
    this.seed = seed;
    this.clouds = new CloudField(seed, this.cloudCount);
    this.ensureSectorsAround({ x: 0, y: 0, z: 0 });
  }

  regenerate(seed: number, centerPos: Vector3 = { x: 0, y: 0, z: 0 }): void {
    this.seed = seed;
    this.islands.clear();
    this.clouds = new CloudField(seed, this.cloudCount);
    this.ensureSectorsAround(centerPos);
  }

  setCloudCount(count: number): void {
    this.cloudCount = Math.max(6, Math.min(60, count));
    this.clouds = new CloudField(this.seed, this.cloudCount);
  }

  cycleWeather(): WeatherMode {
    const idx = WEATHER_ORDER.indexOf(this.weather);
    this.weather = WEATHER_ORDER[(idx + 1) % WEATHER_ORDER.length];
    return this.weather;
  }

  getActiveChunkCount(): number {
    return this.islands.size;
  }

  private ensureSectorsAround(pos: Vector3): void {
    const centerSX = Math.round(pos.x / SECTOR_SIZE);
    const centerSY = Math.round(pos.y / SECTOR_SIZE);

    const needed = new Set<string>();
    for (let dy = -ACTIVE_RADIUS; dy <= ACTIVE_RADIUS; dy++) {
      for (let dx = -ACTIVE_RADIUS; dx <= ACTIVE_RADIUS; dx++) {
        const sx = centerSX + dx;
        const sy = centerSY + dy;
        const key = `${sx},${sy}`;
        needed.add(key);

        if (!this.islands.has(key)) {
          const island = this.createSectorIsland(sx, sy);
          if (island) {
            this.islands.set(key, island);
          }
        }
      }
    }

    for (const key of this.islands.keys()) {
      if (!needed.has(key)) {
        this.islands.delete(key);
      }
    }
  }

  private createSectorIsland(sx: number, sy: number): IslandTerrain | null {
    const isOrigin = sx === 0 && sy === 0;
    const spawnRoll = hash2D(sx, sy, this.seed + 11);
    if (!isOrigin && spawnRoll < 0.22) {
      return null;
    }

    const sectorSeed =
      (this.seed ^ Math.imul(sx + 1000, 73856093) ^ Math.imul(sy + 1000, 19349663)) >>> 0;

    const offsetX = isOrigin ? 0 : (hash2D(sx, sy, this.seed + 23) - 0.5) * 320;
    const offsetY = isOrigin ? 0 : (hash2D(sx, sy, this.seed + 47) - 0.5) * 320;
    const size = isOrigin
      ? 168
      : Math.floor(108 + hash2D(sx, sy, this.seed + 89) * 60);

    return new IslandTerrain(
      sectorSeed,
      size,
      7,
      sx * SECTOR_SIZE + offsetX,
      sy * SECTOR_SIZE + offsetY
    );
  }

  update(dt: number, playerPos?: Vector3): void {
    this.time += dt;
    this.clouds.update(dt);
    if (playerPos) {
      this.ensureSectorsAround(playerPos);
    }
  }

  getGroundHeightAt(x: number, y: number): number {
    let maxH = 0;
    for (const island of this.islands.values()) {
      const h = island.getHeightAt(x, y);
      if (h > maxH) maxH = h;
    }
    return maxH;
  }

  renderBackground(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    width = GAME_CONFIG.INTERNAL_WIDTH,
    height = GAME_CONFIG.INTERNAL_HEIGHT
  ): void {
    this.ocean.renderSkyAndOcean(ctx, camera, this.time, this.weather, width, height);
  }

  collectRenderables(
    camera: CameraState,
    out: RenderableItem[],
    width = GAME_CONFIG.INTERNAL_WIDTH,
    height = GAME_CONFIG.INTERNAL_HEIGHT
  ): void {
    for (const island of this.islands.values()) {
      island.collectRenderables(camera, this.time, out, width, height);
    }
    this.clouds.collectRenderables(camera, out, width, height);
  }
}
