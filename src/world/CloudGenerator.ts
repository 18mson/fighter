import { SeededRandom } from '../core/Random';
import { projectPoint } from '../engine/Projection';
import { BAYER_4X4 } from '../rendering/Dither';
import type { CloudShadowCaster } from '../rendering/TerrainRaycaster';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import type { WeatherMode } from './Ocean';

interface CloudLobe {
  dx: number;
  dy: number;
  dz: number;
  rx: number;
  ry: number;
  variant: number;
  impactX: number;
  impactY: number;
  impactDelay: number;
}

export interface CloudInstance {
  position: Vector3;
  velocityX: number;
  velocityY: number;
  boundRx: number;
  boundRy: number;
  lobes: CloudLobe[];
  aircraftInside: boolean;
}

const CLOUD_SPAN = 4200;
const HALF_SPAN = CLOUD_SPAN * 0.5;
const SPRITE_W = 56;
const SPRITE_H = 26;
const VARIANTS = 5;
const HAZE_TIERS = 3;

const CLOUD_WEATHER_TONES: Record<WeatherMode, readonly [string, string, string]> = {
  daylight: ['#88a9d6', '#cee1f7', '#ffffff'],
  sunset: ['#7d5b82', '#d48d7e', '#ffe6c7'],
  overcast: ['#718194', '#9aa9b8', '#cfd9e3'],
  storm: ['#364354', '#506075', '#76889c'],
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

/**
 * Generates crisp pixel-art cumulus cloud sprite with flat base, multi-dome top,
 * 3-band shading + ordered Bayer dither edge & horizon haze tiering (zero globalAlpha).
 */
function makeCumulusSprite(
  seed: number,
  variant: number,
  weather: WeatherMode,
  hazeTier: number
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;

  const c = document.createElement('canvas');
  c.width = SPRITE_W;
  c.height = SPRITE_H;
  const g = c.getContext('2d');
  if (!g) return c;

  const rng = new SeededRandom(seed + variant * 193);
  const fogHex = WEATHER_FOG_HEX[weather];
  const baseTones = CLOUD_WEATHER_TONES[weather];
  const hazeBlend = hazeTier === 0 ? 0 : hazeTier === 1 ? 0.38 : 0.72;
  const tones = baseTones.map((t) => mixCss(t, fogHex, hazeBlend));

  // Build overlapping cumulus domes over a flat underside (baseline at y ~ 0.78 * H)
  const lobeCount = 4 + (variant % 3);
  const cxList: number[] = [];
  const cyList: number[] = [];
  const rxList: number[] = [];
  const ryList: number[] = [];

  for (let i = 0; i < lobeCount; i++) {
    const t = lobeCount === 1 ? 0.5 : i / (lobeCount - 1);
    const lx = 12 + t * (SPRITE_W - 24) + rng.range(-2.5, 2.5);
    const centerBias = 1 - Math.abs(t - 0.5) * 1.45;
    const lr = rng.range(6.5, 9.5) * (0.68 + centerBias * 0.45);
    const ly = SPRITE_H * 0.76 - lr * rng.range(0.55, 0.92);
    cxList.push(lx);
    cyList.push(ly);
    rxList.push(lr * 1.15);
    ryList.push(lr);
  }

  const flatBottomY = Math.round(SPRITE_H * 0.79);
  const ph1 = rng.range(0, 6.28);
  const ph2 = rng.range(0, 6.28);

  for (let y = 0; y < SPRITE_H; y++) {
    if (y > flatBottomY + 1) continue;
    for (let x = 0; x < SPRITE_W; x++) {
      let bestField = 2.0;
      let maxHNorm = 0;

      for (let i = 0; i < lobeCount; i++) {
        const dx = (x - cxList[i]) / rxList[i];
        const dy = (y - cyList[i]) / ryList[i];
        // Flatten bottom below lobe midline cleanly
        const effDy = dy > 0.28 ? dy * 1.65 : dy;
        const d2 = dx * dx + effDy * effDy;
        if (d2 < bestField) {
          bestField = d2;
          maxHNorm = Math.max(0, Math.min(1, (flatBottomY - y) / Math.max(4, ryList[i] * 1.65)));
        }
      }

      // Crisp pixel-art rough outline silhouette
      const jitter = Math.sin(x * 0.65 + ph1) * 0.12 + Math.cos(x * 1.15 + ph2) * 0.08;
      if (bestField > 0.96 + jitter) continue;
      if (y > flatBottomY && ((x + variant) & 1) === 0) continue;

      const bay = BAYER_4X4[((y & 3) << 2) | (x & 3)];
      if (hazeTier === 2 && bay > 0.68 && bestField > 0.45) continue;

      // Directional sunlight from top-left + cool bottom belly band
      const xBias = (SPRITE_W * 0.4 - x) * 0.008;
      const shadeT = maxHNorm + xBias;
      let band = 1;
      if (y >= flatBottomY - 3 || shadeT < 0.34 + bay * 0.12) {
        band = 0;
      } else if (shadeT > 0.64 - bay * 0.1) {
        band = 2;
      }
      g.fillStyle = tones[band];
      g.fillRect(x, y, 1, 1);
    }
  }

  return c;
}

export class CloudField {
  private readonly spriteSets = new Map<WeatherMode, (HTMLCanvasElement | null)[][]>();
  private readonly clouds: CloudInstance[] = [];
  private readonly shadowCasters: CloudShadowCaster[] = [];
  private readonly seed: number;

  constructor(seed: number, count = 30) {
    this.seed = seed >>> 0;
    const rng = new SeededRandom(seed + 777);

    for (let i = 0; i < count; i++) {
      const rx = rng.range(52, 92);
      const ry = rx * rng.range(0.65, 0.88);
      const lobeCount = 2 + rng.int(0, 2);
      const lobes: CloudLobe[] = [];
      for (let k = 0; k < lobeCount; k++) {
        const ang = (k / lobeCount) * Math.PI * 2 + rng.range(-0.4, 0.4);
        const dist = k === 0 ? 0 : rng.range(rx * 0.25, rx * 0.55);
        const scale = k === 0 ? 1.0 : rng.range(0.6, 0.85);
        lobes.push({
          dx: Math.cos(ang) * dist,
          dy: Math.sin(ang) * dist * 0.72,
          dz: k === 0 ? 0 : rng.range(-4, 6),
          rx: rx * scale,
          ry: ry * scale,
          variant: (i + k) % VARIANTS,
          impactX: 0,
          impactY: 0,
          impactDelay: 0,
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
        lobes,
        aircraftInside: false,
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

  private getSprites(weather: WeatherMode): (HTMLCanvasElement | null)[][] {
    let set = this.spriteSets.get(weather);
    if (!set) {
      set = [];
      for (let tier = 0; tier < HAZE_TIERS; tier++) {
        const row: (HTMLCanvasElement | null)[] = [];
        for (let v = 0; v < VARIANTS; v++) {
          row.push(makeCumulusSprite(this.seed + v * 131 + tier * 29, v, weather, tier));
        }
        set.push(row);
      }
      this.spriteSets.set(weather, set);
    }
    return set;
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

      for (const lobe of c.lobes) {
        if (lobe.impactDelay > 0) {
          lobe.impactDelay = Math.max(0, lobe.impactDelay - dt);
          continue;
        }
        lobe.impactX *= Math.exp(-1.15 * dt);
        lobe.impactY *= Math.exp(-1.15 * dt);
      }

      if (centerPos) {
        const dx = centerPos.x - c.position.x;
        const dy = centerPos.y - c.position.y;
        const dz = centerPos.z - c.position.z;
        const inside = (dx * dx) / (c.boundRx * c.boundRx) + (dy * dy) / (c.boundRy * c.boundRy) < 0.18 && Math.abs(dz) < 20;

        if (inside && !c.aircraftInside) {
          for (let li = 0; li < c.lobes.length; li++) {
            const lobe = c.lobes[li];
            const radialX = lobe.dx;
            const radialY = lobe.dy;
            const length = Math.hypot(radialX, radialY) || 1;
            lobe.impactDelay = 0.12 + li * 0.035;
            lobe.impactX += (radialX / length) * 42;
            lobe.impactY += (radialY / length) * 30;
          }
        }
        c.aircraftInside = inside;
      }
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

  /** Returns [0, 1] immersion factor when the camera is inside a cloud volume. */
  getCameraImmersion(camPos: Vector3): number {
    let maxImmersion = 0;
    for (const cloud of this.clouds) {
      const cdx = camPos.x - cloud.position.x;
      const cdy = camPos.y - cloud.position.y;
      const cdz = camPos.z - cloud.position.z;
      if (cdx * cdx + cdy * cdy > 135 * 135 || Math.abs(cdz) > 48) continue;

      for (const l of cloud.lobes) {
        const dx = camPos.x - (cloud.position.x + l.dx);
        const dy = camPos.y - (cloud.position.y + l.dy);
        const dz = camPos.z - (cloud.position.z + l.dz);
        const dist = Math.hypot(dx / l.rx, dy / l.ry, dz / 26);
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

    for (let i = 0; i < this.clouds.length; i++) {
      const cloud = this.clouds[i];
      for (let li = 0; li < cloud.lobes.length; li++) {
        const l = cloud.lobes[li];
        const proj = projectPoint(
          {
            x: cloud.position.x + l.dx + l.impactX,
            y: cloud.position.y + l.dy + l.impactY,
            z: cloud.position.z + l.dz,
          },
          camera,
          { width, height }
        );
        if (!proj.visible) continue;

        const wPx = Math.max(8, Math.round(l.rx * 2.1 * proj.scale));
        const hPx = Math.max(4, Math.round(wPx * (SPRITE_H / SPRITE_W)));
        if (
          proj.screenX + wPx < 0 ||
          proj.screenX - wPx > width ||
          proj.screenY + hPx < 0 ||
          proj.screenY - hPx > height
        ) {
          continue;
        }

        // Depth-buffer occlusion check against mountain ridges
        if (depthBuffer) {
          const px = Math.min(width - 1, Math.max(0, Math.round(proj.screenX)));
          const py = Math.min(height - 1, Math.max(0, Math.round(proj.screenY)));
          if (proj.depth > depthBuffer[py * width + px] + 18) {
            continue;
          }
        }

        const tier = proj.depth < 1200 ? 0 : proj.depth < 2400 ? 1 : 2;
        const sprite = sprites[tier][l.variant];
        if (!sprite) continue;

        const drawX = Math.round(proj.screenX - wPx * 0.5);
        const drawY = Math.round(proj.screenY - hPx * 0.5);
        out.push({
          depth: proj.depth,
          draw: (ctx) => {
            ctx.drawImage(sprite, drawX, drawY, wPx, hPx);
          },
        });
      }
    }
  }
}
