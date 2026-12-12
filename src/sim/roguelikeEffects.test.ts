import { describe, expect, it } from 'vitest';
import { RoguelikeManager } from '../core/RoguelikeManager';
import { GAME_MODES } from './GameMode';
import { createNeutralIntent } from './InputIntent';
import { Simulation } from './Simulation';
import { BOSS_DEFS } from './boss/BossDefs';
import { NO_ID } from './ids';
import { isPerfectTti } from '../entities/MissileSystem';
import type { RepairOfferCard } from '../core/RoguelikeManager';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;

function directorSim(seed = 42) {
  const sim = new Simulation({ seed, mode: GAME_MODES.single, terrain: FLAT });
  const p = sim.addPlayer('Ace');
  // Freeze the phase machine so manually spawned targets are not swept away by a wave spawn.
  if (sim.levelDirector) sim.levelDirector.phase = 'buff_pick';
  p.state.position = { x: 0, y: 0, z: 150 };
  p.state.yaw = 0;
  p.state.pitch = 0;
  p.state.roll = 0;
  return { sim, p };
}

function ahead(p: { state: { position: { x: number; y: number; z: number } } }, dy: number, dx = 0) {
  return { x: p.state.position.x + dx, y: p.state.position.y + dy, z: p.state.position.z };
}

