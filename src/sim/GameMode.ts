export type GameModeKind = 'single' | 'coop' | 'pvp';

export interface GameMode {
  kind: GameModeKind;
  /** PvE enemy aircraft are simulated. */
  enemiesEnabled: boolean;
  /** Players on the same team can damage each other. */
  friendlyFire: boolean;
  /** Players can shoot and lock on to each other (different teams). */
  playersHostile: boolean;
  /** Roguelike buff picks after each level. */
  progressionEnabled: boolean;
  /** The local UI may freeze the sim while a buff is being picked (only sensible offline). */
  pauseOnBuffPick: boolean;
  maxPlayers: number;
  /** Damage dealt to a player by one cannon bolt. */
  cannonDamage: number;
  /** Damage dealt to a player by one missile. */
  missileDamage: number;
}

export const GAME_MODES: Record<GameModeKind, GameMode> = {
  single: {
    kind: 'single',
    enemiesEnabled: true,
    friendlyFire: false,
    playersHostile: false,
    progressionEnabled: true,
    pauseOnBuffPick: true,
    maxPlayers: 1,
    cannonDamage: 0,
    missileDamage: 50,
  },
  coop: {
    kind: 'coop',
    enemiesEnabled: true,
    friendlyFire: false,
    playersHostile: false,
    progressionEnabled: true,
    pauseOnBuffPick: false,
    maxPlayers: 4,
    cannonDamage: 8,
    missileDamage: 50,
  },
  pvp: {
    kind: 'pvp',
    enemiesEnabled: false,
    friendlyFire: false,
    playersHostile: true,
    progressionEnabled: false,
    pauseOnBuffPick: false,
    maxPlayers: 8,
    cannonDamage: 8,
    missileDamage: 50,
  },
};
