import { projectPoint } from '../engine/Projection';
import { TERRAIN_PALETTE } from '../sprites/SpritePalette';
import type { CameraState } from '../types';

export type WeatherMode = 'daylight' | 'sunset' | 'storm';

interface WeatherPalette {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  oceanHorizon: string;
  oceanShallow: string;
  oceanMid: string;
  oceanDeep: string;
  haze: string;
}

const WEATHER_PALETTES: Record<WeatherMode, WeatherPalette> = {
  daylight: {
    skyTop: '#1d4ed8',
    skyMid: '#38bdf8',
    skyHorizon: '#bae6fd',
    oceanHorizon: '#2563eb',
    oceanShallow: TERRAIN_PALETTE.shallowWater,
    oceanMid: TERRAIN_PALETTE.midWater,
    oceanDeep: TERRAIN_PALETTE.deepWater,
    haze: 'rgba(217, 242, 255, 0.45)',
  },
  sunset: {
    skyTop: '#311042',
    skyMid: '#be185d',
    skyHorizon: '#fdba74',
    oceanHorizon: '#9a3412',
    oceanShallow: '#1e3a5f',
    oceanMid: '#172554',
    oceanDeep: '#090d1f',
    haze: 'rgba(253, 186, 116, 0.5)',
  },
  storm: {
    skyTop: '#0f172a',
    skyMid: '#334155',
    skyHorizon: '#64748b',
    oceanHorizon: '#334155',
    oceanShallow: '#1e3a4c',
    oceanMid: '#112233',
    oceanDeep: '#09111a',
    haze: 'rgba(148, 163, 184, 0.48)',
  },
};

export class OceanRenderer {
  renderSkyAndOcean(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    time: number,
    weather: WeatherMode = 'daylight',
    width = 640,
    height = 360
  ): void {
    const palette = WEATHER_PALETTES[weather];
    const halfW = width * 0.5;
    const halfH = height * 0.5;

    // Horizon screen Y at center when roll = 0
    const clampedPitch = Math.max(-1.45, Math.min(1.45, camera.pitch));
    const horizonOffsetY = Math.tan(clampedPitch) * camera.focalLength;
    const horizonY = halfH + horizonOffsetY;

    ctx.save();
    ctx.translate(halfW, halfH);
    ctx.rotate(-camera.roll);

    const localHorizonY = horizonY - halfH;
    const big = width + height;

    // Sky fill above horizon
    const skyGrad = ctx.createLinearGradient(0, -big, 0, localHorizonY);
    skyGrad.addColorStop(0, palette.skyTop);
    skyGrad.addColorStop(0.65, palette.skyMid);
    skyGrad.addColorStop(1, palette.skyHorizon);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-big, -big, big * 2, big + localHorizonY + 2);

    // Ocean fill below horizon
    const oceanGrad = ctx.createLinearGradient(0, localHorizonY, 0, big);
    oceanGrad.addColorStop(0, palette.oceanHorizon);
    oceanGrad.addColorStop(0.18, palette.oceanShallow);
    oceanGrad.addColorStop(0.65, palette.oceanMid);
    oceanGrad.addColorStop(1, palette.oceanDeep);
    ctx.fillStyle = oceanGrad;
    ctx.fillRect(-big, localHorizonY, big * 2, big - localHorizonY + 2);

    // Crisp horizon haze band
    ctx.fillStyle = palette.haze;
    ctx.fillRect(-big, localHorizonY - 2, big * 2, 4);

    ctx.restore();

    // Animated world-space wave crests on z = 0
    this.renderWaves(ctx, camera, time, width, height);
  }

  private renderWaves(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    time: number,
    width: number,
    height: number
  ): void {
    const spacing = 72;
    const range = 1150;
    const baseGridX = Math.floor(camera.position.x / spacing) * spacing;
    const baseGridY = Math.floor(camera.position.y / spacing) * spacing;

    for (let wy = baseGridY - range; wy <= baseGridY + range; wy += spacing) {
      for (let wx = baseGridX - range; wx <= baseGridX + range; wx += spacing) {
        const hash = Math.sin(wx * 12.9898 + wy * 78.233) * 43758.5453;
        const frac = hash - Math.floor(hash);
        if (frac < 0.35) continue;

        const phase = time * 1.8 + frac * Math.PI * 2;
        const driftX = wx + Math.sin(phase) * 8;
        const driftY = wy + Math.cos(phase * 0.7) * 5;

        const proj = projectPoint({ x: driftX, y: driftY, z: 0 }, camera, {
          width,
          height,
        });
        if (!proj.visible) continue;
        if (
          proj.screenX < -20 ||
          proj.screenX > width + 20 ||
          proj.screenY < -10 ||
          proj.screenY > height + 10
        ) {
          continue;
        }

        const waveW = Math.max(2, Math.round((8 + frac * 10) * proj.scale));
        const waveH = Math.max(1, Math.round(1.5 * proj.scale));
        const alpha = Math.max(0.08, Math.min(0.45, 1 - proj.depth / 1400));
        const shimmer = 0.65 + 0.35 * Math.sin(phase * 1.5);

        ctx.fillStyle =
          frac > 0.85
            ? `rgba(217, 242, 255, ${(alpha * shimmer).toFixed(2)})`
            : `rgba(125, 211, 252, ${(alpha * 0.65).toFixed(2)})`;
        ctx.fillRect(
          Math.round(proj.screenX - waveW * 0.5),
          Math.round(proj.screenY),
          waveW,
          waveH
        );
      }
    }
  }
}
