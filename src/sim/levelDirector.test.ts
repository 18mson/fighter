import { describe, expect, it } from 'vitest';
import { PracticeDirector } from '../core/PracticeDirector';
import { GAME_MODES } from './GameMode';
import { createNeutralIntent, type InputIntent } from './InputIntent';
import { BRIEFING_DURATION, CLEARED_DURATION } from './LevelDirector';
import { getLevelDefById } from './levels/LevelDefs';
import { Simulation } from './Simulation';
import type { SimEvent } from './SimEvents';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;

function stepTicks(sim: Simulation, ticks: number): SimEvent[] {
  const all: SimEvent[] = [];
  const intents = new Map([[1, createNeutralIntent()]]);
  for (let i = 0; i < ticks; i++) {
    all.push(...sim.step(DT, intents));
  }
  return all;
}

describe('LevelDirector & structured single-player flow (G0-G1)', () => {
  it('characterizes Practice mode: enemies keep respawnEnabled=true and PracticeDirector configures count', () => {
    const practiceMode = {
      ...GAME_MODES.single,
      progressionEnabled: false,
      levelMode: 'legacy' as const,
      enemyScaling: { base: 0, perExtraPlayer: 0, max: 0 },
    };
    const sim = new Simulation({ seed: 11, mode: practiceMode, terrain: FLAT, enemyCount: 0 });
    const p = sim.addPlayer('Trainee');
    expect(sim.levelDirector).toBeNull();
    expect(sim.enemies.isRespawnEnabled()).toBe(true);

    const pd = new PracticeDirector(sim, p.id);
    pd.syncForCurrentStep('chase');
    expect(sim.enemies.getAliveCount()).toBe(0);
  });

  it('progresses briefing -> combat (no respawn) -> cleared -> buff_pick -> next slots', () => {
    const sim = new Simulation({ seed: 42, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    const dir = sim.levelDirector!;
    expect(dir).not.toBeNull();
    expect(dir.phase).toBe('briefing');
    expect(sim.enemies.getAliveCount()).toBe(0);
    expect(sim.enemies.isRespawnEnabled()).toBe(false);

    const killAll = () => {
      for (const e of [...sim.enemies.getEnemies()]) {
        if (!e.alive) continue;
        sim.enemies.damageEnemy(e.id, 9999);
        (sim as unknown as { onEnemyKilled: (pos: typeof e.position, id: number, k: number) => void }).onEnemyKilled(
          e.position,
          e.id,
          p.id
        );
      }
    };

    // Advance past briefing: slot 1 def comes from the seeded early pool.
    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT) + 2);
    expect(dir.phase).toBe('combat');
    const slot1Count = sim.enemies.getAliveCount();
    const roster1 = (dir.levelDef.roster ?? []).reduce((sum, r) => sum + r.count, 0);
    expect(slot1Count).toBeGreaterThanOrEqual(roster1);

    // Kill 1 enemy and wait > 4s (old respawn timer): it must NOT respawn
    const firstEnemy = sim.enemies.getEnemies()[0];
    sim.enemies.damageEnemy(firstEnemy.id, 9999);
    (sim as unknown as { onEnemyKilled: (pos: typeof firstEnemy.position, id: number, k: number) => void }).onEnemyKilled(
      firstEnemy.position,
      firstEnemy.id,
      p.id
    );
    stepTicks(sim, Math.ceil(5.0 / DT));
    expect(sim.enemies.getAliveCount()).toBe(slot1Count - 1);

    // Launch an incoming enemy missile, then kill the remaining enemies
    sim.missiles.launchEnemyTwinSalvo({ x: 500, y: 0, z: 150 }, p.state.position, p.id);
    expect(sim.missiles.getActiveEnemyMissileCount(p.id)).toBe(2);

    killAll();
    expect(dir.phase).toBe('cleared');
    expect(sim.missiles.getActiveEnemyMissileCount(p.id)).toBe(0);

    // Advance past cleared -> buff_pick
    const buffEvents = stepTicks(sim, Math.ceil(CLEARED_DURATION / DT) + 2);
    expect(dir.phase).toBe('buff_pick');
    expect(p.pendingBuffs).not.toBeNull();
    expect(buffEvents.some((e) => e.type === 'buffOffer')).toBe(true);

    // Choose buff -> briefing for slot 2 -> combat spawns that slot's roster
    const picked = sim.chooseBuff(p.id, p.pendingBuffs![0].id);
    expect(picked).toBe(true);
    expect(dir.level).toBe(2);
    expect(dir.phase).toBe('briefing');
    expect(sim.enemies.getAliveCount()).toBe(0);

    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT) + 2);
    expect(dir.phase).toBe('combat');
    const roster2 = (dir.levelDef.roster ?? []).reduce((sum, r) => sum + r.count, 0);
    expect(sim.enemies.getAliveCount()).toBeGreaterThanOrEqual(roster2);
    // Spawned kinds match the active def's roster (plus at most a Swarm-modifier wing).
    for (const entry of dir.levelDef.roster ?? []) {
      expect(
        sim.enemies.getEnemies().filter((e) => e.kind === entry.kind).length
      ).toBeGreaterThanOrEqual(entry.count);
    }

    // Clear slot 2 -> buff_pick -> slot 3 combat
    killAll();
    stepTicks(sim, Math.ceil(CLEARED_DURATION / DT) + 2);
    expect(dir.phase).toBe('buff_pick');
    sim.chooseBuff(p.id, p.pendingBuffs![0].id);
    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT) + 2);
    expect(dir.level).toBe(3);
    expect(dir.phase).toBe('combat');
    const roster3 = (dir.levelDef.roster ?? []).reduce((sum, r) => sum + r.count, 0);
    expect(sim.enemies.getAliveCount()).toBeGreaterThanOrEqual(roster3);
  });

  it('triggers game_over on death in single mode without resetting run', () => {
    const sim = new Simulation({ seed: 77, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Solo');
    const dir = sim.levelDirector!;

    // Advance into combat
    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT) + 2);
    expect(dir.phase).toBe('combat');

    // Crash player into terrain (z = -10, pitch down)
    p.state.position.z = -10;
    p.state.pitch = -0.5;
    const dive = new Map<number, InputIntent>([[p.id, { ...createNeutralIntent(), pitch: -1 }]]);
    const events: SimEvent[] = [];
    for (let i = 0; i < 5; i++) {
      events.push(...sim.step(DT, dive));
    }

    expect(dir.phase).toBe('game_over');
    expect(p.ejection.isActive()).toBe(false);
    expect(events.some((e) => e.type === 'gameOver')).toBe(true);

    // Stepping after game_over freezes gameplay
    const tickBefore = sim.tick;
    const afterEvents = stepTicks(sim, 10);
    expect(sim.tick).toBe(tickBefore + 10);
    expect(afterEvents).toHaveLength(0);
  });

  it('retryRun starts pilot ejection, resets level to 1, and holds briefing until ejection ends', () => {
    const sim = new Simulation({ seed: 55, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    const dir = sim.levelDirector!;

    dir.startLevel(2);
    dir.triggerGameOver();
    expect(dir.phase).toBe('game_over');

    sim.retryRun(p.id);
    expect(p.ejection.isActive()).toBe(true);
    expect(dir.level).toBe(1);
    expect(dir.phase).toBe('briefing');

    // While ejecting, briefing does not advance into combat
    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT));
    if (p.ejection.isActive()) {
      expect(dir.phase).toBe('briefing');
    }
  });

  it('Aegis shield takes 1.5x cannon damage and 0.5x missile damage', () => {
    const sim = new Simulation({ seed: 66, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    sim.enemies.spawnRoster([{ kind: 'aegis', count: 1 }], p.state.position, p.state.yaw);
    const aegis = sim.enemies.getEnemies()[0];
    expect(aegis.shield).toBe(80);
    expect(aegis.health).toBe(100);

    // 1 missile (100 * 0.5 = 50 shield damage) -> 30 shield left, 100 HP intact
    expect(sim.enemies.damageEnemy(aegis.id, 100, 'missile')).toBe(false);
    expect(aegis.shield).toBe(30);
    expect(aegis.health).toBe(100);

    // 1 cannon hit (20 * 1.5 = 30 shield damage) -> breaks shield cleanly
    expect(sim.enemies.damageEnemy(aegis.id, 20, 'cannon')).toBe(false);
    expect(aegis.shield).toBe(0);
    expect(aegis.health).toBe(100);
  });

  it('supports priority (L5) and survive (L8) missions', () => {
    const sim = new Simulation({ seed: 88, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    const dir = sim.levelDirector!;

    // Slot 5 forced to the canonical Hunters def to exercise priority mechanics
    // (pool sampling itself is covered in levelPool.test.ts).
    dir.startLevel(5);
    dir.levelDef = getLevelDefById(5);
    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT) + 2);
    expect(dir.phase).toBe('combat');
    // Roster: 3 lancer + 3 interceptor + 1 warder (+ possible Swarm wing).
    expect(sim.enemies.getAliveCount()).toBeGreaterThanOrEqual(7);

    const interceptors = sim.enemies.getEnemies().filter((e) => e.kind === 'interceptor');
    const lancers = sim.enemies.getEnemies().filter((e) => e.kind === 'lancer');
    expect(lancers).toHaveLength(3);

    // Killing an interceptor does not advance priority counter
    sim.enemies.damageEnemy(interceptors[0].id, 999);
    (sim as unknown as { onEnemyKilled: (pos: typeof p.state.position, id: number, k: number) => void }).onEnemyKilled(
      interceptors[0].position,
      interceptors[0].id,
      p.id
    );
    expect(dir.missionKills).toBe(0);
    expect(dir.phase).toBe('combat');

    // Killing all 3 lancers clears the level and removes remaining interceptors
    for (const l of lancers) {
      sim.enemies.damageEnemy(l.id, 999);
      (sim as unknown as { onEnemyKilled: (pos: typeof p.state.position, id: number, k: number) => void }).onEnemyKilled(
        l.position,
        l.id,
        p.id
      );
    }
    expect(dir.phase).toBe('cleared');
    expect(sim.enemies.getAliveCount()).toBe(0);

    // Slot 8: survive (Crossfire 75s or Emberstorm 60s from the late pool) + clear remaining
    dir.startLevel(8);
    const surviveSeconds =
      dir.levelDef.mission.type === 'survive' ? dir.levelDef.mission.seconds : 0;
    expect(surviveSeconds).toBeGreaterThan(0);
    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT) + 2);
    expect(dir.phase).toBe('combat');
    expect(dir.surviveTimer).toBeCloseTo(surviveSeconds, 1);
    dir.update(surviveSeconds, sim.enemies.getAliveCount());
    expect(dir.surviveTimer).toBe(0);
    expect(dir.phase).toBe('combat');
    sim.enemies.clearAllEnemies();
    const done = dir.update(0.1, 0);
    expect(done.cleared).toBe(true);
    expect(dir.phase).toBe('cleared');
  });

  it('Training mode (noGameOver) respawns on death, keeps level/buffs, and tracks deaths in runComplete', () => {
    const sim = new Simulation({
      seed: 95,
      mode: { ...GAME_MODES.single, noGameOver: true },
      terrain: FLAT,
    });
    const p = sim.addPlayer('Trainee');
    const dir = sim.levelDirector!;

    p.progression.applyBuff('reinforced_hull');
    dir.startLevel(3);
    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT) + 2);
    expect(dir.phase).toBe('combat');

    // Crash player
    p.state.position.z = -10;
    p.state.pitch = -0.5;
    const dive = new Map<number, InputIntent>([[p.id, { ...createNeutralIntent(), pitch: -1 }]]);
    const evs: SimEvent[] = [];
    for (let i = 0; i < 5 && !p.ejection.isActive(); i++) {
      evs.push(...sim.step(DT, dive));
    }

    expect(p.deaths).toBe(1);
    expect(p.ejection.isActive()).toBe(true);
    expect(dir.phase).toBe('combat');
    expect(dir.level).toBe(3);
    expect(p.progression.activeBuffs).toContain('reinforced_hull');
    expect(evs.some((e) => e.type === 'gameOver')).toBe(false);
  });
});
