import { describe, expect, it } from 'vitest';
import { MissileSystem } from '../../entities/MissileSystem';
import { ProjectileSystem } from '../../entities/ProjectileSystem';
import { LaserSystem } from '../enemies/LaserSystem';
import { GAME_MODES } from '../GameMode';
import { createNeutralIntent } from '../InputIntent';
import { BOSS_INTRO_DURATION, BRIEFING_DURATION } from '../LevelDirector';
import { Simulation } from '../Simulation';
import { BossController } from './BossController';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;

describe('BossController & Boss levels (G7-G8)', () => {
  it('Bulwark transitions 1 phase at a time with 1.2s invulnerability', () => {
    const boss = new BossController();
    const st = boss.spawn('bulwark', 100);
    expect(st.phase).toBe(1);
    expect(st.maxPhases).toBe(2);

    const res1 = boss.onDamaged(300); // 50% HP threshold
    expect(res1.phaseChanged).toBe(true);
    expect(res1.phase).toBe(2);
    expect(boss.isInvulnerable()).toBe(true);
  });

  it('Carrier never skips phases and spawns drones in update', () => {
    const boss = new BossController();
    boss.spawn('carrier', 101);
    // Drop straight to 10% HP: advances 1->2 first (never skips to 3)
    const r1 = boss.onDamaged(100);
    expect(r1.phase).toBe(2);
    const r2 = boss.onDamaged(100);
    expect(r2.phase).toBe(3);

    const missiles = new MissileSystem();
    const projectiles = new ProjectileSystem();
    const lasers = new LaserSystem();
    let spawned = 0;
    const enemy = {
      id: 101,
      position: { x: 0, y: 400, z: 150 },
      yaw: 0,
      pitch: 0,
      roll: 0,
      speed: 38,
      turnRate: 0.25,
      missileCooldown: 99,
      respawnTimer: 0,
      alive: true,
      health: 100,
      isBoss: true,
    };
    boss.update(2.5, enemy, { x: 0, y: 0, z: 150 }, 1, missiles, projectiles, lasers, (n) => {
      spawned += n;
    }, []);
    expect(spawned).toBe(3);
  });

  it('Specter activates radar cloak in phase 2', () => {
    const boss = new BossController();
    boss.spawn('specter', 102);
    boss.onDamaged(500); // phase 2 (<60%)

    const missiles = new MissileSystem();
    const projectiles = new ProjectileSystem();
    const lasers = new LaserSystem();
    const enemy = {
      id: 102,
      position: { x: 0, y: 400, z: 150 },
      yaw: 0,
      pitch: 0,
      roll: 0,
      speed: 142,
      turnRate: 1.05,
      missileCooldown: 99,
      respawnTimer: 0,
      alive: true,
      health: 500,
      isBoss: true,
    };
    // Step 10 seconds to trigger cloakCooldown (9s)
    boss.update(9.5, enemy, { x: 0, y: 0, z: 150 }, 1, missiles, projectiles, lasers, () => {}, []);
    expect(boss.isCloaked()).toBe(true);
  });

  it('LevelDirector runs briefing -> boss_intro -> boss -> cleared on boss defeat', () => {
    const sim = new Simulation({ seed: 91, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    const dir = sim.levelDirector!;
    dir.startLevel(4);

    const intents = new Map([[p.id, createNeutralIntent()]]);
    for (let i = 0; i < Math.ceil(BRIEFING_DURATION / DT) + 2; i++) sim.step(DT, intents);
    expect(dir.phase).toBe('boss_intro');
    expect(sim.boss.getState()).toBeNull();

    for (let i = 0; i < Math.ceil(BOSS_INTRO_DURATION / DT) + 2; i++) sim.step(DT, intents);
    expect(dir.phase).toBe('boss');
    const bossSt = sim.boss.getState();
    expect(bossSt).not.toBeNull();
    expect(bossSt!.id).toBe('bulwark');
    expect(sim.enemies.getAliveCount()).toBe(1); // solo boss at L4

    // Defeat boss
    sim.enemies.damageEnemy(bossSt!.enemyId, 9999);
    (sim as unknown as { onEnemyKilled: (pos: typeof p.state.position, id: number, k: number) => void }).onEnemyKilled(
      p.state.position,
      bossSt!.enemyId,
      p.id
    );
    expect(dir.phase).toBe('cleared');
    expect(sim.boss.getState()).toBeNull();
  });

  it('Iron Man (L10) has 3 phases, spawns 4 drones in P3, and transitions to run_complete on defeat', () => {
    const boss = new BossController();
    const st = boss.spawn('final', 200);
    expect(st.maxHealth).toBe(1800);
    expect(st.maxPhases).toBe(3);

    expect(boss.onDamaged(1200).phase).toBe(2); // <= 70%
    expect(boss.onDamaged(700).phase).toBe(3); // <= 40%

    const missiles = new MissileSystem();
    const projectiles = new ProjectileSystem();
    const lasers = new LaserSystem();
    let drones = 0;
    const enemy = {
      id: 200,
      position: { x: 0, y: 500, z: 160 },
      yaw: 0,
      pitch: 0,
      roll: 0,
      speed: 148,
      turnRate: 1.15,
      missileCooldown: 99,
      respawnTimer: 0,
      alive: true,
      health: 700,
      isBoss: true,
    };
    boss.update(18.5, enemy, { x: 0, y: 0, z: 160 }, 1, missiles, projectiles, lasers, (n) => {
      drones += n;
    }, []);
    expect(drones).toBe(4);

    // Full Simulation L10 defeat -> run_complete
    const sim = new Simulation({ seed: 100, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    const dir = sim.levelDirector!;
    dir.startLevel(10);
    const intents = new Map([[p.id, createNeutralIntent()]]);
    for (let i = 0; i < Math.ceil((BRIEFING_DURATION + BOSS_INTRO_DURATION) / DT) + 5; i++) {
      sim.step(DT, intents);
    }
    expect(dir.phase).toBe('boss');
    const finalSt = sim.boss.getState()!;
    expect(finalSt.id).toBe('final');

    sim.enemies.damageEnemy(finalSt.enemyId, 9999);
    (sim as unknown as { onEnemyKilled: (pos: typeof p.state.position, id: number, k: number) => void }).onEnemyKilled(
      p.state.position,
      finalSt.enemyId,
      p.id
    );
    expect(dir.phase).toBe('run_complete');
  });

  it('Carrier (L7) preserves id and HP when drifting > 2200m and debugSkipLevel advances cleanly', () => {
    const sim = new Simulation({ seed: 105, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    const dir = sim.levelDirector!;
    dir.startLevel(7);
    const intents = new Map([[p.id, createNeutralIntent()]]);
    for (let i = 0; i < Math.ceil((BRIEFING_DURATION + BOSS_INTRO_DURATION) / DT) + 5; i++) {
      sim.step(DT, intents);
    }
    expect(dir.phase).toBe('boss');
    const carrierSt = sim.boss.getState()!;
    const carrierEnemy = sim.enemies.getEnemyById(carrierSt.enemyId)!;
    const origId = carrierEnemy.id;

    // Damage Carrier to 750 HP, then move player 3000m away to trigger re-centering
    sim.enemies.damageEnemy(origId, 250, 'cannon');
    sim.boss.onDamaged(carrierEnemy.health ?? 0);
    expect(carrierEnemy.health).toBe(750);

    p.state.position.x += 3000;
    sim.step(DT, intents);

    expect(carrierEnemy.id).toBe(origId);
    expect(carrierEnemy.health).toBe(750);
    expect(sim.boss.getState()!.health).toBe(750);

    // debugSkipLevel opens buff_pick, then choosing a buff advances to level 8 briefing
    const offer = sim.debugSkipLevel(p.id);
    expect(offer).not.toBeNull();
    expect(dir.phase).toBe('buff_pick');
    expect(p.pendingBuffs).not.toBeNull();
    expect(sim.boss.getState()).toBeNull();
    expect(sim.chooseBuff(p.id, offer!.cards[0].id)).toBe(true);
    expect(dir.level).toBe(8);
    expect(dir.phase).toBe('briefing');
  });

  it('Iron Man updates bossPose aimTimer on dual-palm repulsor and missilePodTimer on back pod launch', () => {
    const boss = new BossController();
    boss.spawn('final', 300);
    const missiles = new MissileSystem();
    const projectiles = new ProjectileSystem();
    const lasers = new LaserSystem();
    const enemy = {
      id: 300,
      position: { x: 0, y: 500, z: 160 },
      yaw: 0,
      pitch: 0,
      roll: 0,
      speed: 148,
      turnRate: 1.15,
      missileCooldown: 99,
      respawnTimer: 0,
      alive: true,
      health: 1800,
      isBoss: true,
      bossId: 'final' as const,
      bossPose: { aimTimer: 0, missilePodTimer: 0, phase: 1 },
    };

    // Step 2.1s -> triggers attackTimer (2.0s) for dual-palm repulsors
    boss.update(2.1, enemy, { x: 0, y: 0, z: 160 }, 1, missiles, projectiles, lasers, () => {}, []);
    expect(enemy.bossPose.aimTimer).toBeGreaterThan(0);

    // Step another 3.6s -> triggers podCooldown (5.5s total) for back-mounted heat-seeking missiles
    boss.update(3.6, enemy, { x: 0, y: 0, z: 160 }, 1, missiles, projectiles, lasers, () => {}, []);
    expect(enemy.bossPose.missilePodTimer).toBeGreaterThan(0);
    expect(missiles.getActiveEnemyMissileCount(1)).toBeGreaterThan(0);
  });
});
