export type EnemyKindId =
  | 'interceptor'
  | 'striker'
  | 'laser_gunner'
  | 'lancer'
  | 'aegis'
  | 'warder'
  | 'drone'
  | 'gunship'
  | 'weaver';

export type EnemyWeaponKind =
  | 'missile'
  | 'cannon_burst'
  | 'laser'
  | 'salvo4'
  | 'light_cannon'
  | 'fan_cannon';

/**
 * Per-kind weapon tuning (Fase 2). Fields that do not apply to a kind's weapon
 * carry the legacy defaults and are ignored by its firing branch.
 */
export interface EnemyWeaponParams {
  /** Fire only inside this distance band (world units). */
  rangeMin: number;
  rangeMax: number;
  /** Alignment gate: fire only below this absolute yaw error (rad). */
  maxYawErrRad: number;
  /** [min, max] seconds added to the weapon cooldown after a volley (seeded roll). */
  cooldownSec: readonly [number, number];
  /** Telegraph (aim warning) before a burst/fan volley, seconds. */
  telegraphSec: number;
  /** Aimed-bolt lead: fraction of the target's time-to-go led. 0 = aim at current position. */
  leadFactor: number;
  /** Caller-side seeded jitter applied to aimed bolts (rad). 0 = exact aim. */
  jitterRad: number;
  boltSpeed: number;
  burstCount: number;
  burstIntervalSec: number;
  fanCount: number;
  fanGapRad: number;
  salvoCount: number;
  /** Seconds between staggered salvo launches. 0 = instant salvo (legacy twin). */
  staggerSec: number;
  missileTurnRate: number;
  missileCruiseSpeed: number;
  /** Fraction of laser charge during which the beam still tracks, then locks. */
  laserTrackFraction: number;
}

export interface EnemyKindDef {
  id: EnemyKindId;
  maxHealth: number;
  maxShield: number;
  speed: number;
  turnRate: number;
  weapon: EnemyWeaponKind;
  /**
   * Visual/hit scale relative to a standard fighter. Applied at spawn to both
   * `renderScaleMul` and `hitScaleMul` (cannon hit radius follows the same
   * factor, see Simulation.resolveCannonHitsOnEnemies).
   */
  scale: number;
  weaponParams: EnemyWeaponParams;
}

const BASE_PARAMS: EnemyWeaponParams = {
  rangeMin: 0,
  rangeMax: 760,
  maxYawErrRad: 0.45,
  cooldownSec: [3.2, 4.6],
  telegraphSec: 0.4,
  leadFactor: 0,
  jitterRad: 0,
  boltSpeed: 460,
  burstCount: 3,
  burstIntervalSec: 0.12,
  fanCount: 1,
  fanGapRad: 0,
  salvoCount: 2,
  staggerSec: 0,
  missileTurnRate: 2.6,
  missileCruiseSpeed: 235,
  laserTrackFraction: 0.7917,
};

export const ENEMY_KINDS: Record<EnemyKindId, EnemyKindDef> = {
  interceptor: {
    id: 'interceptor',
    maxHealth: 100,
    maxShield: 0,
    speed: 118,
    turnRate: 0.78,
    weapon: 'missile',
    scale: 1.0,
    weaponParams: {
      ...BASE_PARAMS,
      rangeMin: 280,
      rangeMax: 1000,
      maxYawErrRad: 0.48,
      cooldownSec: [9, 13],
    },
  },
  striker: {
    id: 'striker',
    maxHealth: 60,
    maxShield: 0,
    speed: 146,
    turnRate: 1.05,
    weapon: 'cannon_burst',
    scale: 0.95,
    weaponParams: {
      ...BASE_PARAMS,
      // Predictive burst: 4 bolts, tighter interval, half-lead on a crossing target.
      leadFactor: 0.5,
      burstCount: 4,
      burstIntervalSec: 0.09,
    },
  },
  laser_gunner: {
    id: 'laser_gunner',
    maxHealth: 120,
    maxShield: 0,
    speed: 108,
    turnRate: 0.7,
    weapon: 'laser',
    scale: 1.0,
    weaponParams: {
      ...BASE_PARAMS,
      rangeMin: 220,
      rangeMax: 980,
      maxYawErrRad: 0.55,
      cooldownSec: [5.5, 7],
      // Beam locks at 60% of charge (legacy locked at ~79%): fairer dodge window.
      laserTrackFraction: 0.6,
    },
  },
  lancer: {
    id: 'lancer',
    maxHealth: 160,
    maxShield: 0,
    speed: 112,
    turnRate: 0.65,
    weapon: 'salvo4',
    scale: 1.15,
    weaponParams: {
      ...BASE_PARAMS,
      rangeMin: 300,
      rangeMax: 1500,
      maxYawErrRad: 0.55,
      cooldownSec: [7.5, 9.5],
      salvoCount: 4,
      staggerSec: 0.45,
    },
  },
  aegis: {
    id: 'aegis',
    maxHealth: 100,
    maxShield: 80,
    speed: 104,
    turnRate: 0.68,
    weapon: 'missile',
    scale: 1.05,
    weaponParams: {
      ...BASE_PARAMS,
      rangeMin: 280,
      rangeMax: 1000,
      maxYawErrRad: 0.48,
      cooldownSec: [9, 13],
    },
  },
  warder: {
    id: 'warder',
    maxHealth: 100,
    maxShield: 100,
    speed: 100,
    turnRate: 0.62,
    weapon: 'cannon_burst',
    scale: 1.1,
    weaponParams: {
      ...BASE_PARAMS,
      rangeMax: 780,
      maxYawErrRad: 0.5,
      cooldownSec: [4, 5.6],
      telegraphSec: 0.5,
      leadFactor: 0.2,
      // One fan volley per telegraph cycle instead of a burst stream.
      fanCount: 3,
      fanGapRad: 0.07,
    },
  },
  drone: {
    id: 'drone',
    maxHealth: 20,
    maxShield: 0,
    speed: 152,
    turnRate: 1.25,
    weapon: 'light_cannon',
    scale: 0.55,
    weaponParams: {
      ...BASE_PARAMS,
      rangeMax: 650,
      maxYawErrRad: 0.5,
      cooldownSec: [2.2, 3],
      boltSpeed: 420,
      jitterRad: 0.015,
    },
  },
  gunship: {
    id: 'gunship',
    maxHealth: 320,
    maxShield: 0,
    speed: 92,
    turnRate: 0.5,
    weapon: 'fan_cannon',
    scale: 1.3,
    weaponParams: {
      ...BASE_PARAMS,
      rangeMax: 850,
      maxYawErrRad: 0.5,
      cooldownSec: [4.5, 5.5],
      telegraphSec: 0.6,
      leadFactor: 0.25,
      fanCount: 5,
      fanGapRad: 0.09,
    },
  },
  weaver: {
    id: 'weaver',
    maxHealth: 80,
    maxShield: 0,
    speed: 140,
    turnRate: 1.25,
    weapon: 'missile',
    scale: 0.9,
    weaponParams: {
      ...BASE_PARAMS,
      rangeMin: 260,
      rangeMax: 1050,
      maxYawErrRad: 0.5,
      // Single curvy missile on a short cycle (its own branch, no shared salvo gate).
      cooldownSec: [5, 6],
      salvoCount: 1,
      missileTurnRate: 3.6,
      missileCruiseSpeed: 205,
    },
  },
};
