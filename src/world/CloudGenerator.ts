import { SeededRandom } from '../core/Random';
import { GAME_CONFIG } from '../core/GameConfig';
import { projectPoint } from '../engine/Projection';
import type { CloudShadowCaster } from '../rendering/TerrainRaycaster';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import type { WeatherMode } from './Ocean';
import { CloudVolume, CLOUD_VS, HP_MIN, type CloudPuffShape } from './CloudVoxels';
import {
  PAL_BOTTOM,
  PAL_SHADE,
  PAL_SUN,
  PAL_TOP,
  makeRasterCamera,
  rasterizeCloud,
  resetBand,
  type RasterBand,
} from './CloudRaster';

/**
 * Stacked-layer voxel clouds that erode where aircraft touch them.
 *
 * - Layout (positions, sizes, lobes) is generated exactly as before; each lobe then becomes a dome of stacked layers
 *   in a CloudVolume built lazily the first time the cloud is near enough to matter.
 * - Aircraft call carve() every frame with their body samples; update() turns that contact into gradual, per-voxel
 *   damage. Damaged voxels dissolve pixel by pixel and regrow slowly, from intact cloud outwards.
 * - Three levels of detail keep a voxel at about one pixel or more on screen.
 */

export interface CloudInstance extends CloudPuffLayout {
  position: Vector3;
  velocityX: number;
  velocityY: number;
  boundRx: number;
  boundRy: number;
  /** Built lazily. */
  volume: CloudVolume | null;
  /** Contacts registered by carve() since the last update: [x, y, z, radius] quads, cloud-local. */
  pending: number[];
  /** Aircraft near this cloud as of the last update: [id, worldX, worldY, worldZ] quads. */
  occupants: number[];
  /** Written by carve() during a frame, swapped into `occupants` by update(). */
  occupantsNext: number[];
  layoutIndex: number;
  /** Current LOD, kept sticky with hysteresis so it never flickers at a threshold. */
  lod: number;
  /** Holds a full-detail slot until it leaves the LOD0 depth band (sticky, no flicker). */
  fullDetail: boolean;
}

interface CloudPuffLayout {
  puffs: CloudPuffShape[];
}

interface BandEntry {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  img: ImageData;
  band: RasterBand;
  width: number;
  height: number;
  /** Area drawn this frame. */
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  alpha: number;
  item: RenderableItem;
}

interface Crumb {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  tone: number;
}

const CLOUD_SPAN = 4200;
const HALF_SPAN = CLOUD_SPAN * 0.5;

/** Camera depth under which a cloud uses each level of detail (voxel stays >= ~1px on screen). */
const LOD0_DEPTH = 700;
const LOD1_DEPTH = 1600;

/**
 * Next LOD for a cloud at `depth`, with hysteresis: a cloud already at LOD0 stays
 * until well past the threshold (and vice versa), so hovering at the boundary
 * never flickers between levels. Switching is a snap at ~1px voxels — the old
 * two-LOD alpha crossfade left clouds translucent and morphing mid-transition.
 */
export function nextCloudLod(current: number, depth: number): number {
  if (current === 0) return depth > LOD0_DEPTH + 60 ? 1 : 0;
  if (current === 2) return depth < LOD1_DEPTH - 100 ? 1 : 2;
  if (depth < LOD0_DEPTH - 60) return 0;
  if (depth > LOD1_DEPTH + 100) return 2;
  return 1;
}
const MAX_CLOUD_DEPTH = 3800;
const MAX_VOLUMES_PER_FRAME = 4;
/** Soft budget of full-detail slots granted to the nearest clouds (see decideCloudLod). */
const MAX_FULL_DETAIL = 3;

export interface CloudLodState {
  lod: number;
  fullDetail: boolean;
}

/**
 * Rendered LOD for one cloud this frame, with sticky full-detail membership.
 * Re-deciding the budget from scratch every frame flickered: as nearer clouds
 * passed/wrapped, this cloud bounced between LOD0 and demoted LOD1. Now a
 * granted slot is kept until the cloud leaves the LOD0 depth band (or goes
 * behind the camera); new grants only fill free slots, nearest first.
 */
