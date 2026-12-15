import { SeededRandom } from '../../core/Random';

export type LevelModifierId =
  | 'storm'
  | 'shielded_wave'
  | 'swarm'
  | 'overcharged'
  | 'hardened'
  | 'barrage'
  | 'weave_field'
  | 'elite_pack';

export interface LevelModifierDefinition {
  id: LevelModifierId;
  name: string;
  description: string;
  /** Hard modifiers pay out: the level's buff offer gains +1 card (see Simulation). */
  rewardBonus?: boolean;
}

export const LEVEL_MODIFIERS: readonly LevelModifierDefinition[] = [
  {
    id: 'storm',
    name: 'Storm',
    description: 'Storm weather: visibility drops',
    rewardBonus: true,
  },
  {
    id: 'shielded_wave',
    name: 'Shielded Wave',
    description: 'Every enemy spawns with +40 shield',
    rewardBonus: true,
  },
  {
    id: 'swarm',
    name: 'Swarm',
    description: 'Extra drone wing joins the wave',
  },
  {
    id: 'overcharged',
    name: 'Overcharged',
    description: 'Enemies fly 25% faster',
    rewardBonus: true,
  },
  {
    id: 'hardened',
    name: 'Hardened',
    description: 'Enemies have +50% hull',
    rewardBonus: true,
  },
  {
    id: 'barrage',
    name: 'Barrage',
    description: 'Enemy weapon cooldowns reduced by 30%',
    rewardBonus: true,
  },
  {
    id: 'weave_field',
    name: 'Weave Field',
    description: 'All enemies fly with an evasive weave',
  },
  {
    id: 'elite_pack',
    name: 'Elite Pack',
    description: 'One guaranteed elite in this wave',
    rewardBonus: true,
  },
];

export const LEVEL_MODIFIER_BY_ID: Record<LevelModifierId, LevelModifierDefinition> =
  Object.fromEntries(LEVEL_MODIFIERS.map((m) => [m.id, m])) as Record<
    LevelModifierId,
    LevelModifierDefinition
  >;

/**
 * Draws 0-2 distinct modifiers for a non-boss slot from the run seed.
 * Later slots roll a second modifier more often.
 */
export function generateLevelModifiers(
  runSeed: number,
  slot: number
): readonly LevelModifierDefinition[] {
  const rng = new SeededRandom((runSeed ^ Math.imul(slot + 977, 2654435761)) >>> 0);
  const roll = rng.next();
  const later = slot >= 5;
  let count = 0;
  if (later) count = roll < 0.35 ? 0 : roll < 0.8 ? 1 : 2;
  else count = roll < 0.6 ? 0 : roll < 0.95 ? 1 : 2;
  if (count === 0) return [];
  const pool = [...LEVEL_MODIFIERS];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, count);
}
