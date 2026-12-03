import { packAbgr, unpackRgb } from '../engine/PixelBuffer';
import type { WeatherMode } from '../world/Ocean';
import { bayer8, ditherRamp } from './Dither';

function hex(h: string): number {
  const v = parseInt(h.slice(1), 16);
  return packAbgr((v >> 16) & 255, (v >> 8) & 255, v & 255);
}

/**
 * Hue-shifted pixel-art material ramps:
 * shadows shift cooler (blue/violet) and highlights shift warmer/brighter.
 */
export interface WorldPaletteSet {
  fogAbgr: number;
  fogCss: string;
  skyRamp: number[];
  deepWaterRamp: number[];
  shallowWaterRamp: number[];
  foamAbgr: number;
  sparkleAbgr: number;
  sandRamp: number[];
  grassRamp: number[];
  forestRamp: number[];
  rockRamp: number[];
  snowRamp: number[];
  lavaRamp: number[];
  cloudShadowAbgr: number;
  sunDir: { x: number; y: number; z: number };
}

function makeFogTable(srcRamp: number[], fogAbgr: number, steps = 8): number[][] {
  const [fr, fg, fb] = unpackRgb(fogAbgr);
  const table: number[][] = [];
  for (let s = 0; s < steps; s++) {
    const t = s / (steps - 1);
    const inv = 1 - t;
    const row: number[] = [];
    for (let i = 0; i < srcRamp.length; i++) {
      const [r, g, b] = unpackRgb(srcRamp[i]);
      row.push(
        packAbgr(
          Math.round(r * inv + fr * t),
          Math.round(g * inv + fg * t),
          Math.round(b * inv + fb * t)
        )
      );
    }
    table.push(row);
  }
  return table;
}

const DAYLIGHT_SET: WorldPaletteSet = {
  fogAbgr: hex('#cce6f7'),
  fogCss: '#cce6f7',
  skyRamp: [
    hex('#2d64b8'),
    hex('#3b76c7'),
    hex('#4e8ad4'),
    hex('#659ede'),
    hex('#7fb4e6'),
    hex('#9bc9ee'),
    hex('#b4dbf3'),
    hex('#cce6f7'),
  ],
  deepWaterRamp: [hex('#0f2d68'), hex('#153d82'), hex('#1a4f9e'), hex('#2165b8')],
  shallowWaterRamp: [hex('#1c79a8'), hex('#2895bd'), hex('#3db4cc'), hex('#68cfcc')],
  foamAbgr: hex('#e6f7ff'),
  sparkleAbgr: hex('#ffffff'),
  sandRamp: [hex('#8c7558'), hex('#b89a67'), hex('#dbc084'), hex('#f0da9e')],
  grassRamp: [hex('#23542d'), hex('#387a34'), hex('#5aa33d'), hex('#85c447')],
  forestRamp: [hex('#133326'), hex('#1c4d2e'), hex('#2b6932'), hex('#3d853a')],
  rockRamp: [hex('#3c4659'), hex('#586273'), hex('#7a828f'), hex('#9da4ad')],
  snowRamp: [hex('#8fa4bf'), hex('#bac9db'), hex('#dce6f2'), hex('#f2f6fa')],
  lavaRamp: [hex('#5e1914'), hex('#9e2b17'), hex('#de5418'), hex('#f59e1d')],
  cloudShadowAbgr: hex('#0a1f4a'),
  sunDir: { x: -0.55, y: 0.55, z: 0.63 },
};

const SUNSET_SET: WorldPaletteSet = {
  fogAbgr: hex('#f7ba8a'),
  fogCss: '#f7ba8a',
  skyRamp: [
    hex('#451c54'),
    hex('#68255c'),
    hex('#8a305f'),
    hex('#ad4160'),
    hex('#cf5c60'),
    hex('#e37866'),
    hex('#f09a76'),
    hex('#f7ba8a'),
  ],
  deepWaterRamp: [hex('#131940'), hex('#1f2654'), hex('#2e376b'), hex('#454a80')],
  shallowWaterRamp: [hex('#2d4973'), hex('#426487'), hex('#688499'), hex('#999e9e')],
  foamAbgr: hex('#fce0bd'),
  sparkleAbgr: hex('#ffe9bd'),
  sandRamp: [hex('#66484f'), hex('#946858'), hex('#c48c62'), hex('#e8b576')],
  grassRamp: [hex('#1f3833'), hex('#345938'), hex('#587a3b'), hex('#859c44')],
  forestRamp: [hex('#13242b'), hex('#1e3830'), hex('#2d4f33'), hex('#426638')],
  rockRamp: [hex('#332c42'), hex('#4d4157'), hex('#6e5d6b'), hex('#967c80')],
  snowRamp: [hex('#7d6b8a'), hex('#ab8ea3'), hex('#d6b2b8'), hex('#f5d5cc')],
  lavaRamp: [hex('#5e1914'), hex('#9e2b17'), hex('#de5418'), hex('#f7b529')],
  cloudShadowAbgr: hex('#101233'),
  sunDir: { x: 0.35, y: 0.85, z: 0.39 },
};

