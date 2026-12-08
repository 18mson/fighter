export type EnemyKindId =
  | 'interceptor'
  | 'striker'
  | 'laser_gunner'
  | 'lancer'
  | 'aegis'
  | 'warder'
  | 'drone';

export type EnemyWeaponKind =
  | 'missile'
  | 'cannon_burst'
  | 'laser'
  | 'salvo4'
  | 'light_cannon';

export interface EnemyKindDef {
  id: EnemyKindId;
  maxHealth: number;
  maxShield: number;
  speed: number;
  turnRate: number;
  weapon: EnemyWeaponKind;
}

export const ENEMY_KINDS: Record<EnemyKindId, EnemyKindDef> = {
  interceptor: {
    id: 'interceptor',
    maxHealth: 100,
    maxShield: 0,
    speed: 118,
    turnRate: 0.78,
    weapon: 'missile',
  },
  striker: {
    id: 'striker',
    maxHealth: 60,
    maxShield: 0,
    speed: 146,
    turnRate: 1.05,
    weapon: 'cannon_burst',
  },
  laser_gunner: {
    id: 'laser_gunner',
    maxHealth: 120,
    maxShield: 0,
    speed: 108,
    turnRate: 0.7,
    weapon: 'laser',
  },
  lancer: {
    id: 'lancer',
    maxHealth: 160,
    maxShield: 0,
    speed: 112,
    turnRate: 0.65,
    weapon: 'salvo4',
  },
  aegis: {
    id: 'aegis',
    maxHealth: 100,
    maxShield: 80,
    speed: 104,
    turnRate: 0.68,
    weapon: 'missile',
  },
  warder: {
    id: 'warder',
    maxHealth: 100,
    maxShield: 100,
    speed: 100,
    turnRate: 0.62,
    weapon: 'cannon_burst',
  },
  drone: {
    id: 'drone',
    maxHealth: 20,
    maxShield: 0,
    speed: 152,
    turnRate: 1.25,
    weapon: 'light_cannon',
  },
};
