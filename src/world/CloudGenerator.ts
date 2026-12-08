import { SeededRandom } from '../core/Random';
import { projectPoint } from '../engine/Projection';
import { BAYER_4X4 } from '../rendering/Dither';
import type { CloudShadowCaster } from '../rendering/TerrainRaycaster';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import type { WeatherMode } from './Ocean';

interface CloudPuff {
  dx: number;
  dy: number;
  dz: number;
  radius: number;
  shadeBias: number;
  variant: number;
  isCore: boolean;
}

interface CloudCarve {
  from: Vector3;
  to: Vector3;
  radius: number;
  age: number;
}

export interface CloudInstance {
  position: Vector3;
  velocityX: number;
  velocityY: number;
  boundRx: number;
  boundRy: number;
  puffs: CloudPuff[];
  carves: CloudCarve[];
  activeCarve: CloudCarve | null;
}

interface PooledRenderable {
  item: RenderableItem;
  sprite: HTMLCanvasElement | null;
  drawX: number;
  drawY: number;
  wPx: number;
  hPx: number;
}

const CLOUD_SPAN = 4200;
const HALF_SPAN = CLOUD_SPAN * 0.5;
const CLOUD_CARVE_RADIUS = 22;
const CLOUD_CARVE_SAMPLE_STEP = 10;
const CLOUD_CARVE_LIFETIME = 28;
const MAX_CLOUD_CARVES = 12;
const PUFF_SIZE = 28;
const VARIANTS = 4;
const HAZE_TIERS = 3;
const SHADE_TIERS = 4;

// 4 tones per weather: [deep underside, shadow/ambient, sunlit body, crown highlight]
const CLOUD_WEATHER_TONES: Record<WeatherMode, readonly [string, string, string, string]> = {
  daylight: ['#6c8ec0', '#96b6e0', '#d7e7fa', '#ffffff'],
  sunset: ['#64476b', '#9c657c', '#e09a86', '#ffebd2'],
  overcast: ['#5c6b7d', '#7f8fa1', '#aebccb', '#d7e0e8'],
  storm: ['#2a3544', '#405064', '#5c6e84', '#8093a8'],
};

const WEATHER_FOG_HEX: Record<WeatherMode, string> = {
  daylight: '#cce6f7',
  sunset: '#f7ba8a',
  overcast: '#c2ccd6',
  storm: '#617182',
};