const OVERCAST_SET: WorldPaletteSet = {
  fogAbgr: hex('#c2ccd6'),
  fogCss: '#c2ccd6',
  skyRamp: [hex('#4b5b6e'), hex('#627487'), hex('#7e8fa1'), hex('#98a7b5'), hex('#aebbc7'), hex('#c2ccd6')],
  deepWaterRamp: [hex('#142538'), hex('#1c334a'), hex('#25425c'), hex('#31536e')],
  shallowWaterRamp: [hex('#2c5c70'), hex('#3c7485'), hex('#518b99'), hex('#71a3ab')],
  foamAbgr: hex('#dce6ed'),
  sparkleAbgr: hex('#e8eff5'),
  sandRamp: [hex('#6e6258'), hex('#8f7f6c'), hex('#b09d82'), hex('#ccb99b')],
  grassRamp: [hex('#21402b'), hex('#325c34'), hex('#48783c'), hex('#679647')],
  forestRamp: [hex('#132924'), hex('#1c3d2d'), hex('#295433'), hex('#376b3b')],
  rockRamp: [hex('#343c47'), hex('#4b5461'), hex('#66707d'), hex('#86909c')],
  snowRamp: [hex('#7b8a9c'), hex('#9aa8b8'), hex('#b7c4d1'), hex('#d4dee8')],
  lavaRamp: [hex('#5e1914'), hex('#9e2b17'), hex('#de5418'), hex('#f59e1d')],
  cloudShadowAbgr: hex('#0e1a29'),
  sunDir: { x: -0.35, y: 0.5, z: 0.79 },
};

const STORM_SET: WorldPaletteSet = {
  fogAbgr: hex('#617182'),
  fogCss: '#617182',
  skyRamp: [hex('#101724'), hex('#1b2638'), hex('#28364a'), hex('#39495e'), hex('#4c5c70'), hex('#617182')],
  deepWaterRamp: [hex('#0a1524'), hex('#0f1f33'), hex('#162a42'), hex('#1e3752')],
  shallowWaterRamp: [hex('#1b3c4f'), hex('#254e61'), hex('#326373'), hex('#477882')],
  foamAbgr: hex('#b4c7d6'),
  sparkleAbgr: hex('#cbdbe8'),
  sandRamp: [hex('#474240'), hex('#5e5750'), hex('#786e61'), hex('#918674')],
  grassRamp: [hex('#152b22'), hex('#1e3d28'), hex('#2d522f'), hex('#3f6937')],
  forestRamp: [hex('#0d1c1a'), hex('#142b22'), hex('#1d3d28'), hex('#284f2f')],
  rockRamp: [hex('#222833'), hex('#323a47'), hex('#46505e'), hex('#5c6775')],
  snowRamp: [hex('#505d6e'), hex('#677687'), hex('#8291a1'), hex('#a1b0bf')],
  lavaRamp: [hex('#5e1914'), hex('#9e2b17'), hex('#de5418'), hex('#f59e1d')],
  cloudShadowAbgr: hex('#060c17'),
  sunDir: { x: -0.25, y: 0.4, z: 0.88 },
};

export const WORLD_PALETTES: Record<WeatherMode, WorldPaletteSet> = {
  daylight: DAYLIGHT_SET,
  sunset: SUNSET_SET,
  overcast: OVERCAST_SET,
  storm: STORM_SET,
};

