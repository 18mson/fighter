import { describe, expect, it } from 'vitest';
import {
  BUFF_BY_ID,
  RoguelikeManager,
  makeRepairOfferCard,
} from '../core/RoguelikeManager';
import { GAME_MODES } from './GameMode';
import { createNeutralIntent } from './InputIntent';
import { LevelDirector } from './LevelDirector';
import { Simulation } from './Simulation';
import { NO_ID } from './ids';
import { isPerfectTti } from '../entities/MissileSystem';
import type { SimEvent } from './SimEvents';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;

function directorSim(seed = 42) {
  const sim = new Simulation({ seed, mode: GAME_MODES.single, terrain: FLAT });
  const p = sim.addPlayer('Ace');
  if (sim.levelDirector) sim.levelDirector.phase = 'buff_pick';
  p.state.position = { x: 0, y: 0, z: 150 };
  p.state.yaw = 0;
  p.state.pitch = 0;
  p.state.roll = 0;
  return { sim, p };
}

function coopSim(seed = 42) {
  const sim = new Simulation({ seed, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
  const p = sim.addPlayer('Ace');
  p.state.position = { x: 0, y: 0, z: 150 };
  p.state.yaw = 0;
  p.state.pitch = 0;
  p.state.roll = 0;
  return { sim, p };
}

function step(sim: Simulation, pId: number, ticks: number): SimEvent[] {
  const all: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) all.push(...sim.step(DT, new Map([[pId, createNeutralIntent()]])));
  return all;
}

describe('Fase 3 HP as resource (director single only)', () => {
  it('director flag is set on the run manager; coop/training stay legacy', () => {
    const d = directorSim();
    expect(d.p.progression.hpResourceMode).toBe(true);
    const c = coopSim();
    expect(c.p.progression.hpResourceMode).toBe(false);
    const training = new Simulation({
      seed: 7,
      mode: { ...GAME_MODES.single, noGameOver: true },
      terrain: FLAT,
    });
    const t = training.addPlayer('Trainee');
    expect(training.levelDirector).not.toBeNull();
    expect(t.progression.hpResourceMode).toBe(false);
  });

  it('auto-regen is off in director single but still heals in coop and training', () => {
    const d = directorSim();
    d.p.state.health = 50;
    d.p.regen.onDamage(0);
    step(d.sim, d.p.id, 180);
    expect(d.p.state.health).toBe(50);

    const c = coopSim();
    c.p.state.health = 50;
    c.p.regen.onDamage(0);
    step(c.sim, c.p.id, 60);
    expect(c.p.state.health).toBeGreaterThan(52);

    const training = new Simulation({
      seed: 7,
      mode: { ...GAME_MODES.single, noGameOver: true },
      terrain: FLAT,
    });
    const t = training.addPlayer('Trainee');
    t.state.position = { x: 0, y: 0, z: 150 };
    t.state.health = 50;
    t.regen.onDamage(0);
    step(training, t.id, 60);
    expect(t.state.health).toBeGreaterThan(52);
  });

  it('perfect evade grants no heal in director single (Perfect Dodger still works)', () => {
    const { sim, p } = directorSim(42);
    p.state.health = 30;
    const pos = { ...p.state.position };
    sim.missiles.launchEnemyTwinSalvo({ x: pos.x, y: pos.y - 500, z: pos.z }, pos, p.id);
    const events: SimEvent[] = [];
    let pressed = false;
    for (let t = 0; t < 900 && !pressed; t++) {
      p.state.speed = 0;
      p.state.velocity = { x: 0, y: 0, z: 0 };
      const intent = createNeutralIntent();
      if (p.incoming.count > 0 && isPerfectTti(p.incoming.minTti)) {
        intent.evade = true;
        pressed = true;
      }
      events.push(...sim.step(DT, new Map([[p.id, intent]])));
    }
    expect(pressed).toBe(true);
    expect(events.some((e) => e.type === 'evade' && e.result === 'perfect')).toBe(true);
    expect(events.some((e) => e.type === 'perfectHeal')).toBe(false);
    expect(p.perfectHealPending).toBe(0);
  });

  it('Titanium Hull is max-hull only in director; coop still heals +25', () => {
    expect(new RoguelikeManager().applyBuff('reinforced_hull')).toBe(25);

    const { sim, p } = directorSim();
    p.state.health = 80;
    p.pendingBuffs = [BUFF_BY_ID.reinforced_hull];
    expect(sim.chooseBuff(p.id, 'reinforced_hull')).toBe(true);
    expect(p.maxHealth).toBe(125);
    expect(p.state.health).toBe(80);
  });

  it('Field Repair in director heals 30% but never above 75% hull', () => {
    const a = directorSim();
    a.p.state.health = 40;
    a.p.pendingBuffs = [BUFF_BY_ID.emergency_repair];
    expect(a.sim.chooseBuff(a.p.id, 'emergency_repair')).toBe(true);
    expect(a.p.state.health).toBe(70);

    const b = directorSim();
    b.p.state.health = 90;
    b.p.pendingBuffs = [BUFF_BY_ID.emergency_repair];
    expect(b.sim.chooseBuff(b.p.id, 'emergency_repair')).toBe(true);
    expect(b.p.state.health).toBe(90);
  });

  it('Nanite Weave in director regenerates only up to its capped ratio', () => {
    const { sim, p } = directorSim();
    p.progression.applyBuff('nanite_weave');
    p.state.health = 20;
    p.regen.onDamage(p.progression.modifiers.regenDelay);
    step(sim, p.id, 720);
    // 1 stack cap = 45% of 100; heals toward it but never beyond.
    expect(p.state.health).toBeGreaterThan(40);
    expect(p.state.health).toBeLessThanOrEqual(45.01);
  });

  it('director offer appends a Repair card as the 4th card', () => {
    let seed = -1;
    for (let s = 0; s < 2000; s++) {
      const dir = new LevelDirector(s);
      if (!dir.getModifiersForSlot(1).some((m) => m.rewardBonus)) {
        seed = s;
        break;
      }
    }
    expect(seed).toBeGreaterThanOrEqual(0);
    const sim = new Simulation({ seed, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    const dir = sim.levelDirector!;
    dir.phase = 'cleared';
    dir.phaseTimer = 0.01;
    for (let t = 0; t < 10 && !p.pendingBuffs; t++) {
      sim.step(DT, new Map([[p.id, createNeutralIntent()]]));
    }
    expect(p.pendingBuffs).toHaveLength(4);
    expect(p.pendingBuffs![3].kind).toBe('repair');
    expect(p.pendingBuffs!.slice(0, 3).every((c) => c.kind === 'buff')).toBe(true);
  });

  it('repair card heals 25% but never above 80% hull in director', () => {
    const { sim, p } = directorSim();
    p.state.health = 75;
    p.pendingBuffs = [makeRepairOfferCard()];
    expect(sim.chooseBuff(p.id, 'repair')).toBe(true);
    expect(p.state.health).toBe(80);
  });

  it('second wind is decided before any fatal playerHit event', () => {
    const { sim, p } = directorSim(21);
    p.progression.applyBuff('second_wind');
    p.state.health = 10;
    const events = (sim as unknown as { events: SimEvent[] }).events;
    events.length = 0;
    const damage = (sim as unknown as { damagePlayer: (t: typeof p, d: number, a: number, pos: typeof p.state.position, w: 'missile') => void }).damagePlayer;
    damage.call(sim, p, 9999, NO_ID, { ...p.state.position }, 'missile');
    expect(events[0]?.type).toBe('secondWind');
    expect(events.some((e) => e.type === 'playerHit' && e.fatal)).toBe(false);
    expect(p.state.health).toBe(Math.round(p.maxHealth * 0.3));
  });
});
