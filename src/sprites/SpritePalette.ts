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
  hullLight: '#e2e8f0',
  hullMid: '#94a3b8',
  hullDark: '#475569',
  hullShadow: '#334155',
  accentRed: '#ef4444',
  accentOrange: '#f97316',
  canopyHighlight: '#bae6fd',
  canopyMain: '#38bdf8',
  canopyDark: '#0369a1',
  engineDark: '#1e293b',
  engineRim: '#64748b',
};

export const ENEMY_PALETTE: AircraftPalette = {
  hullLight: '#52525b',
  hullMid: '#3f3f46',
  hullDark: '#27272a',
  hullShadow: '#18181b',
  accentRed: '#dc2626',
  accentOrange: '#fbbf24',
  canopyHighlight: '#fef08a',
  canopyMain: '#f59e0b',
  canopyDark: '#b45309',
  engineDark: '#09090b',
  engineRim: '#52525b',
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