describe('Fase 1 gameplay buff effects', () => {
  it('cannon damage multipliers apply to hits (sniper barrel)', () => {
    const { sim, p } = directorSim();
    sim.levelDirector!.phase = 'combat';
    p.progression.applyBuff('sniper_barrel'); // x1.3 cannon damage
    sim.enemies.spawnRoster([{ kind: 'interceptor', count: 1 }], p.state.position, 0);
    const e = sim.enemies.getEnemies()[0];
    sim.projectiles.fire(p.state, false, p.id, p.team, {});
    for (let t = 0; t < 30; t++) {
      e.position = ahead(p, 60);
      sim.step(DT, new Map([[p.id, createNeutralIntent()]]));
    }
    // Twin wing guns: two bolts land, each 20 * 1.3.
    expect(e.health).toBeCloseTo(100 - 2 * 20 * 1.3);
  });

  it('piercing rounds pass through one extra enemy', () => {
    const { sim, p } = directorSim();
    sim.levelDirector!.phase = 'combat';
    p.progression.applyBuff('piercing_rounds');
    sim.enemies.spawnRoster(
      [
        { kind: 'interceptor', count: 1 },
        { kind: 'interceptor', count: 1 },
      ],
      p.state.position,
      0
    );
    const [e1, e2] = sim.enemies.getEnemies();
    sim.projectiles.fire(p.state, false, p.id, p.team, { pierce: p.progression.modifiers.piercingRounds });
    for (let t = 0; t < 40; t++) {
      e1.position = ahead(p, 55);
      e2.position = ahead(p, 110);
      sim.step(DT, new Map([[p.id, createNeutralIntent()]]));
    }
    expect(e1.health).toBeLessThan(100);
    expect(e2.health).toBeLessThan(100);
  });

  it('chain missile splashes the nearest other enemy on kill', () => {
    const sim = new Simulation({ seed: 9, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    const p = sim.addPlayer('Ace');
    p.state.position = { x: 0, y: 0, z: 150 };
    p.state.yaw = 0;
    p.state.pitch = 0;
    p.progression.applyBuff('chain_missile');
    sim.enemies.spawnRoster([{ kind: 'drone', count: 2 }], p.state.position, 0);
    const [target, bystander] = sim.enemies.getEnemies();
    sim.missiles.launchPlayerMissile(ahead(p, 10), 0, 0, target.id, 160, {
      ownerId: p.id,
      ownerTeam: p.team,
      targetKind: 'enemy',
    });
    let destroyed = 0;
    for (let t = 0; t < 600 && destroyed < 2; t++) {
      if (target.alive) target.position = ahead(p, 220);
      if (bystander.alive) bystander.position = ahead(p, 260, 30);
      const evs = sim.step(DT, new Map([[p.id, createNeutralIntent()]]));
      destroyed = evs.filter((e) => e.type === 'enemyDestroyed').length;
    }
    expect(target.alive).toBe(false);
    expect(bystander.alive).toBe(false);
  });

  it('flare mine zone damages enemies after EMP', () => {
    const sim = new Simulation({ seed: 5, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    const p = sim.addPlayer('Ace');
    p.state.position = { x: 0, y: 0, z: 150 };
    p.state.yaw = 0;
    p.progression.applyBuff('emp_flare');
    p.progression.applyBuff('flare_mine');
    sim.enemies.spawnRoster([{ kind: 'interceptor', count: 1 }], p.state.position, 0);
    const e = sim.enemies.getEnemies()[0];
    const emp = createNeutralIntent();
    emp.emp = true;
    e.position = ahead(p, 60);
    const empEvents = sim.step(DT, new Map([[p.id, emp]]));
    const zoneEvent = empEvents.find((e) => e.type === 'flareZone');
    expect(zoneEvent?.type).toBe('flareZone');
    if (zoneEvent?.type === 'flareZone') {
      expect(zoneEvent.radius).toBeGreaterThan(0);
      expect(zoneEvent.durationSec).toBeGreaterThan(0);
    }
    for (let t = 0; t < 120; t++) {
      e.position = ahead(p, 60);
      sim.step(DT, new Map([[p.id, createNeutralIntent()]]));
    }
    expect(e.health).toBeLessThan(100);
  });

  it('salvo lock marks 3 targets and launches a volley', () => {
    const { sim, p } = directorSim(11);
    p.progression.applyBuff('salvo_lock');
    sim.enemies.spawnRoster([{ kind: 'drone', count: 3 }], p.state.position, 0);
    const drones = sim.enemies.getEnemies();
    drones.forEach((d, i) => {
      d.position = ahead(p, 350 + i * 60, (i - 1) * 40);
    });
    let launched = 0;
    for (let t = 0; t < 200; t++) {
      drones.forEach((d, i) => {
        if (d.alive) d.position = ahead(p, 350 + i * 60, (i - 1) * 40);
      });
      const intent = createNeutralIntent();
      const ready =
        p.weapons.lock3Timer >= 1.0 * p.progression.modifiers.lockTimeMul && p.weapons.lock3TargetId >= 0;
      if (ready) intent.fireMissile = true;
      const evs = sim.step(DT, new Map([[p.id, intent]]));
      launched = evs.filter((e) => e.type === 'missileLaunched').length;
      if (launched > 0) break;
    }
    expect(launched).toBeGreaterThanOrEqual(2);
  });

  it('missile barrage synergy crits the next missile hit for 2x', () => {
    const { sim, p } = directorSim(13);
    p.progression.applyBuff('fast_lock');
    p.progression.applyBuff('fast_lock');
    p.progression.applyBuff('fast_lock');
    expect(p.progression.modifiers.missileCritSynergy).toBe(true);
    sim.enemies.spawnRoster([{ kind: 'interceptor', count: 1 }], p.state.position, 0);
    const e = sim.enemies.getEnemies()[0];
    e.health = 10000;
    e.maxHealth = 10000;
    let fired = false;
    for (let t = 0; t < 600; t++) {
      e.position = ahead(p, 320);
      const intent = createNeutralIntent();
      if (!fired && p.weapons.lockTimer >= 1.0 * p.progression.modifiers.lockTimeMul && p.weapons.lockTargetId >= 0) {
        intent.fireMissile = true;
        fired = true;
      }
      sim.step(DT, new Map([[p.id, intent]]));
      if (fired && p.nextMissileCritCount === 0) break;
    }
    expect(fired).toBe(true);
    // 100 base missile damage, doubled by the crit, times fast_lock (damage unchanged).
    expect(e.health).toBeLessThanOrEqual(10000 - 199);
  });

  it('perfect dodger grants a damage window after a perfect evade', () => {
    const sim = new Simulation({ seed: 42, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    const p = sim.addPlayer('solo');
    p.progression.applyBuff('perfect_dodger');
    p.state.health = 40;
    p.regen.onDamage(999);
    const pos = { ...p.state.position };
    sim.missiles.launchEnemyTwinSalvo({ x: pos.x, y: pos.y - 500, z: pos.z }, pos, p.id);
    let pressed = false;
    for (let t = 0; t < 900 && !pressed; t++) {
      p.state.speed = 0;
      p.state.velocity = { x: 0, y: 0, z: 0 };
      const intent = createNeutralIntent();
      if (p.incoming.count > 0 && isPerfectTti(p.incoming.minTti)) {
        intent.evade = true;
        pressed = true;
      }
      sim.step(DT, new Map([[p.id, intent]]));
    }
    expect(pressed).toBe(true);
    expect(p.perfectDodgerTimer).toBeGreaterThan(0);
    // Cannon hit inside the window deals 20 * 1.25.
    sim.enemies.spawnRoster([{ kind: 'interceptor', count: 1 }], p.state.position, 0);
    const e = sim.enemies.getEnemies()[0];
    p.state.yaw = 0;
    p.state.pitch = 0;
    sim.projectiles.fire(p.state, false, p.id, p.team, {});
    for (let t = 0; t < 30; t++) {
      e.position = ahead(p, 60);
      p.state.speed = 0;
      p.state.velocity = { x: 0, y: 0, z: 0 };
      sim.step(DT, new Map([[p.id, createNeutralIntent()]]));
    }
    // Twin wing guns inside the window: two bolts at 20 * 1.25.
    expect(e.health).toBeCloseTo(100 - 2 * 25);
  });

  it('second wind saves once at 30% hull, then death is death', () => {
    const { sim, p } = directorSim(21);
    p.progression.applyBuff('second_wind');
    p.state.health = 10;
    const damage = (sim as unknown as { damagePlayer: (t: typeof p, d: number, a: number, pos: typeof p.state.position, w: 'missile') => void }).damagePlayer;
    damage.call(sim, p, 9999, NO_ID, { ...p.state.position }, 'missile');
    expect(p.state.health).toBe(Math.round(p.maxHealth * 0.3));
    expect(p.progression.secondWindUsed).toBe(true);
    expect(sim.levelDirector!.phase).not.toBe('game_over');
    p.invulnerabilityTimer = 0;
    damage.call(sim, p, 9999, NO_ID, { ...p.state.position }, 'missile');
    expect(sim.levelDirector!.phase).toBe('game_over');
  });

  it('vampiric kills heal the killer', () => {
    const { sim, p } = directorSim(23);
    p.progression.applyBuff('vampiric_kills');
    p.state.health = 50;
    sim.enemies.spawnRoster([{ kind: 'drone', count: 1 }], p.state.position, 0);
    const e = sim.enemies.getEnemies()[0];
    sim.enemies.damageEnemy(e.id, 999);
    (sim as unknown as { onEnemyKilled: (pos: typeof e.position, id: number, k: number) => void }).onEnemyKilled(
      e.position,
      e.id,
      p.id
    );
    expect(p.state.health).toBe(53);
  });

  it('scrap magnet upgrades one card rarity on the next offer (repair still 4th)', () => {
    const { sim, p } = directorSim(29);
    p.progression.applyBuff('scrap_magnet');
    const boss = sim.enemies.spawnBoss(BOSS_DEFS.bulwark, p.state.position, p.state.yaw);
    sim.enemies.damageEnemy(boss.id, 99999);
    (sim as unknown as { onEnemyKilled: (pos: typeof boss.position, id: number, k: number) => void }).onEnemyKilled(
      boss.position,
      boss.id,
      p.id
    );
    expect(p.progression.extraOfferPending).toBe(true);
    const dir = sim.levelDirector!;
    dir.phase = 'cleared';
    dir.phaseTimer = 0.01;
    for (let t = 0; t < 10 && !p.pendingBuffs; t++) {
      sim.step(DT, new Map([[p.id, createNeutralIntent()]]));
    }
    expect(p.pendingBuffs).toHaveLength(4);
    expect(p.pendingBuffs![3].kind).toBe('repair');
    expect(p.progression.extraOfferPending).toBe(false);
    // Same drawn ids as the un-upgraded baseline, exactly one rarity tier raised.
    const baseline = new RoguelikeManager().drawOfferCards(29, 1, 1, 3);
    const tier = { common: 0, rare: 1, epic: 2 } as const;
    let upgraded = 0;
    for (let i = 0; i < 3; i++) {
      const got = p.pendingBuffs![i];
      const base = baseline[i];
      expect(got.kind).toBe('buff');
      expect(base.kind).toBe('buff');
      if (got.kind === 'buff' && base.kind === 'buff') {
        expect(got.id).toBe(base.id);
        const delta = tier[got.rarity] - tier[base.rarity];
        expect(delta).toBeGreaterThanOrEqual(0);
        expect(delta).toBeLessThanOrEqual(1);
        if (delta === 1) upgraded += 1;
      }
    }
    expect(upgraded).toBe(
      baseline.some((b) => b.kind === 'buff' && b.rarity !== 'epic') ? 1 : 0
    );
  });

  it('choosing a repair card heals by ratio and consumes the offer', () => {
    const { sim, p } = directorSim(31);
    p.state.health = 40;
    const card: RepairOfferCard = {
      kind: 'repair',
      id: 'repair',
      title: 'REPAIR',
      description: '+25% hull',
      accentColor: '#4ade80',
      icon: '',
      category: 'DEFENSE',
      rarity: 'common',
      tags: ['defense'],
      maxStacks: 99,
      repairRatio: 0.25,
    };
    p.pendingBuffs = [card];
    expect(sim.chooseBuff(p.id, 'repair')).toBe(true);
    expect(p.state.health).toBe(65);
    expect(p.pendingBuffs).toBeNull();
  });

  it('director offers are seeded by run seed, not score', () => {
    const a = directorSim(777);
    const b = directorSim(777);
    const offersA = a.p.progression.drawOfferCards(a.sim.seed, 1, a.p.progression.pickCount, 3).map((c) => c.id);
    const offersB = b.p.progression.drawOfferCards(b.sim.seed, 1, b.p.progression.pickCount, 3).map((c) => c.id);
    expect(offersA).toEqual(offersB);
    // Mutating score must not change the next offer for the same pick index.
    a.p.score = 999;
    const offersA2 = a.p.progression.drawOfferCards(a.sim.seed, 1, a.p.progression.pickCount, 3).map((c) => c.id);
    expect(offersA2).toEqual(offersA);
  });
});
