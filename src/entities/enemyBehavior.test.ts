import { describe, expect, it } from 'vitest';
import { EnemyManager, type EnemyAircraft, type EnemyTarget } from './EnemyManager';
import { MissileSystem } from './MissileSystem';
import { ProjectileSystem } from './ProjectileSystem';
import { SeededRandom } from '../core/Random';
import type { SimEvent } from '../sim/SimEvents';
import type { EnemyKindId } from '../sim/enemies/EnemyKinds';
import type { Vector3 } from '../types';

interface Harness {
  mgr: EnemyManager;
  enemy: EnemyAircraft;
  missiles: MissileSystem;
  projectiles: ProjectileSystem;
  lasers: undefined;
  events: SimEvent[];
  target: EnemyTarget;
}

function setup(
  kind: EnemyKindId,
  enemyPos: Vector3,
  enemyYaw: number,
  targetPos: Vector3,
  targetVelocity: Vector3 = { x: 0, y: 0, z: 0 }
): Harness {
  const mgr = new EnemyManager(0, new SeededRandom(1));
  mgr.spawnAdditionalRoster([{ kind, count: 1 }], { x: 0, y: 0, z: 150 }, 0);
  const enemy = mgr.getEnemies()[0];
  enemy.position = { ...enemyPos };
  enemy.yaw = enemyYaw;
  enemy.pitch = 0;
  enemy.roll = 0;
  enemy.flightMode = 'approach';
  enemy.flightTimer = 0;
  enemy.flightPoint = undefined;
  enemy.weaponCooldown = 0;
  enemy.missileCooldown = 0;
  enemy.alive = true;
  const target: EnemyTarget = {
    id: 1,
    position: { ...targetPos },
    velocity: { ...targetVelocity },
    active: true,
  };
  return { mgr, enemy, missiles: new MissileSystem(), projectiles: new ProjectileSystem(), lasers: undefined, events: [], target };
}

function step(h: Harness, seconds: number, dt = 1 / 60): void {
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    h.mgr.update(dt, [h.target], h.missiles, h.events, h.projectiles, h.lasers);
  }
}

