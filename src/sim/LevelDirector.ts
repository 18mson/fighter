import { SeededRandom } from '../core/Random';
import { BOSS_DEFS, type BossId } from './boss/BossDefs';
import type { EnemyKindId } from './enemies/EnemyKinds';
import {
  BOSS_ANCHOR_BY_SLOT,
  LEVEL_POOL_EARLY,
  LEVEL_POOL_LATE,
  LEVEL_POOL_MID,
  getLevelDefById,
} from './levels/LevelDefs';
import { generateLevelModifiers, type LevelModifierDefinition } from './levels/LevelModifiers';
import type { LevelDef, LevelPhase, MissionProgress } from './levels/MissionTypes';

export const BRIEFING_DURATION = 2.4;
export const BOSS_INTRO_DURATION = 2.2;
export const CLEARED_DURATION = 1.6;

export interface LevelDirectorStepResult {
  spawnWave?: {
    count: number;
    roster: readonly { kind: EnemyKindId; count: number }[];
  };
  spawnBoss?: {
    bossId: BossId;
    escortRoster: readonly { kind: EnemyKindId; count: number }[];
  };
  appendWave?: readonly { kind: EnemyKindId; count: number }[];
  cleared?: boolean;
  openBuffPick?: boolean;
  phaseChanged?: boolean;
}

/**
 * Drives the structured roguelike level state machine:
 * briefing -> combat -> cleared -> buff_pick -> briefing (level + 1) | game_over.
 */
function sampleDistinct<T>(rng: SeededRandom, pool: readonly T[], count: number): T[] {
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy.slice(0, count);
}

/**
 * Builds the 10-slot run table from the run seed: slots 1-3 and 5-6 sample distinct
 * defs from their pools, slot 8 samples one, bosses anchor slots 4/7/9/10.
 * `level` stays the slot number (scaling); `levelDef.id` is the def identity.
 */
export function buildRunTable(runSeed: number): LevelDef[] {
  const rng = new SeededRandom((runSeed ^ 0x51ab3d7) >>> 0);
  const table: LevelDef[] = new Array(10);
  const early = sampleDistinct(rng, LEVEL_POOL_EARLY, 3);
  const mid = sampleDistinct(rng, LEVEL_POOL_MID, 2);
  const late = sampleDistinct(rng, LEVEL_POOL_LATE, 1);
  table[0] = early[0];
  table[1] = early[1];
  table[2] = early[2];
  table[3] = BOSS_ANCHOR_BY_SLOT[4];
  table[4] = mid[0];
  table[5] = mid[1];
  table[6] = BOSS_ANCHOR_BY_SLOT[7];
  table[7] = late[0];
  table[8] = BOSS_ANCHOR_BY_SLOT[9];
  table[9] = BOSS_ANCHOR_BY_SLOT[10];
  return table;
}

export class LevelDirector {
  phase: LevelPhase = 'briefing';
  level = 1;
  phaseTimer = BRIEFING_DURATION;
  missionKills = 0;
  totalKills = 0;
  elapsedSec = 0;
  surviveTimer = 0;
  waveTimer = 0;
  readonly runSeed: number;
  /** Slot index 0..9 → level def for this run (seeded at construction). */
  readonly slotTable: readonly LevelDef[];
  /** Slot index 0..9 → modifiers (boss slots are always empty). */
  readonly modifiersBySlot: readonly (readonly LevelModifierDefinition[])[];
  levelDef: LevelDef;

  constructor(runSeed = 1) {
    this.runSeed = runSeed >>> 0;
    this.slotTable = buildRunTable(this.runSeed);
    this.modifiersBySlot = this.slotTable.map((def, i) =>
      def.mission.type === 'boss' ? [] : generateLevelModifiers(this.runSeed, i + 1)
    );
    this.levelDef = this.slotTable[0];
  }

  getModifiersForSlot(slot: number): readonly LevelModifierDefinition[] {
    return this.modifiersBySlot[slot - 1] ?? [];
  }

  getCurrentModifiers(): readonly LevelModifierDefinition[] {
    return this.getModifiersForSlot(this.level);
  }

  startLevel(level: number): void {
    this.level = level;
    this.levelDef = this.slotTable[level - 1] ?? getLevelDefById(level);
    this.phase = 'briefing';
    this.phaseTimer = BRIEFING_DURATION;
    this.missionKills = 0;
    this.surviveTimer = this.levelDef.mission.type === 'survive' ? this.levelDef.mission.seconds : 0;
    this.waveTimer = this.levelDef.mission.type === 'survive' ? 18 : 0;
  }

