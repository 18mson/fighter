import type { BossId } from '../boss/BossDefs';
import type { EnemyKindId } from '../enemies/EnemyKinds';

export type LevelPhase =
  | 'briefing'
  | 'boss_intro'
  | 'combat'
  | 'boss'
  | 'cleared'
  | 'buff_pick'
  | 'game_over'
  | 'run_complete';

export type MissionDef =
  | { type: 'eliminate'; count: number }
  | { type: 'priority'; kind: string; count: number }
  | { type: 'survive'; seconds: number }
  | { type: 'boss'; boss: BossId };

export interface LevelDef {
  id: number;
  name: string;
  mission: MissionDef;
  roster?: readonly { kind: EnemyKindId; count: number }[];
  /** Extra waves appended during a `survive` mission (defaults to the legacy mix). */
  appendRoster?: readonly { kind: EnemyKindId; count: number }[];
  /** Shown once during this level's briefing (presentation reads it; sim ignores it). */
  objectiveHint?: string;
}

export interface MissionProgress {
  label: string;
  current: number;
  target: number;
}
