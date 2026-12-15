import type { QualityPreset } from '../core/GameConfig';
import {
  defaultBindings,
  sanitizeGamepadBindings,
  sanitizeKeyBindings,
  type GamepadBindingsMap,
  type KeyBindingsMap,
} from '../core/KeyBindings';
import type { WeatherMode } from '../world/Ocean';

export interface GameSettings {
  muted: boolean;
  weather: WeatherMode;
  cloudCount: number;
  bestScore: number;
  quality: QualityPreset;
  /** Slow-motion pulse on a perfect evade (offline only; online keeps cosmetics). */
  perfectEvadeSlowMo: boolean;
  /** Rebindable keyboard slots per action (primary + alternatives). */
  keyBindings: KeyBindingsMap;
  /** Rebindable gamepad buttons per action. */
  gamepadBindings: GamepadBindingsMap;
  /** Whether webcam 3D head-tracking is enabled. */
  headTrackingEnabled: boolean;
  /** Head-tracking parallax sensitivity multiplier. */
  headTrackingSensitivity: number;
}

const STORAGE_KEY = 'fighter_settings_v1';

const DEFAULT_SETTINGS: GameSettings = {
  muted: false,
  weather: 'daylight',
  cloudCount: 30,
  bestScore: 0,
  quality: 'medium',
  perfectEvadeSlowMo: true,
  keyBindings: {},
  gamepadBindings: {},
  headTrackingEnabled: false,
  headTrackingSensitivity: 1.2,
};

function freshDefaults(): GameSettings {
  const bindings = defaultBindings();
  return { ...DEFAULT_SETTINGS, keyBindings: bindings.keyboard, gamepadBindings: bindings.gamepad };
}

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return freshDefaults();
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
      keyBindings: sanitizeKeyBindings(parsed.keyBindings),
      gamepadBindings: sanitizeGamepadBindings(parsed.gamepadBindings),
      headTrackingEnabled:
        typeof parsed.headTrackingEnabled === 'boolean'
          ? parsed.headTrackingEnabled
          : DEFAULT_SETTINGS.headTrackingEnabled,
      headTrackingSensitivity:
        typeof parsed.headTrackingSensitivity === 'number'
          ? Math.max(0.2, Math.min(3.0, parsed.headTrackingSensitivity))
          : DEFAULT_SETTINGS.headTrackingSensitivity,
    };
  } catch {
    return freshDefaults();
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private mode errors
  }
}