  getTargetCount(): number {
    const m = this.levelDef.mission;
    return m.type === 'eliminate' || m.type === 'priority' ? m.count : 1;
  }

  getMissionProgress(): MissionProgress {
    const m = this.levelDef.mission;
    if (m.type === 'priority') {
      return {
        label: `PRIORITY ${m.kind.toUpperCase()} ${this.missionKills}/${m.count}`,
        current: this.missionKills,
        target: m.count,
      };
    }
    if (m.type === 'survive') {
      return {
        label: this.surviveTimer > 0 ? `SURVIVE ${Math.ceil(this.surviveTimer)}S` : 'CLEAR REMAINING',
        current: Math.round(m.seconds - this.surviveTimer),
        target: m.seconds,
      };
    }
    if (m.type === 'boss') {
      return {
        label: `DEFEAT ${BOSS_DEFS[m.boss].displayName}`,
        current: 0,
        target: 1,
      };
    }
    const target = this.getTargetCount();
    return {
      label: `ELIMINATE ${this.missionKills}/${target}`,
      current: this.missionKills,
      target,
    };
  }

  update(dt: number, aliveEnemies = 0): LevelDirectorStepResult {
    if (this.phase === 'game_over' || this.phase === 'run_complete') return {};
    if (this.phase !== 'buff_pick') {
      this.elapsedSec += dt;
    }

    if (this.phase === 'briefing') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        if (this.levelDef.mission.type === 'boss') {
          this.phase = 'boss_intro';
          this.phaseTimer = BOSS_INTRO_DURATION;
          return { phaseChanged: true };
        }
        this.phase = 'combat';
        this.phaseTimer = 0;
        const count = this.getTargetCount();
        return {
          spawnWave: {
            count,
            roster: this.levelDef.roster ?? [{ kind: 'interceptor', count }],
          },
        };
      }
    } else if (this.phase === 'boss_intro') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.phase = 'boss';
        this.phaseTimer = 0;
        const m = this.levelDef.mission;
        if (m.type === 'boss') {
          return {
            spawnBoss: {
              bossId: m.boss,
              escortRoster: this.levelDef.roster ?? [],
            },
          };
        }
      }
    } else if (this.phase === 'combat' && this.levelDef.mission.type === 'survive') {
      if (this.surviveTimer > 0) {
        this.surviveTimer = Math.max(0, this.surviveTimer - dt);
        this.waveTimer -= dt;
        if (this.waveTimer <= 0 && this.surviveTimer > 0) {
          this.waveTimer = 20;
          return {
            appendWave: this.levelDef.appendRoster ?? [
              { kind: 'striker', count: 1 },
              { kind: 'drone', count: 2 },
              { kind: 'laser_gunner', count: 1 },
            ],
          };
        }
      } else if (aliveEnemies === 0) {
        this.phase = 'cleared';
        this.phaseTimer = CLEARED_DURATION;
        return { cleared: true };
      }
    } else if (this.phase === 'cleared') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.phase = 'buff_pick';
        this.phaseTimer = 0;
        return { openBuffPick: true };
      }
    }

    return {};
  }

  onEnemyKilled(kind?: EnemyKindId): { cleared: boolean; clearRemainingEnemies?: boolean } {
    if (this.phase !== 'combat') return { cleared: false };
    const m = this.levelDef.mission;
    this.totalKills += 1;
    if (m.type === 'survive') {
      return { cleared: false };
    }
    if (m.type === 'priority') {
      if (kind !== m.kind) return { cleared: false };
      this.missionKills += 1;
      if (this.missionKills >= m.count) {
        this.phase = 'cleared';
        this.phaseTimer = CLEARED_DURATION;
        return { cleared: true, clearRemainingEnemies: true };
      }
      return { cleared: false };
    }
    this.missionKills += 1;
    if (this.missionKills >= this.getTargetCount()) {
      this.phase = 'cleared';
      this.phaseTimer = CLEARED_DURATION;
      return { cleared: true };
    }
    return { cleared: false };
  }

  onBossDefeated(): { runComplete: boolean } {
    if (this.phase !== 'boss') return { runComplete: false };
    this.totalKills += 1;
    if (this.levelDef.mission.type === 'boss' && this.levelDef.mission.boss === 'final') {
      this.phase = 'run_complete';
      this.phaseTimer = 0;
      return { runComplete: true };
    }
    this.phase = 'cleared';
    this.phaseTimer = CLEARED_DURATION;
    return { runComplete: false };
  }

  onBuffChosen(): void {
    this.startLevel(this.level + 1);
  }

  triggerGameOver(): void {
    this.phase = 'game_over';
    this.phaseTimer = 0;
  }
}
