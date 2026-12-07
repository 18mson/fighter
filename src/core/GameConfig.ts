export type QualityPreset = 'low' | 'medium' | 'high';

export const QUALITY_HEIGHTS: Record<QualityPreset, number> = {
  low: 180,
  medium: 216,
  high: 320,
};

export const QUALITY_VIEW_DISTANCE: Record<QualityPreset, number> = {
  low: 4200,
  medium: 6400,
  high: 8000,
};

export const GAME_CONFIG = {
  INTERNAL_WIDTH: 384,
  INTERNAL_HEIGHT: 216,
  FIXED_DT: 1 / 60,
  MAX_FRAME_DELTA: 0.1,
  NEAR_PLANE: 8,
  FAR_PLANE: 7200,
  DEFAULT_FOCAL_LENGTH: 204,
  DEFAULT_ISLAND_SEED: 421337,
  WATER_LEVEL: 0,
  MIN_ALTITUDE: 10,
  MAX_ALTITUDE: 460,
  BASE_MIN_SPEED: 65,
  BASE_MAX_SPEED: 220,
  BOOST_MULTIPLIER: 1.55,
  THROTTLE_RATE: 0.65,
  ACCEL_RESPONSE: 2.8,
  YAW_RATE: 1.75,
  PITCH_RATE: 1.35,
  MAX_PITCH: 0.68,
  MAX_BANK: 0.88,
} as const;