export function decideCloudLod(
  state: CloudLodState,
  depth: number,
  fullDetailCount: number
): { renderLod: number; fullDetailCount: number } {
  const lod = nextCloudLod(state.lod, depth);
  state.lod = lod;
  if (lod !== 0) {
    state.fullDetail = false;
    return { renderLod: lod, fullDetailCount };
  }
  if (depth < 0) {
    state.fullDetail = false;
    return { renderLod: 1, fullDetailCount };
  }
  if (state.fullDetail) {
    return { renderLod: 0, fullDetailCount: fullDetailCount + 1 };
  }
  if (fullDetailCount < MAX_FULL_DETAIL) {
    state.fullDetail = true;
    return { renderLod: 0, fullDetailCount: fullDetailCount + 1 };
  }
  return { renderLod: 1, fullDetailCount };
}
const MAX_BANDS = 4;
const MAX_CRUMBS = 160;
/**
 * Chance that a removed voxel throws off a visible crumb. Disabled (0): the
 * shattered debris particles read as clutter around the aircraft; the carve
 * tunnel itself (voxels eroding away) is unaffected and still clears clouds.
 */
const CRUMB_CHANCE = 0;

// 4 tones per weather: [deep underside, shadow wall, sunlit wall, top ledge].
// Face hierarchy in every weather: top ledge is pure white, sunlit/shadow walls
// sit somewhat below white, and the underside seen from below is darkest. The
// slots must stay separated (like terrain tops vs risers) or stacks flatten.
const CLOUD_WEATHER_TONES: Record<WeatherMode, readonly [string, string, string, string]> = {
  daylight: ['#8fb4e6', '#bcd4f4', '#e3eefc', '#ffffff'],
  sunset: ['#7a5c7a', '#c08a94', '#f2c4a4', '#ffffff'],
  overcast: ['#8ea2b8', '#b6c6d8', '#dde7f0', '#ffffff'],
  storm: ['#5a6c82', '#7e92a8', '#a9bccd', '#ffffff'],
};

const WEATHER_FOG_HEX: Record<WeatherMode, string> = {
  daylight: '#cce6f7',
  sunset: '#f7ba8a',
  overcast: '#c2ccd6',
  storm: '#617182',
};

const HAZE_BLEND = [0, 0.18, 0.38, 0.55, 0.72];