function parseHex(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixCss(hexA: string, hexB: string, t: number): string {
  const [ar, ag, ab] = parseHex(hexA);
  const [br, bg, bb] = parseHex(hexB);
  const inv = 1 - t;
  const r = Math.round(ar * inv + br * t);
  const g = Math.round(ag * inv + bg * t);
  const b = Math.round(ab * inv + bb * t);
  return `rgb(${r},${g},${b})`;
}

function pointSegmentDistanceSq(point: Vector3, from: Vector3, to: Vector3): number {
  const vx = to.x - from.x;
  const vy = to.y - from.y;
  const vz = to.z - from.z;
  const lengthSq = vx * vx + vy * vy + vz * vz;
  const t =
    lengthSq > 0
      ? Math.max(
          0,
          Math.min(
            1,
            ((point.x - from.x) * vx + (point.y - from.y) * vy + (point.z - from.z) * vz) /
              lengthSq
          )
        )
      : 0;
  const dx = point.x - (from.x + vx * t);
  const dy = point.y - (from.y + vy * t);
  const dz = point.z - (from.z + vz * t);
  return dx * dx + dy * dy + dz * dz;
}

function carveRadiusAt(carve: CloudCarve): number {
  const reform = Math.max(
    0,
    Math.min(
      1,
      (carve.age - CLOUD_CARVE_LIFETIME * 0.55) / (CLOUD_CARVE_LIFETIME * 0.45)
    )
  );
  return carve.radius * (1 - reform);
}

/**
 * Generates a crisp pixel-art 3D puff sprite (28x28) with Bayer 4x4 dithered silhouette
 * and directional lighting tailored to its 3D shadeTier (0=underside .. 3=crown-highlight).
 */
function makePuffSprite(
  seed: number,
  variant: number,
  weather: WeatherMode,
  hazeTier: number,
  shadeTier: number
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;

  const c = document.createElement('canvas');
  c.width = PUFF_SIZE;
  c.height = PUFF_SIZE;
  const g = c.getContext('2d');
  if (!g) return c;

  const rng = new SeededRandom(seed + variant * 193);
  const fogHex = WEATHER_FOG_HEX[weather];
  const baseTones = CLOUD_WEATHER_TONES[weather];
  const hazeBlend = hazeTier === 0 ? 0 : hazeTier === 1 ? 0.38 : 0.72;
  const tones = baseTones.map((t) => mixCss(t, fogHex, hazeBlend));

  const half = PUFF_SIZE * 0.5;
  const baseR = PUFF_SIZE * 0.39;
  const ph1 = rng.range(0, 6.28);
  const ph2 = rng.range(0, 6.28);

  // Subtle sub-lobes give each puff organic cumulus edges rather than a bare circle
  const subCount = 3;
  const subX: number[] = [];
  const subY: number[] = [];
  const subR: number[] = [];
  for (let i = 0; i < subCount; i++) {
    const a = (i / subCount) * Math.PI * 2 + variant * 1.1;
    subX.push(half + Math.cos(a) * 3.2);
    subY.push(half + Math.sin(a) * 2.6);
    subR.push(baseR * rng.range(0.76, 0.9));
  }

  // Shift lighting threshold based on 3D puff tier (underside vs crown)
  const tierBias = (shadeTier - 1.5) * 0.28;

  for (let y = 0; y < PUFF_SIZE; y++) {
    for (let x = 0; x < PUFF_SIZE; x++) {
      let minDist = ((x - half) * (x - half) + (y - half) * (y - half)) / (baseR * baseR);
      for (let i = 0; i < subCount; i++) {
        const dx = x - subX[i];
        const dy = y - subY[i];
        const d2 = (dx * dx + dy * dy) / (subR[i] * subR[i]);
        if (d2 < minDist) minDist = d2;
      }

      const ang = Math.atan2(y - half, x - half);
      const rough = Math.sin(ang * 5 + ph1) * 0.1 + Math.cos(ang * 3 + ph2) * 0.08;
      if (minDist > 1.0 + rough) continue;

      const bay = BAYER_4X4[((y & 3) << 2) | (x & 3)];
      if (minDist > 0.78 && bay > 0.65) continue;
      if (hazeTier === 2 && bay > 0.72 && minDist > 0.45) continue;

      // Directional sunlight from top-left (-0.45, -0.82) + spherical normal falloff
      const nx = (x - half) / baseR;
      const ny = (y - half) / baseR;
      const nz = Math.sqrt(Math.max(0, 1 - Math.min(1, minDist)));
      const light = -nx * 0.35 - ny * 0.65 + nz * 0.45 + tierBias;

      let band = 1;
      if (light < -0.15 + bay * 0.14) {
        band = 0;
      } else if (light < 0.22 + bay * 0.12) {
        band = 1;
      } else if (light < 0.58 - bay * 0.1) {
        band = 2;
      } else {
        band = 3;
      }

      g.fillStyle = tones[band];
      g.fillRect(x, y, 1, 1);
    }
  }

  return c;
}

export class CloudField {
  // [tier][shadeTier][variant]
  private readonly spriteSets = new Map<WeatherMode, (HTMLCanvasElement | null)[][][]>();
  private readonly clouds: CloudInstance[] = [];
  private readonly shadowCasters: CloudShadowCaster[] = [];
  private readonly seed: number;
  private readonly scratchPos: Vector3 = { x: 0, y: 0, z: 0 };
  private readonly scratchLocal: Vector3 = { x: 0, y: 0, z: 0 };
  private readonly renderPool: PooledRenderable[] = [];

  constructor(seed: number, count = 30) {
    this.seed = seed >>> 0;
    const rng = new SeededRandom(seed + 777);

    for (let i = 0; i < count; i++) {
      const rx = rng.range(56, 98);
      const ry = rx * rng.range(0.68, 0.9);
      const puffCount = 12 + rng.int(0, 6);
      const puffs: CloudPuff[] = [];

      // Base ring + flat-ish underside puffs
      const baseCount = Math.max(5, Math.floor(puffCount * 0.45));
      for (let k = 0; k < baseCount; k++) {
        const ang = (k / baseCount) * Math.PI * 2 + rng.range(-0.3, 0.3);
        const dist = rng.range(rx * 0.28, rx * 0.68);
        puffs.push({
          dx: Math.cos(ang) * dist,
          dy: Math.sin(ang) * dist * (ry / rx),
          dz: rng.range(-6, 3),
          radius: rng.range(24, 34),
          shadeBias: -0.35,
          variant: (i + k) % VARIANTS,
          isCore: false,
        });
      }

      // Mid body & billowing upper cumulus domes (true 3D vertical volume)
      const domeCount = puffCount - baseCount;
      for (let k = 0; k < domeCount; k++) {
        const isCrown = k < Math.max(2, Math.floor(domeCount * 0.4));
        const ang = (k / Math.max(1, domeCount)) * Math.PI * 2 + rng.range(-0.45, 0.45);
        const dist = isCrown ? rng.range(0, rx * 0.3) : rng.range(rx * 0.15, rx * 0.48);
        const dz = isCrown ? rng.range(16, 32) : rng.range(5, 16);
        puffs.push({
          dx: Math.cos(ang) * dist,
          dy: Math.sin(ang) * dist * (ry / rx),
          dz,
          radius: isCrown ? rng.range(26, 36) : rng.range(24, 32),
          shadeBias: isCrown ? 0.35 : 0.08,
          variant: (i + baseCount + k) % VARIANTS,
          isCore: !isCrown && k % 2 === 1,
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
        carves: [],
        activeCarve: null,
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

  private getSprites(weather: WeatherMode): (HTMLCanvasElement | null)[][][] {
    let set = this.spriteSets.get(weather);
    if (!set) {
      set = [];
      for (let tier = 0; tier < HAZE_TIERS; tier++) {
        const shadeRows: (HTMLCanvasElement | null)[][] = [];
        for (let s = 0; s < SHADE_TIERS; s++) {
          const row: (HTMLCanvasElement | null)[] = [];
          for (let v = 0; v < VARIANTS; v++) {
            row.push(makePuffSprite(this.seed + v * 131 + tier * 29 + s * 17, v, weather, tier, s));
          }
          shadeRows.push(row);
        }
        set.push(shadeRows);
      }
      this.spriteSets.set(weather, set);
    }
    return set;
  }

  private acquirePooled(index: number): PooledRenderable {
    if (index < this.renderPool.length) {
      return this.renderPool[index];
    }
    const entry: PooledRenderable = {
      sprite: null,
      drawX: 0,
      drawY: 0,
      wPx: 0,
      hPx: 0,
      item: {
        depth: 0,
        draw: (ctx) => {
          if (entry.sprite) {
            ctx.drawImage(entry.sprite, entry.drawX, entry.drawY, entry.wPx, entry.hPx);
          }
        },
      },
    };
    this.renderPool.push(entry);
    return entry;
  }

  update(dt: number, centerPos?: Vector3): void {
    const cx = centerPos ? centerPos.x : 0;
    const cy = centerPos ? centerPos.y : 0;
    const previousAircraftPosition = this.previousAircraftPosition;

    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.position.x += c.velocityX * dt;
      c.position.y += c.velocityY * dt;

      // Modular toroidal wrap around active flight center (handles large jumps & endless flight)
      const dx = ((((c.position.x - cx + HALF_SPAN) % CLOUD_SPAN) + CLOUD_SPAN) % CLOUD_SPAN) - HALF_SPAN;
      const dy = ((((c.position.y - cy + HALF_SPAN) % CLOUD_SPAN) + CLOUD_SPAN) % CLOUD_SPAN) - HALF_SPAN;
      c.position.x = cx + dx;
      c.position.y = cy + dy;

      for (let ci = c.carves.length - 1; ci >= 0; ci--) {
        const carve = c.carves[ci];
        carve.age += dt;
        if (carve.age > CLOUD_CARVE_LIFETIME) {
          if (c.activeCarve === carve) c.activeCarve = null;
          c.carves.splice(ci, 1);
        }
      }

      if (centerPos && previousAircraftPosition) {
        this.carveSweptPath(c, previousAircraftPosition, centerPos);
      } else {
        c.activeCarve = null;
      }
    }

    this.previousAircraftPosition = centerPos ? { ...centerPos } : null;
  }

  private previousAircraftPosition: Vector3 | null = null;

  private carveSweptPath(cloud: CloudInstance, from: Vector3, to: Vector3): void {
    const distance = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    if (distance > 240) {
      cloud.activeCarve = null;
      return;
    }
    const steps = Math.max(1, Math.ceil(distance / CLOUD_CARVE_SAMPLE_STEP));
    let firstInside: Vector3 | null = null;
    let lastInside: Vector3 | null = null;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const point = {
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
        z: from.z + (to.z - from.z) * t,
      };
      const dx = point.x - cloud.position.x;
      const dy = point.y - cloud.position.y;
      const dz = point.z - cloud.position.z;
      if (
        (dx * dx) / (cloud.boundRx * cloud.boundRx) + (dy * dy) / (cloud.boundRy * cloud.boundRy) > 1.15 ||
        dz < -50 ||
        dz > 70
      ) {
        continue;
      }

      let intersectsPuff = false;
      for (let pi = 0; pi < cloud.puffs.length; pi++) {
        const puff = cloud.puffs[pi];
        const pdx = dx - puff.dx;
        const pdy = dy - puff.dy;
        const pdz = dz - puff.dz;
        const puffRadius = puff.radius * 1.1;
        if (pdx * pdx + pdy * pdy + pdz * pdz <= puffRadius * puffRadius) {
          intersectsPuff = true;
          break;
        }
      }
      if (!intersectsPuff) continue;
      if (!firstInside) firstInside = point;
      lastInside = point;
    }

    if (!firstInside || !lastInside) {
      cloud.activeCarve = null;
      return;
    }

    const localFrom = {
      x: firstInside.x - cloud.position.x,
      y: firstInside.y - cloud.position.y,
      z: firstInside.z - cloud.position.z,
    };
    const localTo = {
      x: lastInside.x - cloud.position.x,
      y: lastInside.y - cloud.position.y,
      z: lastInside.z - cloud.position.z,
    };
    const active = cloud.activeCarve;
    if (active && Math.sqrt(pointSegmentDistanceSq(active.to, localFrom, localFrom)) <= CLOUD_CARVE_RADIUS * 2.5) {
      active.to = localTo;
      active.age = 0;
      return;
    }

    const carve: CloudCarve = {
      from: localFrom,
      to: localTo,
      radius: CLOUD_CARVE_RADIUS,
      age: 0,
    };
    cloud.carves.push(carve);
    if (cloud.carves.length > MAX_CLOUD_CARVES) cloud.carves.shift();
    cloud.activeCarve = carve;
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

  /** Returns [0, 1] immersion factor when the camera is inside a cloud volume. */
  getCameraImmersion(camPos: Vector3): number {
    let maxImmersion = 0;
    for (let i = 0; i < this.clouds.length; i++) {
      const cloud = this.clouds[i];
      const cdx = camPos.x - cloud.position.x;
      const cdy = camPos.y - cloud.position.y;
      const cdz = camPos.z - cloud.position.z;
      if (cdx * cdx + cdy * cdy > 140 * 140 || cdz < -36 || cdz > 62) continue;

      const localCamera = { x: cdx, y: cdy, z: cdz };
      if (cloud.carves.some((carve) => {
        const radius = carveRadiusAt(carve);
        return radius > 0 && pointSegmentDistanceSq(localCamera, carve.from, carve.to) < radius * radius;
      })) continue;

      for (let pi = 0; pi < cloud.puffs.length; pi++) {
        const p = cloud.puffs[pi];
        const dx = localCamera.x - p.dx;
        const dy = localCamera.y - p.dy;
        const dz = localCamera.z - p.dz;
        const dist = Math.hypot(dx / (p.radius * 1.35), dy / (p.radius * 1.35), dz / (p.radius * 0.95));
        if (dist < 1) {
          const factor = 1 - dist;
          if (factor > maxImmersion) maxImmersion = factor;
        }
      }
    }
    return maxImmersion;
  }

  collectRenderables(
    camera: CameraState,
    out: RenderableItem[],
    width = 384,
    height = 216,
    weather: WeatherMode = 'daylight',
    depthBuffer?: Float32Array
  ): void {
    const sprites = this.getSprites(weather);
    const scratch = this.scratchPos;
    let poolIdx = 0;

    for (let i = 0; i < this.clouds.length; i++) {
      const cloud = this.clouds[i];

      // Quick coarse frustum/range check on cloud center before iterating all puffs
      scratch.x = cloud.position.x;
      scratch.y = cloud.position.y;
      scratch.z = cloud.position.z + 10;
      const centerProj = projectPoint(scratch, camera, { width, height });
      if (centerProj.depth < -160) continue;

      const distantLod = centerProj.depth > 2200;

      for (let pi = 0; pi < cloud.puffs.length; pi++) {
        const p = cloud.puffs[pi];
        if (distantLod && p.isCore) continue;

        const localPuff = this.scratchLocal;
        localPuff.x = p.dx;
        localPuff.y = p.dy;
        localPuff.z = p.dz;
        let carveScale = 1;
        let hiddenByCarve = false;
        for (let ci = 0; ci < cloud.carves.length; ci++) {
          const carve = cloud.carves[ci];
          const carveRadius = carveRadiusAt(carve);
          if (carveRadius <= 0) continue;
          const distance = Math.sqrt(pointSegmentDistanceSq(localPuff, carve.from, carve.to));
          const innerRadius = carveRadius * 0.62;
          if (distance < innerRadius) {
            hiddenByCarve = true;
            break;
          }
          const outerRadius = carveRadius + p.radius * 0.68;
          if (distance < outerRadius) {
            const edgeScale = 0.2 + 0.8 * ((distance - innerRadius) / Math.max(1, outerRadius - innerRadius));
            carveScale = Math.min(carveScale, edgeScale);
          }
        }
        if (hiddenByCarve) continue;

        scratch.x = cloud.position.x + p.dx;
        scratch.y = cloud.position.y + p.dy;
        scratch.z = cloud.position.z + p.dz;

        const proj = projectPoint(scratch, camera, { width, height });
        if (!proj.visible) continue;

        const sizePx = Math.max(4, Math.round(p.radius * 2.25 * proj.scale * carveScale));
        if (
          proj.screenX + sizePx < 0 ||
          proj.screenX - sizePx > width ||
          proj.screenY + sizePx < 0 ||
          proj.screenY - sizePx > height
        ) {
          continue;
        }

        if (depthBuffer) {
          const px = Math.min(width - 1, Math.max(0, Math.round(proj.screenX)));
          const py = Math.min(height - 1, Math.max(0, Math.round(proj.screenY)));
          if (proj.depth > depthBuffer[py * width + px] + 18) {
            continue;
          }
        }

        const tier = proj.depth < 1200 ? 0 : proj.depth < 2400 ? 1 : 2;
        // View-dependent 3D shading: looking from above brightens crowns, from below darkens undersides
        const camAbove = camera.position.z > scratch.z ? 0.22 : -0.22;
        const sunDot = (-p.dx - p.dy) * 0.004;
        const shadeScore = p.shadeBias + camAbove + sunDot;
        const shadeTier =
          shadeScore < -0.18 ? 0 : shadeScore < 0.12 ? 1 : shadeScore < 0.42 ? 2 : 3;

        const sprite = sprites[tier][shadeTier][p.variant];
        if (!sprite) continue;

        const pooled = this.acquirePooled(poolIdx++);
        pooled.sprite = sprite;
        pooled.drawX = Math.round(proj.screenX - sizePx * 0.5);
        pooled.drawY = Math.round(proj.screenY - sizePx * 0.5);
        pooled.wPx = sizePx;
        pooled.hPx = sizePx;
        pooled.item.depth = proj.depth;
        out.push(pooled.item);
      }
    }
  }
}
