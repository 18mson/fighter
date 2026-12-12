import { describe, expect, it } from 'vitest';
import { GAME_MODES } from './GameMode';
import { createNeutralIntent } from './InputIntent';
import { BRIEFING_DURATION, CLEARED_DURATION } from './LevelDirector';
import { Simulation } from './Simulation';
import { BOSS_DEFS } from './boss/BossDefs';
import { NO_ID } from './ids';
import type { SimEvent } from './SimEvents';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;

function stepTicks(sim: Simulation, pId: number, ticks: number): SimEvent[] {
  const all: SimEvent[] = [];
  const intents = new Map([[pId, createNeutralIntent()]]);
  for (let i = 0; i < ticks; i++) all.push(...sim.step(DT, intents));
  return all;
}

function killAll(sim: Simulation, pId: number) {
  for (const e of [...sim.enemies.getEnemies()]) {
    if (!e.alive) continue;
    sim.enemies.damageEnemy(e.id, 99999);
    (sim as unknown as { onEnemyKilled: (pos: typeof e.position, id: number, k: number) => void }).onEnemyKilled(
      e.position,
      e.id,
      pId
    );
  }
}

describe('RunSummary (Fase 4)', () => {
  it('defeat summary carries seed, cause, buff stacks, synergy and per-level hull/damage', () => {
    const sim = new Simulation({ seed: 31415, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    const dir = sim.levelDirector!;

    // Build: Missile Barrage synergy (3x missile tag) + a rapid cannon stack.
    p.progression.applyBuff('fast_lock');
    p.progression.applyBuff('fast_lock');
    p.progression.applyBuff('fast_lock');
    p.progression.applyBuff('rapid_cannons');

    stepTicks(sim, p.id, Math.ceil(BRIEFING_DURATION / DT) + 2);
    expect(dir.phase).toBe('combat');

    // Take 20 damage this level, then end it at 63 hull.
    const damage = (sim as unknown as { damagePlayer: (t: typeof p, d: number, a: number, pos: typeof p.state.position, w: 'missile') => void }).damagePlayer;
    p.invulnerabilityTimer = 0;
    damage.call(sim, p, 20, NO_ID, { ...p.state.position }, 'missile');
    expect(p.state.health).toBe(80);
    p.state.health = 63;

    killAll(sim, p.id);
    expect(dir.phase).toBe('cleared');
    stepTicks(sim, p.id, Math.ceil(CLEARED_DURATION / DT) + 2);
    expect(dir.phase).toBe('buff_pick');

    // Fatal hit ends the run on slot 2.
    sim.chooseBuff(p.id, p.pendingBuffs![0].id);
    p.invulnerabilityTimer = 0;
    const events = (sim as unknown as { events: SimEvent[] }).events;
    events.length = 0;
    damage.call(sim, p, 9999, NO_ID, { ...p.state.position }, 'missile');
    const gameOver = events.find((e) => e.type === 'gameOver');
    expect(gameOver?.type).toBe('gameOver');
    if (gameOver?.type !== 'gameOver') return;
    const s = gameOver.summary!;
    expect(s).toBeDefined();
    expect(s.runSeed).toBe(31415);
    expect(s.outcome).toBe('defeat');
    expect(s.levelReached).toBe(2);
    expect(s.damageTaken).toBeGreaterThanOrEqual(20);
    expect(s.deathCause).toContain('missile');
    expect(s.buffs.find((b) => b.id === 'fast_lock')?.stacks).toBe(3);
    expect(s.buffs.find((b) => b.id === 'rapid_cannons')?.stacks).toBe(1);
    expect(s.synergies).toContain('Missile Barrage');
    expect(s.levels).toHaveLength(1);
    expect(s.levels[0].slot).toBe(1);
    expect(s.levels[0].hullEnd).toBe(63);
    expect(s.levels[0].damageTaken).toBe(20);
    expect(s.kills).toBeGreaterThan(0);
  });

  it('victory summary is attached to runComplete at slot 10', () => {
    const sim = new Simulation({ seed: 27182, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    const dir = sim.levelDirector!;
    dir.startLevel(10);
    dir.phase = 'boss';
    const boss = sim.enemies.spawnBoss(BOSS_DEFS.final, p.state.position, p.state.yaw);
    sim.boss.spawn('final', boss.id);
    const events = (sim as unknown as { events: SimEvent[] }).events;
    events.length = 0;
    sim.enemies.damageEnemy(boss.id, 999999);
    (sim as unknown as { onEnemyKilled: (pos: typeof boss.position, id: number, k: number) => void }).onEnemyKilled(
      boss.position,
      boss.id,
      p.id
    );
    const complete = events.find((e) => e.type === 'runComplete');
    expect(complete?.type).toBe('runComplete');
    if (complete?.type !== 'runComplete') return;
    expect(complete.summary?.outcome).toBe('victory');
    expect(complete.summary?.levelReached).toBe(10);
    expect(complete.summary?.runSeed).toBe(27182);
    expect(complete.summary?.deathCause).toBeUndefined();
  });

  it('same seed reproduces level order, modifiers and offer sequence', () => {
    const make = () => {
      const sim = new Simulation({ seed: 555, mode: GAME_MODES.single, terrain: FLAT });
      const p = sim.addPlayer('Ace');
      return { sim, p };
    };
    const a = make();
    const b = make();
    expect(a.sim.levelDirector!.slotTable.map((d) => d.id)).toEqual(
      b.sim.levelDirector!.slotTable.map((d) => d.id)
    );
    expect(
      a.sim.levelDirector!.modifiersBySlot.map((ms) => ms.map((m) => m.id))
    ).toEqual(b.sim.levelDirector!.modifiersBySlot.map((ms) => ms.map((m) => m.id)));

    const offersA: string[] = [];
    const offersB: string[] = [];
    for (let level = 0; level < 3; level++) {
      offersA.push(a.sim.debugSkipLevel(a.p.id)!.cards.map((c) => `${c.kind}:${c.id}`).join(','));
      offersB.push(b.sim.debugSkipLevel(b.p.id)!.cards.map((c) => `${c.kind}:${c.id}`).join(','));
      a.sim.chooseBuff(a.p.id, a.p.pendingBuffs![0].id);
      b.sim.chooseBuff(b.p.id, b.p.pendingBuffs![0].id);
    }
    expect(offersA).toEqual(offersB);
    // Director offers always end with the repair card in HP-resource mode.
    for (const offer of offersA) expect(offer.endsWith('repair:repair')).toBe(true);
  });
});
