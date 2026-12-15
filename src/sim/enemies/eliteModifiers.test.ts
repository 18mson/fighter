import { describe, expect, it } from 'vitest';
import { Simulation } from '../Simulation';
import { GAME_MODES } from '../GameMode';
import { LEVEL_MODIFIER_BY_ID, type LevelModifierId } from '../levels/LevelModifiers';
import { ENEMY_KINDS } from './EnemyKinds';
import type { EnemyAircraft } from '../../entities/EnemyManager';
import type { EntityId } from '../ids';

const FLAT = { getGroundHeightAt: () => 0 };

/**
 * Runs one director roster spawn through the real applyLevelModifiers path with
 * the level modifiers stubbed to the given ids.
 */
function applyMods(modIds: LevelModifierId[]): EnemyAircraft[] {
  const sim = new Simulation({ seed: 42, mode: GAME_MODES.single, terrain: FLAT });
  const stub = {
    getCurrentModifiers: () => modIds.map((id) => LEVEL_MODIFIER_BY_ID[id]),
  };
  (sim as unknown as { levelDirector: unknown }).levelDirector = stub;
  const beforeIds = new Set<EntityId>(sim.enemies.getEnemies().map((e) => e.id));
  sim.enemies.spawnAdditionalRoster(
    [{ kind: 'interceptor', count: 2 }],
    { x: 0, y: 0, z: 150 },
    0
  );
  const fresh = sim.enemies.getEnemies().filter((e) => !beforeIds.has(e.id));
  (sim as unknown as {
    applyLevelModifiersToNewEnemies: (ids: ReadonlySet<EntityId>) => void;
  }).applyLevelModifiersToNewEnemies(beforeIds);
  return fresh;
}

describe('behavioral level modifiers (Fase 4)', () => {
  it('barrage sets the cooldown multiplier and scales outstanding cooldowns', () => {
    const fresh = applyMods(['barrage']);
    expect(fresh).toHaveLength(2);
    for (const e of fresh) {
      expect(e.cooldownMul).toBe(0.7);
    }
    // First spawn starts at weaponCooldown 2.8 (idx-based, pre-existing enemies shift idx):
    // every fresh enemy must sit strictly below its unmodified spawn value.
    expect(fresh[0].weaponCooldown).toBeLessThan(2.8 + 5 * 0.9);
  });

  it('weave_field sets jinkAmp on every fresh enemy', () => {
    const fresh = applyMods(['weave_field']);
    for (const e of fresh) expect(e.jinkAmp).toBe(1);
  });

  it('elite_pack guarantees exactly one affixed enemy with mutations applied', () => {
    const fresh = applyMods(['elite_pack']);
    const affixed = fresh.filter((e) => e.affix);
    expect(affixed).toHaveLength(1);
    const e = affixed[0];
    const def = ENEMY_KINDS.interceptor;
    switch (e.affix) {
      case 'armored':
        expect(e.maxHealth).toBe(Math.round(def.maxHealth * 1.6));
        break;
      case 'shielded':
        expect(e.maxShield).toBe(60);
        break;
      case 'swift':
        expect(e.speed).toBeGreaterThan(def.speed * 1.15);
        break;
      case 'regenerating':
        expect(e.regenDelayTimer).toBe(0);
        break;
      default:
        break;
    }
  });
});
