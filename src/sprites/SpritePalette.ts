export interface AircraftPalette {
  hullLight: string;
  hullMid: string;
  hullDark: string;
  hullShadow: string;
  accentRed: string;
  accentOrange: string;
  canopyHighlight: string;
  canopyMain: string;
  canopyDark: string;
  engineDark: string;
  engineRim: string;
}

export const AIRCRAFT_PALETTE: AircraftPalette = {
  hullLight: '#7b8696',
  hullMid: '#4c5563',
  hullDark: '#2b313d',
  hullShadow: '#1a1e26',
  accentRed: '#d94816',
  accentOrange: '#ff6a1a',
  canopyHighlight: '#b8f2ff',
  canopyMain: '#47b8c9',
  canopyDark: '#1c5666',
  engineDark: '#14171f',
  engineRim: '#5c6675',
};

export const ENEMY_PALETTE: AircraftPalette = {
  hullLight: '#8c6142',
  hullMid: '#633c24',
  hullDark: '#3d2215',
  hullShadow: '#24130c',
  accentRed: '#dc2626',
  accentOrange: '#f59e0b',
  canopyHighlight: '#fef08a',
  canopyMain: '#fbbf24',
  canopyDark: '#b45309',
  engineDark: '#120e0c',
  engineRim: '#57534e',
};

export const THERMAL_PALETTE: AircraftPalette = {
  hullLight: '#ff4d4d',
  hullMid: '#dc2626',
  hullDark: '#991b1b',
  hullShadow: '#450a0a',
  accentRed: '#ff6b6b',
  accentOrange: '#ff9966',
  canopyHighlight: '#ffd6cc',
  canopyMain: '#ff7b54',
  canopyDark: '#b91c1c',
  engineDark: '#7f1d1d',
  engineRim: '#ff5252',
};

export const TERRAIN_PALETTE = {
  deepWater: '#0f294a',
  midWater: '#153b66',
  shallowWater: '#1e5f8a',
  foam: '#d9f2ff',
  sand: '#e8d08e',
  sandDark: '#c9ad68',
  grassLight: '#6ab04c',
  grassDark: '#468936',
  forest: '#2b662b',
  rockLight: '#7b8794',
  rockDark: '#52606d',
  summit: '#e2e8f0',
} as const;
