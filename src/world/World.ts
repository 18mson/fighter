import { GAME_CONFIG, QUALITY_VIEW_DISTANCE, type QualityPreset } from '../core/GameConfig';
import type { PixelBuffer } from '../engine/PixelBuffer';
import { ATMOSPHERE_PRESETS, type AtmospherePreset } from '../rendering/LightingConfig';
import type { TerrainRaycaster } from '../rendering/TerrainRaycaster';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import { CloudField } from './CloudGenerator';
import { forEachCarveSample, JET_CARVE_PROFILE, type CarvePose, type CarveSample } from './CloudCarve';
import { type WeatherMode } from './Ocean';
import { TerrainAtlas } from './TerrainAtlas';

const WEATHER_ORDER: WeatherMode[] = ['daylight', 'sunset', 'overcast', 'storm'];

export class World {
  seed: number;
  time = 0;
  weather: WeatherMode = 'daylight';
  cloudCount = 30;
  readonly terrainAtlas: TerrainAtlas;
  clouds: CloudField;

  constructor(seed: number = GAME_CONFIG.DEFAULT_ISLAND_SEED) {
    this.seed = seed >>> 0;
    this.terrainAtlas = new TerrainAtlas(this.seed);
    this.clouds = new CloudField(this.seed, this.cloudCount);
    this.terrainAtlas.prepareRenderWindow(0, 0, QUALITY_VIEW_DISTANCE.medium);
  }

  regenerate(seed: number, centerPos: Vector3 = { x: 0, y: 0, z: 0 }): void {
    this.seed = seed >>> 0;
    this.terrainAtlas.setSeed(this.seed);
    this.clouds = new CloudField(this.seed, this.cloudCount);
    this.terrainAtlas.prepareRenderWindow(centerPos.x, centerPos.y, QUALITY_VIEW_DISTANCE.medium);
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
    return this.terrainAtlas.getCachedTileCount();
  }

  getAtmosphere(): AtmospherePreset {
    return ATMOSPHERE_PRESETS[this.weather];
  }

  getCloudImmersion(camPos: Vector3): number {
    return this.clouds.getCameraImmersion(camPos);
  }

  private readonly carveKeys = new Map<string | number, number>();

  /**
   * Lets an aircraft cut through clouds: its body profile (tunnel + wing slits) is carved out of any cloud it
   * is inside, and the hole heals over a few seconds. Call once per frame per aircraft.
   */
  carveClouds(id: string | number, pose: CarvePose, profile: readonly CarveSample[] = JET_CARVE_PROFILE): void {
    let slot = this.carveKeys.get(id);
    if (slot === undefined) {
      if (this.carveKeys.size > 512) this.carveKeys.clear(); // respawned ids pile up; losing continuity is harmless
      slot = this.carveKeys.size + 1;
      this.carveKeys.set(id, slot);
    }
    const base = slot << 4;
    forEachCarveSample(pose, profile, (i, x, y, z, r) => this.clouds.carve(base + i, x, y, z, r));
  }

  update(dt: number, playerPos?: Vector3): void {
    this.time += dt;
    this.clouds.update(dt, playerPos);
    if (playerPos) {
      this.terrainAtlas.prepareRenderWindow(
        playerPos.x,
        playerPos.y,
        QUALITY_VIEW_DISTANCE.medium
      );
    }
  }

  getGroundHeightAt(x: number, y: number): number {
    return this.terrainAtlas.getHeightAt(x, y);
  }

  renderPixelWorld(
    pixelBuffer: PixelBuffer,
    camera: CameraState,
    quality: QualityPreset,
    raycaster: TerrainRaycaster
  ): void {
    raycaster.render(
      pixelBuffer,
      camera,
      this.terrainAtlas,
      this.weather,
      this.time,
      QUALITY_VIEW_DISTANCE[quality],
      this.clouds.getShadowCasters()
    );
  }

  collectRenderables(
    camera: CameraState,
    out: RenderableItem[],
    width: number = GAME_CONFIG.INTERNAL_WIDTH,
    height: number = GAME_CONFIG.INTERNAL_HEIGHT,
    depthBuffer?: Float32Array
  ): void {
    this.clouds.collectRenderables(camera, out, width, height, this.weather, depthBuffer);
  }
}
