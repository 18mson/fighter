import { describe, expect, it } from 'vitest';
import type { EnemyAircraft } from '../../entities/EnemyManager';
import {
  LASER_CHARGE_DURATION,
  LASER_FIRE_DURATION,
  LASER_TICK_DAMAGE,
  LaserSystem,
} from './LaserSystem';

function makeEnemy(id = 10): EnemyAircraft {
  return {
    id,
    position: { x: 0, y: 0, z: 150 },
    yaw: 0,
    pitch: 0,
    roll: 0,
    speed: 108,
    turnRate: 0.7,
    missileCooldown: 5,
    respawnTimer: 0,
    alive: true,
    health: 120,
    kind: 'laser_gunner',
  };
}

describe('LaserSystem (G4)', () => {
  it('charges for 1.2s without damage, then deals ticks during 0.8s fire phase only if on beam', () => {
    const lasers = new LaserSystem();
    const enemy = makeEnemy(10);
    const playerPos = { x: 0, y: 500, z: 150 };
    const hits: number[] = [];

    expect(lasers.startCharge(enemy.id, 1, enemy.position, playerPos)).toBe(true);
    expect(lasers.hasWarningFor(1)).toBe(true);

    // Charge phase (1.1s): 0 damage
    lasers.update(1.1, [enemy], [{ id: 1, position: playerPos, alive: true, invulnerable: false }], (_id, dmg) =>
      hits.push(dmg)
    );
    expect(hits).toHaveLength(0);
    expect(lasers.getBeams()[0].phase).toBe('charge');

    // Finish charge -> enters fire phase
    lasers.update(0.15, [enemy], [{ id: 1, position: playerPos, alive: true, invulnerable: false }], (_id, dmg) =>
      hits.push(dmg)
    );
    expect(lasers.getBeams()[0].phase).toBe('fire');

    // Step through fire duration in 0.1s increments while player stays in beam
    for (let i = 0; i < 6; i++) {
      lasers.update(0.1, [enemy], [{ id: 1, position: playerPos, alive: true, invulnerable: false }], (_id, dmg) =>
        hits.push(dmg)
      );
    }
    expect(hits.length).toBeGreaterThanOrEqual(4);
    expect(hits.every((d) => d === LASER_TICK_DAMAGE)).toBe(true);

    // Moving off the beam avoids further damage
    const countBefore = hits.length;
    lasers.update(
      0.15,
      [enemy],
      [{ id: 1, position: { x: 200, y: 500, z: 150 }, alive: true, invulnerable: false }],
      (_id, dmg) => hits.push(dmg)
    );
    expect(hits.length).toBe(countBefore);

    // Beam expires after LASER_FIRE_DURATION
    lasers.update(LASER_FIRE_DURATION, [enemy], [], () => {});
    expect(lasers.getBeams()).toHaveLength(0);
    expect(lasers.hasWarningFor(1)).toBe(false);
  });

  it('invulnerable/evading player takes no laser damage', () => {
    const lasers = new LaserSystem();
    const enemy = makeEnemy(11);
    const playerPos = { x: 0, y: 400, z: 150 };
    const hits: number[] = [];

    lasers.startCharge(enemy.id, 1, enemy.position, playerPos);
    lasers.update(LASER_CHARGE_DURATION + 0.05, [enemy], [{ id: 1, position: playerPos, alive: true, invulnerable: true }], (_id, dmg) =>
      hits.push(dmg)
    );
    lasers.update(0.4, [enemy], [{ id: 1, position: playerPos, alive: true, invulnerable: true }], (_id, dmg) =>
      hits.push(dmg)
    );
    expect(hits).toHaveLength(0);

    lasers.clearAll();
    expect(lasers.getBeams()).toHaveLength(0);
  });

  it('trackFraction locks the beam earlier than the legacy default (Fase 2)', () => {
    const enemy = makeEnemy(12);
    const posA = { x: 0, y: 500, z: 150 };
    const posB = { x: 400, y: 500, z: 150 };
    const player = (position: typeof posA) => [{ id: 1, position, alive: true, invulnerable: false }];
    const noop = () => {};

    // trackFraction 0.6 of 1.2s locks at 0.72s: moving the target at 0.8s no longer steers the beam.
    const early = new LaserSystem();
    early.startCharge(enemy.id, 1, enemy.position, posA, { trackFraction: 0.6 });
    for (let i = 0; i < 7; i++) early.update(0.1, [enemy], player(posA), noop);
    const lockedEnd = { ...early.getBeams()[0].endPos };
    early.update(0.1, [enemy], player(posB), noop);
    early.update(0.1, [enemy], player(posB), noop);
    expect(early.getBeams()[0].endPos).toEqual(lockedEnd);

    // Legacy default keeps tracking until ~0.95s: the same maneuver still steers it at 0.9s.
    const legacy = new LaserSystem();
    legacy.startCharge(enemy.id, 1, enemy.position, posA);
    for (let i = 0; i < 7; i++) legacy.update(0.1, [enemy], player(posA), noop);
    const trackingEnd = { ...legacy.getBeams()[0].endPos };
    legacy.update(0.1, [enemy], player(posB), noop);
    legacy.update(0.1, [enemy], player(posB), noop);
    expect(legacy.getBeams()[0].endPos).not.toEqual(trackingEnd);
  });
});
