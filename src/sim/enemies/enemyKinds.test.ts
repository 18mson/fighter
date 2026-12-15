import { describe, expect, it } from 'vitest';
import { EnemyManager } from '../../entities/EnemyManager';
import { SeededRandom } from '../../core/Random';
import { ENEMY_KINDS, type EnemyKindId } from './EnemyKinds';

describe('EnemyKindDef scale (Fase 0)', () => {
  it('every kind defines a sane visual/hit scale', () => {
    for (const def of Object.values(ENEMY_KINDS)) {
      expect(def.scale, def.id).toBeGreaterThan(0.3);
      expect(def.scale, def.id).toBeLessThan(1.6);
    }
    expect(ENEMY_KINDS.drone.scale).toBeLessThan(ENEMY_KINDS.interceptor.scale);
    expect(ENEMY_KINDS.lancer.scale).toBeGreaterThan(ENEMY_KINDS.interceptor.scale);
  });

  it('spawnAdditionalRoster applies scale to render and hit multipliers', () => {
    const mgr = new EnemyManager(0, new SeededRandom(7));
    mgr.spawnAdditionalRoster(
      [
        { kind: 'drone' as EnemyKindId, count: 1 },
        { kind: 'lancer' as EnemyKindId, count: 1 },
        { kind: 'warder' as EnemyKindId, count: 1 },
      ],
      { x: 0, y: 0, z: 150 },
      0
    );
    for (const kind of ['drone', 'lancer', 'warder'] as EnemyKindId[]) {
      const e = mgr.getEnemies().find((en) => en.kind === kind);
      expect(e, kind).toBeDefined();
      expect(e!.renderScaleMul, kind).toBe(ENEMY_KINDS[kind].scale);
      expect(e!.hitScaleMul, kind).toBe(ENEMY_KINDS[kind].scale);
    }
  });
});
