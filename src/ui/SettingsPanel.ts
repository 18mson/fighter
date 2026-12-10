import type { QualityPreset } from '../core/GameConfig';
import type { WeatherMode } from '../world/Ocean';

export interface GameSettings {
  muted: boolean;
  weather: WeatherMode;
  cloudCount: number;
  bestScore: number;
  quality: QualityPreset;
  /** Slow-motion pulse on a perfect evade (offline only; online keeps cosmetics). */
  perfectEvadeSlowMo: boolean;
}

const STORAGE_KEY = 'fighter_settings_v1';

const DEFAULT_SETTINGS: GameSettings = {
  muted: false,
  weather: 'daylight',
  cloudCount: 30,
  bestScore: 0,
  quality: 'medium',
  perfectEvadeSlowMo: true,
};

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : DEFAULT_SETTINGS.muted,
      weather:
        parsed.weather === 'daylight' ||
        parsed.weather === 'sunset' ||
        parsed.weather === 'overcast' ||
        parsed.weather === 'storm'
          ? parsed.weather
          : DEFAULT_SETTINGS.weather,
      cloudCount:
        typeof parsed.cloudCount === 'number'
          ? Math.max(6, Math.min(60, parsed.cloudCount))
          : DEFAULT_SETTINGS.cloudCount,
      bestScore: typeof parsed.bestScore === 'number' ? Math.max(0, parsed.bestScore) : 0,
      quality:
        parsed.quality === 'low' || parsed.quality === 'medium' || parsed.quality === 'high'
          ? parsed.quality
          : DEFAULT_SETTINGS.quality,
      perfectEvadeSlowMo:
        typeof parsed.perfectEvadeSlowMo === 'boolean'
          ? parsed.perfectEvadeSlowMo
          : DEFAULT_SETTINGS.perfectEvadeSlowMo,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private mode errors
  }
}
