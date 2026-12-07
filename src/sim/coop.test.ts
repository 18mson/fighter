import { describe, expect, it } from 'vitest';
import { GAME_MODES } from './GameMode';
import { createNeutralIntent, type InputIntent } from './InputIntent';
import type { PlayerId } from './ids';
import { Simulation } from './Simulation';
import type { SimEvent } from './SimEvents';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;

function coopSim(players: number, seed = 77): Simulation {
  const sim = new Simulation({ seed, mode: GAME_MODES.coop, terrain: FLAT });
  for (let i = 1; i <= players; i++) sim.addPlayer(`P${i}`, undefined, i);
  return sim;
}

/** Keeps a pilot weaving around at a safe altitude. */
function patrol(sim: Simulation, id: PlayerId, t: number): InputIntent {
  const i = createNeutralIntent();
  const z = sim.getPlayer(id)!.state.position.z;
  i.yaw = Math.sin((t + id * 70) / 55);
  i.pitch = Math.max(-1, Math.min(1, (150 - z) / 120));
  return i;
}

describe('Enemy scaling with the number of pilots', () => {
  it('coop: 5, 7, 9, 11 enemies for 1..4 pilots; single starts at 0 in briefing; pvp has none', () => {
    const counts = [1, 2, 3, 4].map((n) => coopSim(n).enemies.getEnemies().length);
    expect(counts).toEqual([5, 7, 9, 11]);
    const single = new Simulation({ seed: 1, mode: GAME_MODES.single, terrain: FLAT });
    single.addPlayer('solo');
    expect(single.enemies.getEnemies().length).toBe(0);
    const pvp = new Simulation({ seed: 1, mode: GAME_MODES.pvp, terrain: FLAT });
    pvp.addPlayer('a');
    pvp.addPlayer('b');
    expect(pvp.enemies.getEnemies().length).toBe(0);
  });

  it('new enemies appear near the pilots, not at the map origin', () => {
    const sim = coopSim(1);
    const p = sim.getPlayer(1)!.state.position;
    sim.addPlayer('P2', undefined, 2);
    const added = sim.enemies.getEnemies().slice(5);
    expect(added).toHaveLength(2);
    for (const e of added) {
      expect(Math.hypot(e.position.x - p.x, e.position.y - p.y)).toBeLessThan(1100);
    }
  });

  it('when pilots leave, surplus enemies retire as they are destroyed', () => {
    const sim = coopSim(4);
    sim.removePlayer(4);
    sim.removePlayer(3);
    expect(sim.enemies.getTargetCount()).toBe(7);
    expect(sim.enemies.getEnemies().length).toBe(11); // living ones keep flying for now
    for (const e of [...sim.enemies.getEnemies()]) sim.enemies.destroyEnemy(e.id);
    sim.step(DT, new Map());
    expect(sim.enemies.getEnemies().length).toBe(7);
  });

  it('a replica follows the host enemy count through snapshots', () => {
    const host = coopSim(3);
    const replica = new Simulation({ seed: 77, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    replica.applySnapshot(host.getSnapshot());
    expect(replica.enemies.getEnemies().length).toBe(9);
    host.removePlayer(3);
    for (const e of [...host.enemies.getEnemies()]) host.enemies.destroyEnemy(e.id);
    host.step(DT, new Map());
    replica.applySnapshot(host.getSnapshot());
    expect(replica.enemies.getEnemies().length).toBe(host.enemies.getEnemies().length);
  });
});

describe('Enemy level rule', () => {
  it('coop uses the average pilot level, single uses the highest', () => {
    const sim = coopSim(2);
    const p1 = sim.getPlayer(1)!;
    p1.progression.level = 4;
    p1.pendingBuffs = p1.progression.drawThreeBuffs(1);
    expect(sim.chooseBuff(1, p1.pendingBuffs[0].id)).toBe(true); // p1 -> level 5, p2 stays 1
    expect(sim.enemies.getLevelScale()).toBe(3);
  });
});

describe('Coop respawn', () => {
  it('after ejecting, a pilot comes back next to a living teammate', () => {
    const sim = coopSim(2);
    const t = { n: 0 };
    // Teammate flies far away from where the crash happens.
    sim.getPlayer(1)!.state.position = { x: 4000, y: 4000, z: 150 };
    sim.getPlayer(2)!.state.position = { x: 0, y: 0, z: 150 };
    sim.forceEjection(2);
    const events: SimEvent[] = [];
    for (; t.n < 900; t.n++) {
      events.push(...sim.step(DT, new Map([[1, patrol(sim, 1, t.n)]])));
      if (events.some((e) => e.type === 'ejectionFinished')) break;
    }
    expect(events.some((e) => e.type === 'ejectionFinished' && e.playerId === 2)).toBe(true);
    const a = sim.getPlayer(1)!.state.position;
    const b = sim.getPlayer(2)!.state.position;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(200);
    expect(sim.getPlayer(2)!.state.health).toBeGreaterThan(0);
  });

  it('with no living teammate the pilot just resumes where the rescue ended', () => {
    const sim = coopSim(1);
    sim.forceEjection(1);
    const events: SimEvent[] = [];
    for (let i = 0; i < 900 && !events.some((e) => e.type === 'ejectionFinished'); i++) {
      events.push(...sim.step(DT, new Map()));
    }
    expect(events.some((e) => e.type === 'ejectionFinished')).toBe(true);
  });
});

describe('Missile pressure with several pilots', () => {
  it('never more than one salvo (2 missiles) in flight per pilot, with 4 pilots and 11 enemies', () => {
    const sim = coopSim(4);
    let launches = 0;
    let worst = 0;
    for (let tick = 0; tick < 3600; tick++) {
      const intents = new Map<PlayerId, InputIntent>();
      for (const id of sim.players.keys()) intents.set(id, patrol(sim, id, tick));
      for (const e of sim.step(DT, intents)) if (e.type === 'missileLaunched' && e.enemy) launches++;
      for (const id of sim.players.keys()) {
        worst = Math.max(worst, sim.missiles.getActiveEnemyMissileCount(id));
      }
    }
    expect(launches).toBeGreaterThan(0); // the test actually exercised the rule
    expect(worst).toBeLessThanOrEqual(2);
  });

  it('missiles chasing a pilot who left the match are removed', () => {
    const sim = coopSim(2);
    const target = sim.getPlayer(2)!.state.position;
    sim.missiles.launchEnemyTwinSalvo({ x: target.x + 400, y: target.y, z: target.z }, target, 2);
    expect(sim.missiles.getActiveEnemyMissileCount(2)).toBe(2);
    sim.removePlayer(2);
    sim.step(DT, new Map());
    expect(sim.missiles.getActiveEnemyMissileCount(2)).toBe(0);
  });
});

describe('Coop 3.0s respawn cooldown & Game Over (G11)', () => {
  it('crashing in coop preserves score/buffs, uses 3.0s higher eject, and restores control at 3.0s', () => {
    const sim = coopSim(2);
    const p1 = sim.getPlayer(1)!;
    const p2 = sim.getPlayer(2)!;
    p1.score = 7;
    p1.progression.applyBuff('rapid_cannons');
    p2.state.position = { x: 1000, y: 1000, z: 150 };

    // Crash p1 into ground
    p1.state.position.z = -10;
    p1.state.pitch = -0.5;
    let crashed = false;
    for (let i = 0; i < 5 && !crashed; i++) {
      const evs = sim.step(DT, new Map([[1, { ...createNeutralIntent(), pitch: -1 }], [2, patrol(sim, 2, i)]]));
      if (evs.some((e) => e.type === 'playerCrashed' && e.playerId === 1)) crashed = true;
    }
    expect(crashed).toBe(true);
    expect(sim.coopGameOver).toBe(false);
    expect(p1.phase).toBe('ejecting');
    expect(p1.score).toBe(7);
    expect(p1.progression.activeBuffs).toContain('rapid_cannons');
    expect(p1.ejection.getRemainingSeconds()).toBeCloseTo(3.0, 1);

    // Step 3.0s (180 ticks) + 2 ticks -> ejection completes within 3.1s
    let finished = false;
    for (let t = 0; t <= 185 && !finished; t++) {
      const evs = sim.step(DT, new Map([[2, patrol(sim, 2, t + 10)]]));
      if (evs.some((e) => e.type === 'ejectionFinished' && e.playerId === 1)) finished = true;
    }
    expect(finished).toBe(true);
    expect(p1.phase).toBe('alive');
    expect(p1.state.health).toBe(p1.progression.modifiers.maxHealth);
  });

  it('triggers gameOver if the second player dies while the first is still in 3.0s cooldown', () => {
    const sim = coopSim(2);
    const p1 = sim.getPlayer(1)!;
    const p2 = sim.getPlayer(2)!;

    // Crash p1
    p1.state.position.z = -10;
    p1.state.pitch = -0.5;
    for (let i = 0; i < 5 && p1.phase === 'alive'; i++) {
      sim.step(DT, new Map([[1, { ...createNeutralIntent(), pitch: -1 }], [2, patrol(sim, 2, i)]]));
    }
    expect(p1.phase).toBe('ejecting');
    expect(sim.coopGameOver).toBe(false);

    // Crash p2 1.0s later (inside p1's 3.0s cooldown)
    for (let i = 0; i < 60; i++) {
      sim.step(DT, new Map([[2, patrol(sim, 2, i + 10)]]));
    }
    expect(p1.phase).toBe('ejecting');

    p2.state.position.z = -10;
    p2.state.pitch = -0.5;
    const allEvs: SimEvent[] = [];
    for (let i = 0; i < 5 && !sim.coopGameOver; i++) {
      allEvs.push(...sim.step(DT, new Map([[2, { ...createNeutralIntent(), pitch: -1 }]])));
    }
    expect(sim.coopGameOver).toBe(true);
    expect(allEvs.some((e) => e.type === 'gameOver')).toBe(true);
  });

  it('does NOT trigger gameOver if the second player dies after the first finished respawning (>3.0s)', () => {
    const sim = coopSim(2);
    const p1 = sim.getPlayer(1)!;
    const p2 = sim.getPlayer(2)!;

    // Crash p1
    p1.state.position.z = -10;
    p1.state.pitch = -0.5;
    for (let i = 0; i < 5 && p1.phase === 'alive'; i++) {
      sim.step(DT, new Map([[1, { ...createNeutralIntent(), pitch: -1 }], [2, patrol(sim, 2, i)]]));
    }
    // Wait > 3.0s so p1 is alive again
    for (let i = 0; i < 190 && p1.phase !== 'alive'; i++) {
      sim.step(DT, new Map([[2, patrol(sim, 2, i + 10)]]));
    }
    expect(p1.phase).toBe('alive');

    // Now crash p2
    p2.state.position.z = -10;
    p2.state.pitch = -0.5;
    for (let i = 0; i < 5 && p2.phase === 'alive'; i++) {
      sim.step(DT, new Map([[1, patrol(sim, 1, i)], [2, { ...createNeutralIntent(), pitch: -1 }]]));
    }
    expect(p2.phase).toBe('ejecting');
    expect(sim.coopGameOver).toBe(false);
  });
});
