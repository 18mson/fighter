export type BossId = 'bulwark' | 'carrier' | 'specter' | 'final';

export interface BossDef {
  id: BossId;
  displayName: string;
  maxHealth: number;
  speed: number;
  turnRate: number;
  scale: number;
  hitScale?: number;
  phaseThresholds: readonly number[];
  /** Seconds the scripted entrance lasts (invulnerable, not attacking). */
  entranceDuration: number;
  /** Distance (world units) from the player where the entrance ends. */
  entranceHoldDistance: number;
}

export const BOSS_DEFS: Record<BossId, BossDef> = {
  bulwark: {
    id: 'bulwark',
    displayName: 'BULWARK',
    maxHealth: 600,
    speed: 78,
    turnRate: 0.42,
    scale: 2.0,
    phaseThresholds: [0.5],
    entranceDuration: 5,
    entranceHoldDistance: 430,
  },
  carrier: {
    id: 'carrier',
    displayName: 'CARRIER',
    maxHealth: 1000,
    speed: 38,
    turnRate: 0.25,
    scale: 4.0,
    hitScale: 2.6,
    phaseThresholds: [0.6, 0.25],
    entranceDuration: 5,
    entranceHoldDistance: 540,
  },
  specter: {
    id: 'specter',
    displayName: 'SPECTER',
    maxHealth: 900,
    speed: 142,
    turnRate: 1.05,
    scale: 1.35,
    phaseThresholds: [0.6, 0.3],
    entranceDuration: 5,
    entranceHoldDistance: 470,
  },
  final: {
    id: 'final',
    displayName: 'IRON MAN',
    maxHealth: 1800,
    speed: 148,
    turnRate: 1.15,
    scale: 1.5,
    phaseThresholds: [0.7, 0.4],
    entranceDuration: 5,
    entranceHoldDistance: 460,
  },
};
