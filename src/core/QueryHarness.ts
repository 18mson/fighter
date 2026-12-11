import type { CameraMode } from '../types';
import type { WeatherMode } from '../world/Ocean';
import type { QualityPreset } from './GameConfig';
import type { BossId } from '../sim/boss/BossDefs';
import type { CharacterId } from '../sim/PlayerSim';

export interface QueryHarnessParams {
  seed?: number;
  cam?: CameraMode;
  weather?: WeatherMode;
  time?: number;
  freeze: boolean;
  quality?: QualityPreset;
  pose?: 'low' | 'dive' | 'bank' | 'knife';
  eject: boolean;
  et?: number;
  /** Stage a boss entrance for visual QA (?boss=final). */
  boss?: BossId;
  /** Force the local character hull for visual QA (?character=mech-trooper). */
  character?: CharacterId;
}

export function parseQueryHarness(
  search = typeof window !== 'undefined' ? window.location.search : ''
): QueryHarnessParams {
  const params = new URLSearchParams(search);
  const seedRaw = params.get('seed');
  const camRaw = params.get('cam');
  const weatherRaw = params.get('weather');
  const timeRaw = params.get('t');
  const freeze = params.get('freeze') === '1';
  const qualityRaw = params.get('quality');
  const poseRaw = params.get('pose');
  const eject = params.get('eject') === '1';
  const etRaw = params.get('et');

  const seed = seedRaw !== null && !Number.isNaN(Number(seedRaw)) ? Number(seedRaw) >>> 0 : undefined;
  const cam: CameraMode | undefined =
    camRaw === 'chase' || camRaw === 'overhead' || camRaw === 'cockpit' ? camRaw : undefined;
  const weather: WeatherMode | undefined =
    weatherRaw === 'daylight' ||
    weatherRaw === 'sunset' ||
    weatherRaw === 'overcast' ||
    weatherRaw === 'storm'
      ? weatherRaw
      : undefined;
  const time = timeRaw !== null && !Number.isNaN(Number(timeRaw)) ? Number(timeRaw) : undefined;
  const quality: QualityPreset | undefined =
    qualityRaw === 'low' || qualityRaw === 'medium' || qualityRaw === 'high' ? qualityRaw : undefined;
  const pose: 'low' | 'dive' | 'bank' | 'knife' | undefined =
    poseRaw === 'low' || poseRaw === 'dive' || poseRaw === 'bank' || poseRaw === 'knife'
      ? poseRaw
      : undefined;
  const et = etRaw !== null && !Number.isNaN(Number(etRaw)) ? Math.max(0, Number(etRaw)) : undefined;
  const bossRaw = params.get('boss');
  const boss: BossId | undefined =
    bossRaw === 'bulwark' || bossRaw === 'carrier' || bossRaw === 'specter' || bossRaw === 'final'
      ? bossRaw
      : undefined;
  const characterRaw = params.get('character');
  const character: CharacterId | undefined =
    characterRaw === 'mech-trooper' || characterRaw === 'mech' ? 'mech-trooper' : characterRaw === 'pilot' ? 'pilot' : undefined;

  return { seed, cam, weather, time, freeze, quality, pose, eject, et, boss, character };
}
