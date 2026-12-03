import type { WeatherMode } from '../world/Ocean';

export interface AtmospherePreset {
  mode: WeatherMode;
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  oceanHorizon: string;
  oceanShallow: string;
  oceanMid: string;
  oceanDeep: string;
  hazeColor: string;
  fogRgb: [number, number, number];
  fogStart: number;
  fogEnd: number;
  sunDir: { x: number; y: number; z: number };
  sunGlintColor: string;
  cloudTint: string;
  ambientBoost: number;
  whitecapThreshold: number;
}

export const ATMOSPHERE_PRESETS: Record<WeatherMode, AtmospherePreset> = {
  daylight: {
    mode: 'daylight',
    skyTop: '#1d4ed8',
    skyMid: '#38bdf8',
    skyHorizon: '#bae6fd',
    oceanHorizon: '#2563eb',
    oceanShallow: '#1e5f8a',
    oceanMid: '#153b66',
    oceanDeep: '#0f294a',
    hazeColor: 'rgba(217, 242, 255, 0.48)',
    fogRgb: [186, 230, 253],
    fogStart: 1200,
    fogEnd: 3800,
    sunDir: { x: -0.45, y: 0.65, z: 0.61 },
    sunGlintColor: 'rgba(254, 249, 195, 0.42)',
    cloudTint: '#ffffff',
    ambientBoost: 1.0,
    whitecapThreshold: 0.88,
  },
  sunset: {
    mode: 'sunset',
    skyTop: '#311042',
    skyMid: '#be185d',
    skyHorizon: '#fdba74',
    oceanHorizon: '#9a3412',
    oceanShallow: '#1e3a5f',
    oceanMid: '#172554',
    oceanDeep: '#090d1f',
    hazeColor: 'rgba(253, 186, 116, 0.52)',
    fogRgb: [253, 186, 116],
    fogStart: 1050,
    fogEnd: 3400,
    sunDir: { x: 0.35, y: 0.88, z: 0.32 },
    sunGlintColor: 'rgba(253, 186, 116, 0.55)',
    cloudTint: '#fed7aa',
    ambientBoost: 0.92,
    whitecapThreshold: 0.86,
  },
  overcast: {
    mode: 'overcast',
    skyTop: '#475569',
    skyMid: '#94a3b8',
    skyHorizon: '#cbd5e1',
    oceanHorizon: '#64748b',
    oceanShallow: '#284b63',
    oceanMid: '#1d3549',
    oceanDeep: '#10202e',
    hazeColor: 'rgba(203, 213, 225, 0.55)',
    fogRgb: [203, 213, 225],
    fogStart: 900,
    fogEnd: 2900,
    sunDir: { x: -0.3, y: 0.5, z: 0.81 },
    sunGlintColor: 'rgba(226, 232, 240, 0.22)',
    cloudTint: '#cbd5e1',
    ambientBoost: 0.85,
    whitecapThreshold: 0.82,
  },
  storm: {
    mode: 'storm',
    skyTop: '#0f172a',
    skyMid: '#334155',
    skyHorizon: '#64748b',
    oceanHorizon: '#334155',
    oceanShallow: '#1e3a4c',
    oceanMid: '#112233',
    oceanDeep: '#09111a',
    hazeColor: 'rgba(148, 163, 184, 0.52)',
    fogRgb: [100, 116, 139],
    fogStart: 750,
    fogEnd: 2500,
    sunDir: { x: -0.25, y: 0.4, z: 0.88 },
    sunGlintColor: 'rgba(148, 163, 184, 0.14)',
    cloudTint: '#94a3b8',
    ambientBoost: 0.76,
    whitecapThreshold: 0.72,
  },
};
