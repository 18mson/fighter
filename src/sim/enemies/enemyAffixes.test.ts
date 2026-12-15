import { describe, expect, it } from 'vitest';
import {
  applyAffixMutations,
  eligibleAffixes,
  eliteChanceForSlot,
  pickAffix,
  pickAffixFromSeed,
} from './EnemyAffixes';
import { SeededRandom } from '../../core/Random';
import type { EnemyAircraft } from '../../entities/EnemyManager';
import type { EnemyKindId } from './EnemyKinds';

function fakeEnemy(kind: EnemyKindId): EnemyAircraft {
  return {
    id: 1,
    position: { x: 0, y: 0, z: 150 },
    yaw: 0,
    pitch: 0,
    roll: 0,
    speed: 118,
    turnRate: 0.78,
    missileCooldown: 5,
    respawnTimer: 0,
    alive: true,
    health: 100,
    maxHealth: 100,
    shield: 0,
    maxShield: 0,
    kind,
    renderScaleMul: 1,
    hitScaleMul: 1,
  };
}

describe('EnemyAffixes (Fase 4)', () => {
  it('jamming is only eligible for missile kinds', () => {
    expect(eligibleAffixes('interceptor')).toContain('jamming');
    expect(eligibleAffixes('weaver')).toContain('jamming');
    for (const kind of ['striker', 'laser_gunner', 'warder', 'drone'] as EnemyKindId[]) {
      expect(eligibleAffixes(kind), kind).not.toContain('jamming');
    }
  });

  it('pickAffix is deterministic for a given seed stream', () => {
    const a = new SeededRandom(42);
    const b = new SeededRandom(42);
    const seqA = Array.from({ length: 8 }, () => pickAffix(a, 'interceptor'));
    const seqB = Array.from({ length: 8 }, () => pickAffix(b, 'interceptor'));
    expect(seqA).toEqual(seqB);
    expect(pickAffixFromSeed(7, 'lancer')).toBe(pickAffixFromSeed(7, 'lancer'));

    const droneRng = new SeededRandom(9);
    for (let i = 0; i < 50; i++) {
      expect(pickAffix(droneRng, 'drone')).not.toBe('jamming');
    }
  });

  it('eliteChanceForSlot follows the slot bands and never rolls for escorts', () => {
    expect(eliteChanceForSlot(1)).toBe(0);
    expect(eliteChanceForSlot(4)).toBe(0);
    expect(eliteChanceForSlot(5)).toBe(0.12);
    expect(eliteChanceForSlot(7)).toBe(0.12);
    expect(eliteChanceForSlot(8)).toBe(0.2);
    expect(eliteChanceForSlot(9, true)).toBe(0);
  });

  it('applyAffixMutations applies the stat affixes', () => {
    const armored = fakeEnemy('interceptor');
    armored.affix = 'armored';
    applyAffixMutations(armored);
    expect(armored.maxHealth).toBe(160);
    expect(armored.health).toBe(160);
    expect(armored.renderScaleMul).toBeCloseTo(1.12, 6);
    expect(armored.hitScaleMul).toBeCloseTo(1.12, 6);

    const shielded = fakeEnemy('warder');
    shielded.maxShield = 100;
    shielded.shield = 100;
    shielded.affix = 'shielded';
    applyAffixMutations(shielded);
    expect(shielded.maxShield).toBe(160);
    expect(shielded.shield).toBe(160);

    const swift = fakeEnemy('striker');
    swift.affix = 'swift';
    applyAffixMutations(swift);
    expect(swift.speed).toBeCloseTo(118 * 1.2, 6);
    expect(swift.turnRate).toBeCloseTo(0.78 * 1.15, 6);

    const regen = fakeEnemy('aegis');
    regen.affix = 'regenerating';
    regen.regenDelayTimer = 99;
    applyAffixMutations(regen);
    expect(regen.regenDelayTimer).toBe(0);
    expect(regen.maxHealth).toBe(100); // flag-only affix: no stat change
  });
});