export interface FogCache {
  sand: number[][];
  grass: number[][];
  forest: number[][];
  rock: number[][];
  snow: number[][];
  lava: number[][];
  deepWater: number[][];
  shallowWater: number[][];
  /**
   * Fast flat Uint32Array LUT: [fogStep * 32 + lightStep], where lightStep in [0..3].
   * Precomputing packed entries allows 1-step O(1) Bayer-dithered fog lookup per pixel.
   */
  flat: {
    sand: Uint32Array;
    grass: Uint32Array;
    forest: Uint32Array;
    rock: Uint32Array;
    snow: Uint32Array;
    lava: Uint32Array;
    deepWater: Uint32Array;
    shallowWater: Uint32Array;
  };
}

const FOG_STEPS = 10;

function flattenTable(table: number[][]): Uint32Array {
  const arr = new Uint32Array(FOG_STEPS * 4);
  for (let s = 0; s < FOG_STEPS; s++) {
    const row = table[s];
    for (let l = 0; l < 4; l++) {
      arr[(s << 2) | l] = row[Math.min(row.length - 1, l)] >>> 0;
    }
  }
  return arr;
}

function buildFogCache(set: WorldPaletteSet): FogCache {
  const sand = makeFogTable(set.sandRamp, set.fogAbgr, FOG_STEPS);
  const grass = makeFogTable(set.grassRamp, set.fogAbgr, FOG_STEPS);
  const forest = makeFogTable(set.forestRamp, set.fogAbgr, FOG_STEPS);
  const rock = makeFogTable(set.rockRamp, set.fogAbgr, FOG_STEPS);
  const snow = makeFogTable(set.snowRamp, set.fogAbgr, FOG_STEPS);
  const lava = makeFogTable(set.lavaRamp, set.fogAbgr, FOG_STEPS);
  const deepWater = makeFogTable(set.deepWaterRamp, set.fogAbgr, FOG_STEPS);
  const shallowWater = makeFogTable(set.shallowWaterRamp, set.fogAbgr, FOG_STEPS);
  return {
    sand,
    grass,
    forest,
    rock,
    snow,
    lava,
    deepWater,
    shallowWater,
    flat: {
      sand: flattenTable(sand),
      grass: flattenTable(grass),
      forest: flattenTable(forest),
      rock: flattenTable(rock),
      snow: flattenTable(snow),
      lava: flattenTable(lava),
      deepWater: flattenTable(deepWater),
      shallowWater: flattenTable(shallowWater),
    },
  };
}

export const WORLD_FOG_CACHES: Record<WeatherMode, FogCache> = {
  daylight: buildFogCache(DAYLIGHT_SET),
  sunset: buildFogCache(SUNSET_SET),
  overcast: buildFogCache(OVERCAST_SET),
  storm: buildFogCache(STORM_SET),
};

/**
 * Fast pre-fetched Bayer threshold lookup into a flattened FogCache LUT.
 */
export function sampleFlatFogDither(
  flatLut: Uint32Array,
  lightT: number,
  hazeT: number,
  bayer: number,
  fogAbgr: number
): number {
  if (hazeT >= 0.98) return fogAbgr;
  const fScaled = (hazeT <= 0 ? 0 : hazeT) * (FOG_STEPS - 1);
  const fBase = fScaled | 0;
  const fIdx = fScaled - fBase > bayer && fBase < FOG_STEPS - 1 ? fBase + 1 : fBase;

  const lScaled = (lightT <= 0 ? 0 : lightT >= 1 ? 0.9999 : lightT) * 3;
  const lBase = lScaled | 0;
  const lIdx = lScaled - lBase > bayer && lBase < 3 ? lBase + 1 : lBase;

  return flatLut[(fIdx << 2) | lIdx];
}

/**
 * Samples a material ramp with Bayer-dithered lighting AND Bayer-dithered distance fog.
 */
export function sampleMaterialFogDither(
  fogTable: number[][],
  lightT: number,
  hazeT: number,
  sx: number,
  sy: number,
  fogAbgr: number
): number {
  if (hazeT >= 0.98) return fogAbgr;
  const fScaled = (hazeT < 0 ? 0 : hazeT) * (FOG_STEPS - 1);
  const fBase = fScaled | 0;
  const fIdx = fScaled - fBase > bayer8(sx, sy) ? Math.min(FOG_STEPS - 1, fBase + 1) : fBase;
  return ditherRamp(fogTable[fIdx], lightT, sx, sy);
}
