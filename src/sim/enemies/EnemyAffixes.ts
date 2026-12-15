import { SeededRandom } from '../../core/Random';
import type { EnemyAircraft } from '../../entities/EnemyManager';
import type { EnemyKindId } from './EnemyKinds';

/**
 * Elite affixes (Fase 4 of docs/enemy-redesign-plan.md): one mutation per elite
 * enemy, director/single only. Rolled from a dedicated seeded stream at spawn
 * so the main spawn rng (positions) is never disturbed. Stat effects are
 * applied at spawn; regenerating/splitter/jamming are flags read by their
 * systems in EnemyManager.
 */
export type EnemyAffixId =
  | 'armored'
  | 'shielded'
  | 'swift'
  | 'regenerating'
  | 'splitter'
  | 'jamming';

export interface EnemyAffixDef {
  id: EnemyAffixId;
  name: string;
  description: string;
  /** Chevron pip color drawn above the HP bar in EnemyView. */
  color: string;
}

export const ENEMY_AFFIXES: Record<EnemyAffixId, EnemyAffixDef> = {
  armored: {
    id: 'armored',
    name: 'Armored',
    description: '+60% hull, slightly larger',
    color: '#fbbf24',
  },
  shielded: {
    id: 'shielded',
    name: 'Shielded',
    description: '+60 shield',
    color: '#38bdf8',
  },
  swift: {
    id: 'swift',
    name: 'Swift',
    description: '+20% speed, +15% turn rate',
    color: '#f8fafc',
  },
  regenerating: {
    id: 'regenerating',
    name: 'Regenerating',
    description: 'Regenerates hull after 4s without damage',
    color: '#4ade80',
  },
  splitter: {
    id: 'splitter',
    name: 'Splitter',
    description: 'Splits into two drones when destroyed',
    color: '#fb923c',
  },
  jamming: {
    id: 'jamming',
    name: 'Jamming',
    description: 'Its missiles turn 40% faster',
    color: '#c084fc',
  },
};

/** Kinds whose weapons include homing missiles (jamming eligibility). */
const MISSILE_KINDS: ReadonlySet<EnemyKindId> = new Set([
  'interceptor',
  'aegis',
  'lancer',
  'gunship',
  'weaver',
]);

export function eligibleAffixes(kind: EnemyKindId): readonly EnemyAffixId[] {
  const all: EnemyAffixId[] = ['armored', 'shielded', 'swift', 'regenerating', 'splitter'];
  if (MISSILE_KINDS.has(kind)) all.push('jamming');
  return all;
}

export function pickAffix(rng: SeededRandom, kind: EnemyKindId): EnemyAffixId {
  const list = eligibleAffixes(kind);
  return list[rng.int(0, list.length - 1)];
}

/** Deterministic pick from a numeric seed (used by the elite_pack modifier). */
export function pickAffixFromSeed(seed: number, kind: EnemyKindId): EnemyAffixId {
  return pickAffix(new SeededRandom(seed >>> 0), kind);
}

/**
 * Elite roll chance per director slot. 0 before slot 5; boss escorts never roll
 * (plan §8.1). Callers must still gate to director mode (isHpResourceMode).
 */
export function eliteChanceForSlot(slot: number, bossEscort = false): number {
  if (bossEscort) return 0;
  if (slot >= 8) return 0.2;
  if (slot >= 5) return 0.12;
  return 0;
}

/** Applies spawn-time stat mutations for the enemy's affix. Flag-only affixes no-op here. */
export function applyAffixMutations(e: EnemyAircraft): void {
  switch (e.affix) {
    case 'armored': {
      const maxHealth = Math.round((e.maxHealth ?? e.health ?? 100) * 1.6);
      e.maxHealth = maxHealth;
      e.health = maxHealth;
      const renderScale = (e.renderScaleMul ?? 1) * 1.12;
      const hitScale = (e.hitScaleMul ?? e.renderScaleMul ?? 1) * 1.12;
      e.renderScaleMul = renderScale;
      e.hitScaleMul = hitScale;
      break;
    }
    case 'shielded': {
      const maxShield = (e.maxShield ?? 0) + 60;
      e.maxShield = maxShield;
      e.shield = maxShield;
      break;
    }
    case 'swift': {
      e.speed *= 1.2;
      e.turnRate *= 1.15;
      break;
    }
    case 'regenerating': {
      e.regenDelayTimer = 0;
      break;
    }
    case 'splitter':
    case 'jamming':
      break;
    default:
      break;
  }
}