function parseHex(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixRgb(hexA: string, hexB: string, t: number): [number, number, number] {
  const [ar, ag, ab] = parseHex(hexA);
  const [br, bg, bb] = parseHex(hexB);
  const inv = 1 - t;
  return [Math.round(ar * inv + br * t), Math.round(ag * inv + bg * t), Math.round(ab * inv + bb * t)];
}

function abgr(rgb: [number, number, number]): number {
  return ((255 << 24) | (rgb[2] << 16) | (rgb[1] << 8) | rgb[0]) >>> 0;
}

export class CloudField {
  private readonly clouds: CloudInstance[] = [];
  private readonly shadowCasters: CloudShadowCaster[] = [];
  private readonly seed: number;
  private readonly scratchPos: Vector3 = { x: 0, y: 0, z: 0 };
  private readonly palettes = new Map<WeatherMode, Uint32Array[]>();
  private readonly bandPool: BandEntry[] = [];
  private bandCursor = 0;
  private readonly crumbs: Crumb[] = [];
  private nextCrumb = 0;
  private readonly crumbPool: { item: RenderableItem; x: number; y: number; s: number; css: string }[] = [];
  private crumbCursor = 0;
  private readonly splitDepths = new Float32Array(MAX_BANDS);
  private order = new Int16Array(0);
  private cloudDepth = new Float32Array(0);
  private readonly tmpDepths: number[] = [];
  // state shared with the erosion callback
  private erodeCloud: CloudInstance | null = null;
  private erodeX = 0;
  private erodeY = 0;
  private erodeZ = 0;
  private readonly onVoxelRemoved = (x: number, y: number, z: number): void => this.spawnCrumb(x, y, z);

  constructor(seed: number, count = 30) {
    this.seed = seed >>> 0;
    const rng = new SeededRandom(seed + 777);

    for (let i = 0; i < count; i++) {
      const rx = rng.range(56, 98);
      const ry = rx * rng.range(0.68, 0.9);
      // Fewer lobes than before: clouds are wispier, so an aircraft's carve
      // tunnel visibly splits them instead of ploughing through a solid mass.
      const puffCount = 11 + rng.int(0, 5);
      const puffs: CloudPuffShape[] = [];

      // A broad, overlapping lower deck keeps gaps between the cloud puffs from exposing the sea.
      const baseCount = Math.max(7, Math.floor(puffCount * 0.55));
      for (let k = 0; k < baseCount; k++) {
        const ang = (k / baseCount) * Math.PI * 2 + rng.range(-0.3, 0.3);
        const dist = rng.range(rx * 0.08, rx * 0.48);
        puffs.push({
          dx: Math.cos(ang) * dist,
          dy: Math.sin(ang) * dist * (ry / rx),
          dz: rng.range(-2, 3),
          radius: rng.range(30, 40),
        });
      }

      // Mid body & billowing upper cumulus domes (true 3D vertical volume)
      const domeCount = puffCount - baseCount;
      for (let k = 0; k < domeCount; k++) {
        const isCrown = k < Math.max(2, Math.floor(domeCount * 0.4));
        const ang = (k / Math.max(1, domeCount)) * Math.PI * 2 + rng.range(-0.45, 0.45);
        const dist = isCrown ? rng.range(0, rx * 0.3) : rng.range(rx * 0.15, rx * 0.48);
          const dz = isCrown ? rng.range(8, 18) : rng.range(0, 10);
        puffs.push({
          dx: Math.cos(ang) * dist,
          dy: Math.sin(ang) * dist * (ry / rx),
          dz,
          radius: isCrown ? rng.range(26, 36) : rng.range(24, 32),
        });
      }

      const pos = {
        x: rng.range(-HALF_SPAN, HALF_SPAN),
        y: rng.range(-HALF_SPAN, HALF_SPAN),
        z: rng.range(108, 240),
      };
      this.clouds.push({
        position: pos,
        velocityX: rng.range(4, 11),
        velocityY: rng.range(-3, 3),
        boundRx: rx * 1.15,
        boundRy: ry * 1.15,
        puffs,
        volume: null,
        pending: [],
        occupants: [],
        occupantsNext: [],
        layoutIndex: i,
        lod: 1,
        fullDetail: false,
      });
      this.shadowCasters.push({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        rx: rx * 1.1,
        ry: ry * 0.9,
      });
    }
  }

  getClouds(): readonly CloudInstance[] {
    return this.clouds;
  }

  /** Builds (once) the voxel volume of a cloud. Deterministic per seed and cloud. */
  ensureVolume(c: CloudInstance): CloudVolume {
    if (!c.volume) c.volume = new CloudVolume((this.seed * 31 + c.layoutIndex * 977 + 13) >>> 0, c.puffs);
    return c.volume;
  }

  private getPalettes(weather: WeatherMode): Uint32Array[] {
    let set = this.palettes.get(weather);
    if (!set) {
      const tones = CLOUD_WEATHER_TONES[weather];
      const fog = WEATHER_FOG_HEX[weather];
      set = HAZE_BLEND.map((blend) => {
        const p = new Uint32Array(4);
        p[PAL_BOTTOM] = abgr(mixRgb(tones[0], fog, blend));
        p[PAL_SHADE] = abgr(mixRgb(tones[1], fog, blend));
        p[PAL_SUN] = abgr(mixRgb(tones[2], fog, blend));
        p[PAL_TOP] = abgr(mixRgb(tones[3], fog, blend));
        return p;
      });
      this.palettes.set(weather, set);
    }
    return set;
  }

  // ── Erosion API ───────────────────────────────────────────────────────────

  /**
   * Registers a body sample of an aircraft: a sphere of `radius` at world (wx, wy, wz) that erodes whatever cloud it
   * touches. Call every frame per sample. `key` is `(aircraftSlot << 4) + sampleIndex`; samples of one aircraft share
   * a slot so the cloud can be drawn in front of / behind that aircraft correctly.
   * Damage is applied in the next update(), scaled by dt, so erosion is frame-rate independent.
   */
  carve(key: number, wx: number, wy: number, wz: number, radius: number): void {
    const id = key >> 4;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      const lx = wx - c.position.x;
      const ly = wy - c.position.y;
      const lz = wz - c.position.z;
      const reach = Math.max(c.boundRx, c.boundRy) + radius + 40;
      if (lx * lx + ly * ly > reach * reach || lz < -70 - radius || lz > 100 + radius) continue;
      c.pending.push(lx, ly, lz, radius);
      let known = false;
      for (let q = 0; q < c.occupantsNext.length; q += 4) {
        if (c.occupantsNext[q] === id) {
          known = true;
          break;
        }
      }
      if (!known) c.occupantsNext.push(id, wx, wy, wz);
    }
  }

  private spawnCrumb(x: number, y: number, z: number): void {
    if (CRUMB_CHANCE <= 0) return;
    const c = this.erodeCloud;
    if (!c) return;
    const h = ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) >>> 0;
    if ((h % 1000) / 1000 > CRUMB_CHANCE) return;
    let cr = this.crumbs[this.nextCrumb];
    if (!cr) {
      cr = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 1, life: 1, size: 3, tone: 0 };
      this.crumbs[this.nextCrumb] = cr;
    }
    this.nextCrumb = (this.nextCrumb + 1) % MAX_CRUMBS;
    let dx = x - this.erodeX;
    let dy = y - this.erodeY;
    let dz = z - this.erodeZ;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len;
    dy /= len;
    dz /= len;
    const sp = 10 + (h % 13);
    cr.x = c.position.x + x;
    cr.y = c.position.y + y;
    cr.z = c.position.z + z;
    cr.vx = dx * sp;
    cr.vy = dy * sp;
    cr.vz = dz * sp + 4;
    cr.age = 0;
    cr.life = 0.55 + (h % 7) * 0.08;
    cr.size = CLOUD_VS * 0.8;
    cr.tone = h & 1 ? 3 : 2;
  }

  update(dt: number, centerPos?: Vector3): void {
    const cx = centerPos ? centerPos.x : 0;
    const cy = centerPos ? centerPos.y : 0;

    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.position.x += c.velocityX * dt;
      c.position.y += c.velocityY * dt;

      // Modular toroidal wrap around active flight center (handles large jumps & endless flight)
      const dx = ((((c.position.x - cx + HALF_SPAN) % CLOUD_SPAN) + CLOUD_SPAN) % CLOUD_SPAN) - HALF_SPAN;
      const dy = ((((c.position.y - cy + HALF_SPAN) % CLOUD_SPAN) + CLOUD_SPAN) % CLOUD_SPAN) - HALF_SPAN;
      c.position.x = cx + dx;
      c.position.y = cy + dy;

      // Gradual per-voxel erosion from last frame's contacts
      if (c.pending.length > 0) {
        const vol = this.ensureVolume(c);
        this.erodeCloud = c;
        for (let q = 0; q < c.pending.length; q += 4) {
          this.erodeX = c.pending[q];
          this.erodeY = c.pending[q + 1];
          this.erodeZ = c.pending[q + 2];
          vol.erodeSphere(this.erodeX, this.erodeY, this.erodeZ, c.pending[q + 3], dt, this.onVoxelRemoved);
        }
        this.erodeCloud = null;
        c.pending.length = 0;
      }
      c.occupants.length = 0;
      for (let q = 0; q < c.occupantsNext.length; q++) c.occupants.push(c.occupantsNext[q]);
      c.occupantsNext.length = 0;

      if (c.volume) c.volume.update(dt);
    }

    for (let ci = 0; ci < this.crumbs.length; ci++) {
      const cr = this.crumbs[ci];
      if (cr.age >= cr.life) continue;
      cr.age += dt;
      const damp = Math.exp(-2.4 * dt);
      cr.vx *= damp;
      cr.vy *= damp;
      cr.vz = cr.vz * damp - 6 * dt;
      cr.x += cr.vx * dt;
      cr.y += cr.vy * dt;
      cr.z += cr.vz * dt;
    }
  }

  getShadowCasters(): readonly CloudShadowCaster[] {
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      this.shadowCasters[i].x = c.position.x;
      this.shadowCasters[i].y = c.position.y;
      this.shadowCasters[i].z = c.position.z;
    }
    return this.shadowCasters;
  }

  /**
   * Returns [0, 1] immersion factor when the camera is inside a cloud volume. Inside a tunnel eroded by an
   * aircraft the air is clearer: the fog thins (never fully disappears).
   */
  getCameraImmersion(camPos: Vector3): number {
    let maxImmersion = 0;
    for (let i = 0; i < this.clouds.length; i++) {
      const cloud = this.clouds[i];
      const cdx = camPos.x - cloud.position.x;
      const cdy = camPos.y - cloud.position.y;
      const cdz = camPos.z - cloud.position.z;
      if (cdx * cdx + cdy * cdy > 140 * 140 || cdz < -36 || cdz > 62) continue;

      let cloudImmersion = 0;
      for (let pi = 0; pi < cloud.puffs.length; pi++) {
        const p = cloud.puffs[pi];
        const dx = camPos.x - (cloud.position.x + p.dx);
        const dy = camPos.y - (cloud.position.y + p.dy);
        const dz = camPos.z - (cloud.position.z + p.dz);
        const dist = Math.hypot(dx / (p.radius * 1.35), dy / (p.radius * 1.35), dz / (p.radius * 0.95));
        if (dist < 1) {
          const factor = 1 - dist;
          if (factor > cloudImmersion) cloudImmersion = factor;
        }
      }
      if (cloudImmersion > 0 && cloud.volume) {
        const solid = cloud.volume.solidity(cdx, cdy, cdz);
        cloudImmersion *= 0.5 + 0.5 * Math.min(1, solid * 1.6);
      }
      if (cloudImmersion > maxImmersion) maxImmersion = cloudImmersion;
    }
    return maxImmersion;
  }

  // ── Rendering ─────────────────────────────────────────────────────────────

  private acquireBand(width: number, height: number): BandEntry | null {
    if (typeof document === 'undefined') return null;
    let e: BandEntry | undefined = this.bandPool[this.bandCursor];
    if (!e || e.width !== width || e.height !== height) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const img = ctx.createImageData(width, height);
      const entry: BandEntry = {
        canvas,
        ctx,
        img,
        band: { buf: new Uint32Array(img.data.buffer), minX: 0, minY: 0, maxX: -1, maxY: -1, count: 0 },
        width,
        height,
        dx: 0,
        dy: 0,
        dw: 0,
        dh: 0,
        alpha: 1,
        item: {
          depth: 0,
          draw: (c) => {
            if (entry.dw <= 0) return;
            c.save();
            c.globalAlpha = entry.alpha;
            c.drawImage(entry.canvas, entry.dx, entry.dy, entry.dw, entry.dh, entry.dx, entry.dy, entry.dw, entry.dh);
            c.restore();
          },
        },
      };
      resetBand(entry.band);
      this.bandPool[this.bandCursor] = entry;
      e = entry;
    }
    this.bandCursor++;
    // wipe what this entry drew last frame
    const b = e.band;
    if (b.maxX >= b.minX) {
      for (let y = b.minY; y <= b.maxY; y++) b.buf.fill(0, y * width + b.minX, y * width + b.maxX + 1);
    }
    resetBand(b);
    e.dw = 0;
    return e;
  }

  collectRenderables(
    camera: CameraState,
    out: RenderableItem[],
    width = 384,
    height = 216,
    weather: WeatherMode = 'daylight',
    depthBuffer?: Float32Array
  ): void {
    if (typeof document === 'undefined') return;
    this.bandCursor = 0;
    this.crumbCursor = 0;
    const rc = makeRasterCamera(camera, width, height, GAME_CONFIG.NEAR_PLANE);
    const palettes = this.getPalettes(weather);
    const scratch = this.scratchPos;
    let generated = 0;
    let fullDetail = 0;

    // Nearest clouds first, so the full-detail budget goes to what the eye can resolve
    if (this.order.length !== this.clouds.length) {
      this.order = new Int16Array(this.clouds.length);
      this.cloudDepth = new Float32Array(this.clouds.length);
    }
    let visibleCount = 0;
    for (let i = 0; i < this.clouds.length; i++) {
      const cloud = this.clouds[i];
      scratch.x = cloud.position.x;
      scratch.y = cloud.position.y;
      scratch.z = cloud.position.z + 20;
      const proj = projectPoint(scratch, camera, { width, height });
      const depth = proj.depth;
      const bound = Math.max(cloud.boundRx, cloud.boundRy);
      if (depth < -bound || depth > MAX_CLOUD_DEPTH) continue;
      if (proj.visible && depth > bound) {
        const margin = bound * proj.scale * 1.25 + 24;
        if (proj.screenX < -margin || proj.screenX > width + margin || proj.screenY < -margin || proj.screenY > height + margin) {
          continue;
        }
      }
      this.cloudDepth[i] = depth;
      let j = visibleCount++;
      while (j > 0 && this.cloudDepth[this.order[j - 1]] > depth) {
        this.order[j] = this.order[j - 1];
        j--;
      }
      this.order[j] = i;
    }

    for (let oi = 0; oi < visibleCount; oi++) {
      const cloud = this.clouds[this.order[oi]];
      const depth = this.cloudDepth[this.order[oi]];

      let vol = cloud.volume;
      if (!vol) {
        if (generated >= MAX_VOLUMES_PER_FRAME) continue;
        generated++;
        vol = this.ensureVolume(cloud);
      }
      // Single LOD per cloud, switched with hysteresis and sticky full-detail
      // membership (see decideCloudLod). The previous two-LOD alpha crossfade
      // left clouds translucent mid-transition; per-frame budget re-decision
      // flickered clouds between LOD0 and demoted LOD1 as ranks shuffled.
      const decided = decideCloudLod(cloud, depth, fullDetail);
      fullDetail = decided.fullDetailCount;
      const lods = [{ lod: decided.renderLod, alpha: 1 }];

      // Aircraft inside/near this cloud split it into depth bands so each is drawn in front of or behind them
      const depths = this.tmpDepths;
      depths.length = 0;
      for (let q = 0; q < cloud.occupants.length; q += 4) {
        scratch.x = cloud.occupants[q + 1];
        scratch.y = cloud.occupants[q + 2];
        scratch.z = cloud.occupants[q + 3];
        const d = projectPoint(scratch, camera, { width, height }).depth;
        if (d > GAME_CONFIG.NEAR_PLANE) depths.push(d);
      }
      depths.sort((a, b) => a - b);
      const nSplit = Math.min(depths.length, MAX_BANDS - 1);
      for (let s = 0; s < nSplit; s++) this.splitDepths[s] = depths[s];

      // Depth can be negative (cloud centre just behind the camera, inside its
      // bound) — clamp the index; an out-of-range palette throws in the
      // rasterizer and, uncaught in the game loop, freezes the frame forever.
      const paletteIdx = Math.floor(depth / 550) || 0;
      const palette = palettes[Math.max(0, Math.min(palettes.length - 1, paletteIdx))];
      const origin = {
        x: cloud.position.x + vol.ox,
        y: cloud.position.y + vol.oy,
        z: cloud.position.z + vol.oz,
      };
      for (const current of lods) {
        if (current.alpha <= 0.001) continue;
        const level = vol.ensureLevel(current.lod);
        const entries: BandEntry[] = [];
        const bands: RasterBand[] = [];
        for (let b = 0; b <= nSplit; b++) {
          const e = this.acquireBand(width, height);
          if (!e) return;
          e.alpha = current.alpha;
          entries.push(e);
          bands.push(e.band);
        }
        rasterizeCloud(level, origin, rc, palette, bands, nSplit > 0 ? this.splitDepths.subarray(0, nSplit) : null, depthBuffer);
        for (let b = 0; b <= nSplit; b++) {
          const e = entries[b];
          const band = e.band;
          if (band.count === 0 || band.maxX < band.minX) continue;
          const w = band.maxX - band.minX + 1;
          const h = band.maxY - band.minY + 1;
          e.ctx.putImageData(e.img, 0, 0, band.minX, band.minY, w, h);
          e.dx = band.minX;
          e.dy = band.minY;
          e.dw = w;
          e.dh = h;
          let itemDepth = depth;
          if (nSplit > 0) {
            if (b === 0) itemDepth = this.splitDepths[0] - 0.25;
            else if (b === nSplit) itemDepth = this.splitDepths[nSplit - 1] + 0.25;
            else itemDepth = (this.splitDepths[b - 1] + this.splitDepths[b]) * 0.5;
          }
          e.item.depth = itemDepth;
          out.push(e.item);
        }
      }
    }

    // Crumbs thrown off by erosion
    const tones = CLOUD_WEATHER_TONES[weather];
    for (let ci = 0; ci < this.crumbs.length; ci++) {
      const cr = this.crumbs[ci];
      if (cr.age >= cr.life) continue;
      scratch.x = cr.x;
      scratch.y = cr.y;
      scratch.z = cr.z;
      const p = projectPoint(scratch, camera, { width, height });
      if (!p.visible) continue;
      const k = 1 - cr.age / cr.life;
      const s = Math.max(1, Math.round(cr.size * p.scale * (0.5 + 0.5 * k)));
      let entry = this.crumbPool[this.crumbCursor];
      if (!entry) {
        const created = {
          x: 0,
          y: 0,
          s: 1,
          css: '#fff',
          item: {
            depth: 0,
            draw: (c: CanvasRenderingContext2D) => {
              c.fillStyle = created.css;
              c.fillRect(created.x, created.y, created.s, created.s);
            },
          } as RenderableItem,
        };
        this.crumbPool.push(created);
        entry = created;
      }
      this.crumbCursor++;
      entry.x = Math.round(p.screenX - s * 0.5);
      entry.y = Math.round(p.screenY - s * 0.5);
      entry.s = s;
      entry.css = tones[cr.tone];
      entry.item.depth = p.depth;
      out.push(entry.item);
    }
  }
}

export { HP_MIN };
