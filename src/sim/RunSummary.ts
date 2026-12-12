import type { BuffId } from '../core/RoguelikeManager';

/** Per-level balancing record: hull when the level ended and damage taken during it. */
export interface LevelSummaryRecord {
  slot: number;
  levelName: string;
  hullEnd: number;
  maxHull: number;
  damageTaken: number;
}

export interface RunSummaryBuff {
  id: BuffId;
  stacks: number;
}

/** End-of-run recap carried by the `gameOver` / `runComplete` events (director runs only). */
export interface RunSummary {
  runSeed: number;
  outcome: 'victory' | 'defeat';
  levelReached: number;
  levelName: string;
  elapsedSec: number;
  kills: number;
  damageTaken: number;
  deathCause?: string;
  buffs: RunSummaryBuff[];
  synergies: string[];
  levels: LevelSummaryRecord[];
}
