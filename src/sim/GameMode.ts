export type GameModeKind = 'single' | 'coop' | 'pvp';

export interface PvpRules {
  teams: boolean;
  limit: 'kills' | 'time';
  killLimit: number;
  timeLimitSeconds: number;
}

export interface MatchResult {
  winnerIds: number[];
  winnerTeam: number | null;
  reason: 'killLimit' | 'time' | 'forfeit';
}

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
  /** How many enemy aircraft fly: base + perExtraPlayer for each pilot beyond the first, capped at max. */
  enemyScaling: { base: number; perExtraPlayer: number; max: number };
  /** Enemy difficulty follows the strongest pilot or the average of all pilots' levels. */
  enemyLevelRule: 'max' | 'average';
  /** Damage dealt to a player by one cannon bolt. */
  cannonDamage: number;
  /** Damage dealt to a player by one missile. */
  missileDamage: number;
  /** Controls whether the structured LevelDirector runs (`director`) or legacy endless mode (`legacy`). */
  levelMode?: 'director' | 'legacy';
  /** Training mode: dying respawns via ejection while keeping level, buffs, and incrementing deaths. */
  noGameOver?: boolean;
  /** Whether perfect evade grants the 2s counter window (disabled in PvP to prevent snowballing). */
  counterWindow: boolean;
  pvpRules?: PvpRules;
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
    enemyScaling: { base: 5, perExtraPlayer: 0, max: 5 },
    enemyLevelRule: 'max',
    cannonDamage: 0,
    missileDamage: 30,
    levelMode: 'director',
    counterWindow: true,
  },
  coop: {
    kind: 'coop',
    enemiesEnabled: true,
    friendlyFire: false,
    playersHostile: false,
    progressionEnabled: true,
    pauseOnBuffPick: false,
    maxPlayers: 4,
    enemyScaling: { base: 5, perExtraPlayer: 2, max: 11 },
    enemyLevelRule: 'average',
    cannonDamage: 4,
    missileDamage: 30,
    levelMode: 'legacy',
    counterWindow: true,
  },
  pvp: {
    kind: 'pvp',
    enemiesEnabled: false,
    friendlyFire: false,
    playersHostile: true,
    progressionEnabled: false,
    pauseOnBuffPick: false,
    maxPlayers: 8,
    enemyScaling: { base: 0, perExtraPlayer: 0, max: 0 },
    enemyLevelRule: 'max',
    cannonDamage: 7,
    missileDamage: 60,
    levelMode: 'legacy',
    counterWindow: false,
    pvpRules: { teams: false, limit: 'kills', killLimit: 10, timeLimitSeconds: 300 },
  },
};