function distTo(a: Vector3, b: Vector3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function yawOf(v: Vector3): number {
  return Math.atan2(v.y, v.x);
}

describe('enemy attacks (Fase 2)', () => {
  it('lancer launches its 4-missile salvo staggered, alternating flanks', () => {
    const h = setup('lancer', { x: 0, y: 0, z: 150 }, 0, { x: 0, y: 500, z: 150 });
    step(h, 0.1);
    expect(h.missiles.exportState()).toHaveLength(1); // first missile immediately, not all four
    step(h, 0.5);
    expect(h.missiles.exportState()).toHaveLength(2);
    step(h, 0.45);
    expect(h.missiles.exportState()).toHaveLength(3);
    step(h, 0.45);
    const missiles = h.missiles.exportState();
    expect(missiles).toHaveLength(4);
    expect(missiles.map((m) => m.lateralOffset)).toEqual([-16, 16, -16, 16]);
    // Salvo event pushed once at trigger, not per missile.
    expect(h.events.filter((e) => e.type === 'missileLaunched')).toHaveLength(1);
  });

  it('warder fires one 3-bolt fan volley after its telegraph, nothing before', () => {
    const h = setup('warder', { x: 0, y: 0, z: 150 }, 0, { x: 0, y: 500, z: 150 });
    step(h, 0.3);
    expect(h.projectiles.getActiveProjectiles().filter((p) => p.active)).toHaveLength(0);
    step(h, 0.4);
    const bolts = h.projectiles.getActiveProjectiles().filter((p) => p.active);
    expect(bolts).toHaveLength(3);
    const yaws = bolts.map((b) => yawOf(b.velocity)).sort((a, b) => a - b);
    expect(yaws[1] - yaws[0]).toBeCloseTo(0.07, 5);
    expect(yaws[2] - yaws[1]).toBeCloseTo(0.07, 5);
    step(h, 0.3);
    expect(h.projectiles.getActiveProjectiles().filter((p) => p.active)).toHaveLength(3);
  });

  it('striker burst is 4 bolts aimed with lead at a crossing target', () => {
    const h = setup(
      'striker',
      { x: 0, y: 0, z: 150 },
      0,
      { x: 0, y: 500, z: 150 },
      { x: 120, y: 0, z: 0 }
    );
    step(h, 1.4);
    const bolts = h.projectiles.getActiveProjectiles().filter((p) => p.active);
    expect(bolts).toHaveLength(4);
    for (const b of bolts) {
      // Lead aim angles right of straight ahead (+Y is yaw PI/2); unaimed would be PI/2.
      expect(yawOf(b.velocity)).toBeLessThan(Math.PI / 2 - 0.05);
      expect(Math.hypot(b.velocity.x, b.velocity.y, b.velocity.z)).toBeCloseTo(460, 5);
    }
  });
});

describe('enemy flight behavior (Fase 2)', () => {
  it('drone settles into a swarm orbit ring around the player instead of diving through', () => {
    const h = setup('drone', { x: 0, y: 600, z: 150 }, Math.PI, { x: 0, y: 0, z: 150 });
    const samples: number[] = [];
    for (let i = 0; i < 5; i++) {
      step(h, 1);
      samples.push(distTo(h.enemy.position, h.target.position));
    }
    const settled = samples[samples.length - 1];
    expect(settled).toBeGreaterThan(180);
    expect(settled).toBeLessThan(520);
  });

  it('laser_gunner turns away from a too-close player (standoff), interceptor closes in', () => {
    const laser = setup('laser_gunner', { x: 0, y: -400, z: 150 }, 0, { x: 0, y: 0, z: 150 });
    step(laser, 2);
    const laserErr = Math.abs(Math.atan2(Math.sin(laser.enemy.yaw), Math.cos(laser.enemy.yaw)));
    expect(laserErr).toBeGreaterThan(0.7); // yaw has swung well away from facing the player (+Y)

    const dart = setup('interceptor', { x: 0, y: -400, z: 150 }, 0, { x: 0, y: 0, z: 150 });
    const before = distTo(dart.enemy.position, dart.target.position);
    step(dart, 2);
    expect(distTo(dart.enemy.position, dart.target.position)).toBeLessThan(before);
  });
});

describe('new kinds (Fase 3)', () => {
  it('gunship fires its secondary twin missile immediately and a 5-bolt fan after telegraph', () => {
    const h = setup('gunship', { x: 0, y: 0, z: 150 }, 0, { x: 0, y: 600, z: 150 });
    // Arrange the shared per-player salvo gap as already elapsed (it starts at 5.5s for a fresh match).
    (h.mgr as unknown as { salvoCooldown: Map<number, number> }).salvoCooldown.set(1, 0);
    step(h, 0.4);
    expect(h.missiles.exportState()).toHaveLength(2); // secondary twin salvo on its own cycle
    expect(h.projectiles.getActiveProjectiles().filter((p) => p.active)).toHaveLength(0); // fan still telegraphing
    step(h, 0.4);
    const bolts = h.projectiles.getActiveProjectiles().filter((p) => p.active);
    expect(bolts).toHaveLength(5);
    const yaws = bolts.map((b) => yawOf(b.velocity)).sort((a, b) => a - b);
    for (let i = 1; i < yaws.length; i++) {
      expect(yaws[i] - yaws[i - 1]).toBeCloseTo(0.09, 5);
    }
  });

  it('weaver fires a single missile with its own fast-turn, slow-cruise parameters', () => {
    const h = setup('weaver', { x: 0, y: 0, z: 150 }, 0, { x: 0, y: 600, z: 150 });
    step(h, 0.1);
    const missiles = h.missiles.exportState();
    expect(missiles).toHaveLength(1);
    expect(Math.abs(missiles[0].lateralOffset)).toBe(16);
    expect(missiles[0].turnRate).toBeCloseTo(3.6, 6);
    expect(missiles[0].cruiseSpeed).toBeCloseTo(205, 6);
    step(h, 1);
    expect(h.missiles.exportState()).toHaveLength(1); // cycle gate: no second missile yet
  });

  it('weaver heading swings off the player line while weaving in approach', () => {
    const h = setup('weaver', { x: 0, y: -1200, z: 150 }, 0, { x: 0, y: 0, z: 150 });
    let maxErr = 0;
    for (let i = 0; i < 180; i++) {
      h.mgr.update(1 / 60, [h.target], h.missiles, h.events, h.projectiles, h.lasers);
      const dx = h.target.position.x - h.enemy.position.x;
      const dy = h.target.position.y - h.enemy.position.y;
      const playerYaw = Math.atan2(dx, dy);
      const err = Math.abs(Math.atan2(Math.sin(h.enemy.yaw - playerYaw), Math.cos(h.enemy.yaw - playerYaw)));
      if (err > maxErr) maxErr = err;
    }
    expect(maxErr).toBeGreaterThan(0.18);
  });

  it('dense mixed roster respects the projectile and missile pool caps', () => {
    const mgr = new EnemyManager(0, new SeededRandom(3));
    mgr.spawnAdditionalRoster(
      [
        { kind: 'gunship', count: 3 },
        { kind: 'lancer', count: 2 },
        { kind: 'weaver', count: 2 },
      ],
      { x: 0, y: 0, z: 150 },
      0
    );
    const target: EnemyTarget = {
      id: 1,
      position: { x: 0, y: 0, z: 150 },
      velocity: { x: 0, y: 0, z: 0 },
      active: true,
    };
    const missiles = new MissileSystem();
    const projectiles = new ProjectileSystem();
    const events: SimEvent[] = [];
    mgr.getEnemies().forEach((e, i) => {
      const angle = (i / mgr.getEnemies().length) * Math.PI * 2;
      e.position = { x: Math.sin(angle) * 700, y: Math.cos(angle) * 700, z: 150 };
      e.yaw = Math.atan2(target.position.x - e.position.x, target.position.y - e.position.y);
      e.flightMode = 'approach';
      e.weaponCooldown = 0;
      e.missileCooldown = 0;
    });
    // Missiles/projectiles are not stepped, so they only accumulate: counts must hit the caps, never exceed.
    for (let i = 0; i < 180; i++) {
      mgr.update(1 / 60, [target], missiles, events, projectiles, undefined);
    }
    expect(missiles.exportState().length).toBeGreaterThan(0);
    expect(missiles.exportState().length).toBeLessThanOrEqual(24);
    const bolts = projectiles.getActiveProjectiles().filter((p) => p.active).length;
    expect(bolts).toBeGreaterThan(0);
    expect(bolts).toBeLessThanOrEqual(48);
  });
});

describe('elite affixes and support (Fase 4/5)', () => {
  it('spawn affix rolls are deterministic, gated, and never rolled by escorts or legacy spawns', () => {
    const roll = (mgrSeed: number, opts?: { eliteChance: number; affixSeed: number }, escort = false): (string | undefined)[] => {
      const m = new EnemyManager(0, new SeededRandom(mgrSeed));
      m.spawnAdditionalRoster(
        [
          { kind: 'interceptor', count: 6 },
          { kind: 'drone', count: 6 },
        ],
        { x: 0, y: 0, z: 150 },
        0,
        escort,
        opts
      );
      return m.getEnemies().map((e) => e.affix);
    };

    const a = roll(1, { eliteChance: 1, affixSeed: 99 });
    expect(a.every((x) => x !== undefined)).toBe(true);
    // Affix stream is independent of the position rng stream.
    expect(roll(12345, { eliteChance: 1, affixSeed: 99 })).toEqual(a);
    // Drones never roll jamming.
    expect(a.slice(6)).not.toContain('jamming');
    // Legacy spawn (no opts) and boss escorts never roll.
    expect(roll(1).every((x) => x === undefined)).toBe(true);
    expect(roll(1, { eliteChance: 1, affixSeed: 99 }, true).every((x) => x === undefined)).toBe(true);
  });

  it('armored elites spawn with inflated hull', () => {
    const m = new EnemyManager(0, new SeededRandom(1));
    m.spawnAdditionalRoster([{ kind: 'interceptor', count: 12 }], { x: 0, y: 0, z: 150 }, 0, false, {
      eliteChance: 1,
      affixSeed: 5,
    });
    for (const e of m.getEnemies()) {
      if (e.affix === 'armored') expect(e.maxHealth).toBe(160);
      if (e.affix === 'shielded') expect(e.maxShield).toBe(60);
    }
    expect(m.getEnemies().some((e) => e.affix === 'armored')).toBe(true);
    expect(m.getEnemies().some((e) => e.affix === 'shielded')).toBe(true);
  });

  it('jamming interceptor missiles turn 40% faster', () => {
    const h = setup('interceptor', { x: 0, y: 0, z: 150 }, 0, { x: 0, y: 500, z: 150 });
    h.enemy.affix = 'jamming';
    (h.mgr as unknown as { salvoCooldown: Map<number, number> }).salvoCooldown.set(1, 0);
    step(h, 0.1);
    const missiles = h.missiles.exportState();
    expect(missiles).toHaveLength(2);
    for (const ms of missiles) expect(ms.turnRate).toBeCloseTo(2.6 * 1.4, 6);
  });

  it('regenerating elite heals after 4s without hull damage, and damage restarts the delay', () => {
    const h = setup('interceptor', { x: 0, y: 0, z: 150 }, 0, { x: 0, y: 900, z: 150 });
    h.enemy.affix = 'regenerating';
    h.enemy.health = 50;
    h.enemy.maxHealth = 100;
    h.enemy.regenDelayTimer = 4;
    step(h, 1);
    expect(h.enemy.health).toBeCloseTo(52, 0);

    h.enemy.regenDelayTimer = 0;
    h.mgr.damageEnemy(h.enemy.id, 10);
    expect(h.enemy.health).toBeCloseTo(42, 6);
    step(h, 1);
    expect(h.enemy.health).toBeCloseTo(42, 6);
  });

  it('splitter elite bursts into two drones on lethal damage', () => {
    const h = setup('interceptor', { x: 0, y: 300, z: 150 }, 0, { x: 0, y: 0, z: 150 });
    h.enemy.affix = 'splitter';
    const before = h.mgr.getEnemies().filter((e) => e.alive && e.kind === 'drone').length;
    expect(h.mgr.damageEnemy(h.enemy.id, 9999)).toBe(true);
    const drones = h.mgr.getEnemies().filter((e) => e.alive && e.kind === 'drone');
    expect(drones).toHaveLength(before + 2);
    for (const d of drones) {
      expect(Math.hypot(d.position.x - 0, d.position.y - 300)).toBeLessThan(60);
      expect(d.affix).toBeUndefined();
    }
  });

  it('aegis support tops up the nearest shielded ally', () => {
    const mgr = new EnemyManager(0, new SeededRandom(1));
    mgr.spawnAdditionalRoster(
      [
        { kind: 'aegis', count: 1 },
        { kind: 'warder', count: 1 },
      ],
      { x: 0, y: 0, z: 150 },
      0
    );
    const [aegis, warder] = mgr.getEnemies();
    aegis.position = { x: 0, y: 500, z: 150 };
    aegis.yaw = Math.PI;
    aegis.supportTimer = 0;
    aegis.weaponCooldown = 99;
    aegis.missileCooldown = 99;
    warder.position = { x: 60, y: 480, z: 150 };
    warder.yaw = Math.atan2(-60, -480);
    warder.shield = 50;
    warder.weaponCooldown = 99;
    const target: EnemyTarget = {
      id: 1,
      position: { x: 0, y: 0, z: 150 },
      velocity: { x: 0, y: 0, z: 0 },
      active: true,
    };
    mgr.update(0.1, [target], new MissileSystem(), [], new ProjectileSystem(), undefined);
    expect(warder.shield).toBe(75);
  });

  it('roster spawns arrive as a correlated formation, deterministically', () => {
    const spawn = (): { x: number; y: number }[] => {
      const m = new EnemyManager(0, new SeededRandom(1));
      m.spawnAdditionalRoster([{ kind: 'interceptor', count: 4 }], { x: 0, y: 0, z: 150 }, 0);
      return m.getEnemies().map((e) => ({ x: e.position.x, y: e.position.y }));
    };
    const pts = spawn();
    expect(spawn()).toEqual(pts);
    const angles = pts.map((p) => Math.atan2(p.x, p.y));
    for (const p of pts) {
      const d = Math.hypot(p.x, p.y);
      expect(d).toBeGreaterThanOrEqual(470);
      expect(d).toBeLessThanOrEqual(970);
    }
    for (let i = 0; i < angles.length; i++) {
      for (let j = i + 1; j < angles.length; j++) {
        const diff = Math.abs(Math.atan2(Math.sin(angles[i] - angles[j]), Math.cos(angles[i] - angles[j])));
        expect(diff).toBeLessThan(1.0);
      }
    }
  });
});
