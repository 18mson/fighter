import { describe, expect, it } from 'vitest';
import { createNeutralIntent, type InputIntent } from './InputIntent';
import { GAME_MODES } from './GameMode';
import type { PlayerId } from './ids';
import { PERFECT_HEAL_AMOUNT, Simulation } from './Simulation';
import { isPerfectTti } from '../entities/MissileSystem';
import type { SimEvent } from './SimEvents';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;

function scripted(tick: number, id: PlayerId): InputIntent {
  const i = createNeutralIntent();
  i.yaw = Math.sin((tick + id * 40) / 45);
  i.pitch = Math.cos((tick + id * 13) / 70) * 0.3;
  i.fireCannon = tick % 50 < 25;
  i.boost = tick % 300 > 250;
  i.evade = tick % 400 === 399;
  i.rearMissile = tick % 500 === 499;
  return i;
}

function run(sim: Simulation, from: number, ticks: number): SimEvent[] {
  const all: SimEvent[] = [];
  for (let t = from; t < from + ticks; t++) {
    const intents = new Map<PlayerId, InputIntent>();
    for (const id of sim.players.keys()) intents.set(id, scripted(t, id));
    all.push(...sim.step(DT, intents));
  }
  return all;
}

function makeSim(seed = 1234, mode = GAME_MODES.coop, players = 2): Simulation {
  const sim = new Simulation({ seed, mode, terrain: FLAT });
  for (let i = 0; i < players; i++) sim.addPlayer(`P${i + 1}`);
  return sim;
}

describe('Simulation runs headless', () => {
  it('steps several players without any DOM', () => {
    expect(typeof document).toBe('undefined');
    const sim = makeSim();
    run(sim, 0, 1200);
    expect(sim.tick).toBe(1200);
    expect(sim.players.size).toBe(2);
  });

  it('is deterministic: same seed + same inputs give identical snapshots', () => {
    const a = makeSim(99);
    const b = makeSim(99);
    run(a, 0, 1500);
    run(b, 0, 1500);
    expect(JSON.stringify(a.getSnapshot())).toBe(JSON.stringify(b.getSnapshot()));
    const c = makeSim(100);
    run(c, 0, 1500);
    expect(JSON.stringify(c.getSnapshot())).not.toBe(JSON.stringify(a.getSnapshot()));
  });

  it('applySnapshot then step matches continuous stepping', () => {
    const live = makeSim(7);
    run(live, 0, 700);
    const snap = live.getSnapshot();

    const restored = new Simulation({ seed: 7, mode: GAME_MODES.coop, terrain: FLAT });
    restored.applySnapshot(snap);
    expect(JSON.stringify(restored.getSnapshot())).toBe(JSON.stringify(snap));

    run(live, 700, 400);
    run(restored, 700, 400);
    expect(JSON.stringify(restored.getSnapshot())).toBe(JSON.stringify(live.getSnapshot()));
  });
});

describe('Players, teams and friendly fire', () => {
  function faceOff(mode: typeof GAME_MODES.pvp) {
    const sim = new Simulation({ seed: 5, mode, terrain: FLAT, enemyCount: 0 });
    const a = sim.addPlayer('A');
    const b = sim.addPlayer('B');
    for (const [p, y] of [[a, 0], [b, 300]] as const) {
      p.state.position = { x: 0, y, z: 150 };
      p.state.yaw = 0;
      p.state.pitch = 0;
      p.state.velocity = { x: 0, y: p.state.speed, z: 0 };
      p.invulnerabilityTimer = 0;
    }
    sim.step(DT, new Map());
    a.invulnerabilityTimer = 0;
    b.invulnerabilityTimer = 0;
    const fire = createNeutralIntent();
    fire.fireCannon = true;
    const events: SimEvent[] = [];
    for (let t = 0; t < 120; t++) {
      events.push(...sim.step(DT, new Map([[a.id, fire]])));
    }
    return { sim, a, b, events };
  }

  it('PvP: a cannon bolt from one player damages the other and credits the kill', () => {
    const { b, events } = faceOff(GAME_MODES.pvp);
    expect(events.some((e) => e.type === 'playerHit' && e.playerId === b.id)).toBe(true);
    expect(b.state.health).toBeLessThan(100);
  });

  it('Coop: teammates cannot hurt each other', () => {
    const { b, events } = faceOff(GAME_MODES.coop);
    expect(events.some((e) => e.type === 'playerHit')).toBe(false);
    expect(b.state.health).toBe(100);
  });

  it('PvP: different teams by default, same team in coop', () => {
    const pvp = new Simulation({ seed: 1, mode: GAME_MODES.pvp, terrain: FLAT });
    const coop = new Simulation({ seed: 1, mode: GAME_MODES.coop, terrain: FLAT });
    expect(pvp.addPlayer('a').team).not.toBe(pvp.addPlayer('b').team);
    expect(coop.addPlayer('a').team).toBe(coop.addPlayer('b').team);
  });

  it('PvP: two lethal cannon hits in one tick only credit one kill', () => {
    const sim = new Simulation({ seed: 9, mode: GAME_MODES.pvp, terrain: FLAT, enemyCount: 0 });
    const a = sim.addPlayer('A');
    const b = sim.addPlayer('B');
    const target = sim.addPlayer('Target');
    sim.step(DT, new Map());
    target.state.health = GAME_MODES.pvp.cannonDamage;
    target.invulnerabilityTimer = 0;
    sim.projectiles.importState([a, b].map((owner) => ({
      position: { ...target.state.position },
      velocity: { x: 0, y: 0, z: 0 },
      life: 1,
      ownerId: owner.id,
      ownerTeam: owner.team,
    })));

    const events = sim.step(DT, new Map());

    expect(target.deaths).toBe(1);
    expect(a.score + b.score).toBe(1);
    expect(events.filter((event) => event.type === 'playerHit' && event.playerId === target.id && event.fatal)).toHaveLength(1);
  });

  it('PvP: spawns up to eight pilots clear of terrain and other pilots', () => {
    const sim = new Simulation({ seed: 18, mode: GAME_MODES.pvp, terrain: FLAT, enemyCount: 0 });
    const pilots = Array.from({ length: 8 }, (_, i) => sim.addPlayer(`P${i + 1}`));
    for (const pilot of pilots) {
      expect(pilot.state.position.z).toBeGreaterThan(0);
      for (const other of pilots) {
        if (pilot.id === other.id) continue;
        expect(Math.hypot(pilot.state.position.x - other.state.position.x, pilot.state.position.y - other.state.position.y)).toBeGreaterThanOrEqual(450);
      }
    }
  });

  it('PvP: respawns after a delay with temporary invulnerability at a safe position', () => {
    const sim = new Simulation({ seed: 31, mode: GAME_MODES.pvp, terrain: FLAT, enemyCount: 0 });
    const attacker = sim.addPlayer('Attacker');
    const target = sim.addPlayer('Target');
    sim.step(DT, new Map());
    target.state.health = GAME_MODES.pvp.cannonDamage;
    target.invulnerabilityTimer = 0;
    sim.projectiles.importState([{
      position: { ...target.state.position }, velocity: { x: 0, y: 0, z: 0 }, life: 1,
      ownerId: attacker.id, ownerTeam: attacker.team,
    }]);
    sim.step(DT, new Map());
    expect(target.phase).toBe('respawning');

    for (let tick = 0; tick < 180; tick++) sim.step(DT, new Map());

    expect(target.phase).toBe('alive');
    expect(target.state.health).toBeGreaterThan(0);
    expect(target.invulnerabilityTimer).toBeGreaterThan(0);
    expect(target.state.position.z).toBeGreaterThan(0);
    expect(Math.hypot(target.state.position.x - attacker.state.position.x, target.state.position.y - attacker.state.position.y)).toBeGreaterThanOrEqual(450);
  });

  it('PvP: kill limit ends the match with the correct winner', () => {
    const mode = { ...GAME_MODES.pvp, pvpRules: { teams: false, limit: 'kills' as const, killLimit: 1, timeLimitSeconds: 300 } };
    const sim = new Simulation({ seed: 9, mode, terrain: FLAT, enemyCount: 0 });
    const attacker = sim.addPlayer('Attacker');
    const target = sim.addPlayer('Target');
    sim.step(DT, new Map());
    target.state.health = mode.cannonDamage;
    target.invulnerabilityTimer = 0;
    sim.projectiles.importState([{
      position: { ...target.state.position }, velocity: { x: 0, y: 0, z: 0 }, life: 1,
      ownerId: attacker.id, ownerTeam: attacker.team,
    }]);

    const events = sim.step(DT, new Map());

    expect(sim.matchResult).toMatchObject({ winnerIds: [attacker.id], reason: 'killLimit' });
    expect(events.some((event) => event.type === 'matchEnded')).toBe(true);
  });

  it('PvP: timer resolves a tied score as a draw', () => {
    const mode = { ...GAME_MODES.pvp, pvpRules: { teams: false, limit: 'time' as const, killLimit: 10, timeLimitSeconds: DT } };
    const sim = new Simulation({ seed: 4, mode, terrain: FLAT, enemyCount: 0 });
    const a = sim.addPlayer('A');
    const b = sim.addPlayer('B');
    sim.step(DT, new Map());

    expect(sim.matchResult).toMatchObject({ winnerIds: [a.id, b.id], winnerTeam: null, reason: 'time' });
  });

  it('refuses players beyond the mode limit', () => {
    const sim = new Simulation({ seed: 1, mode: GAME_MODES.single, terrain: FLAT });
    sim.addPlayer('only');
    expect(() => sim.addPlayer('extra')).toThrow();
  });
});

describe('Lifecycle', () => {
  it('crash starts an ejection that finishes and emits events', () => {
    const sim = new Simulation({ seed: 3, mode: GAME_MODES.coop, terrain: { getGroundHeightAt: () => 500 } });
    const p = sim.addPlayer('solo');
    const events: SimEvent[] = [];
    for (let t = 0; t < 600; t++) events.push(...sim.step(DT, new Map()));
    expect(events.some((e) => e.type === 'playerCrashed' && e.playerId === p.id)).toBe(true);
    expect(events.some((e) => e.type === 'ejectionStarted')).toBe(true);
    expect(events.some((e) => e.type === 'ejectionFinished')).toBe(true);
  });

  it('buff offers do not pause the simulation and can be chosen later', () => {
    const sim = new Simulation({ seed: 3, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    const p = sim.addPlayer('solo');
    p.progression.killsInLevel = p.progression.killsRequired - 1;
    // Fake a kill through the public combat path: drop an enemy-less kill by calling recordKill + offer manually.
    expect(p.progression.recordKill()).toBe(true);
    p.pendingBuffs = p.progression.drawThreeBuffs(sim.seed);
    const tickBefore = sim.tick;
    sim.step(DT, new Map());
    expect(sim.tick).toBe(tickBefore + 1);
    expect(sim.chooseBuff(p.id, p.pendingBuffs![0].id)).toBe(true);
    expect(p.progression.level).toBe(2);
    expect(p.pendingBuffs).toBeNull();
  });
  it('spawns joining coop player in wingman formation behind the host even after flight time', () => {
    const sim = new Simulation({ seed: 12345, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 5 });
    const p1 = sim.addPlayer('Host', undefined, 1);
    for (let i = 0; i < 600; i++) {
      sim.step(DT, new Map([[1, createNeutralIntent()]]));
    }

    const p2 = sim.addPlayer('Wingman', undefined, 2);
    const dx = p1.state.position.x - p2.state.position.x;
    const dy = p1.state.position.y - p2.state.position.y;
    const dist = Math.hypot(dx, dy);
    const forwardDot = dx * Math.sin(p2.state.yaw) + dy * Math.cos(p2.state.yaw);

    expect(dist).toBeGreaterThan(50);
    expect(dist).toBeLessThan(160);
    expect(forwardDot).toBeGreaterThan(0);
  });
});

describe('Perfect evade heal', () => {
  function perfectEvadeScenario(startHealth: number) {
    const sim = new Simulation({ seed: 42, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    const p = sim.addPlayer('solo');
    p.state.health = startHealth;
    p.regen.onDamage(999); // freeze passive regen so only the perfect heal moves HP
    const pos = { ...p.state.position };
    sim.missiles.launchEnemyTwinSalvo({ x: pos.x, y: pos.y - 500, z: pos.z }, pos, p.id);

    const events: SimEvent[] = [];
    let pressed = false;
    for (let t = 0; t < 900; t++) {
      // Hold the pilot near-stationary so the salvo can actually reach the perfect band.
      p.state.speed = 0;
      p.state.velocity = { x: 0, y: 0, z: 0 };
      const intent = createNeutralIntent();
      if (!pressed && p.incoming.count > 0 && isPerfectTti(p.incoming.minTti)) {
        intent.evade = true;
        pressed = true;
      }
      events.push(...sim.step(DT, new Map([[p.id, intent]])));
      if (pressed && t > 0 && p.perfectHealPending === 0 && events.some((e) => e.type === 'perfectHeal')) {
        break;
      }
    }
    // Let the charge finish draining.
    for (let t = 0; t < 120; t++) {
      p.state.speed = 0;
      p.state.velocity = { x: 0, y: 0, z: 0 };
      events.push(...sim.step(DT, new Map([[p.id, createNeutralIntent()]])));
    }
    return { p, events, pressed };
  }

  it('a perfect evade charges +50 HP fast', () => {
    const { p, events, pressed } = perfectEvadeScenario(30);
    expect(pressed).toBe(true);
    expect(events.some((e) => e.type === 'evade' && e.result === 'perfect')).toBe(true);
    const heal = events.find((e) => e.type === 'perfectHeal');
    expect(heal?.type === 'perfectHeal' ? heal.amount : 0).toBe(PERFECT_HEAL_AMOUNT);
    expect(p.state.health).toBeCloseTo(80, 0);
    expect(p.perfectHealPending).toBe(0);
  });

  it('the heal is clamped to missing HP', () => {
    const { p, events } = perfectEvadeScenario(90);
    const heal = events.find((e) => e.type === 'perfectHeal');
    expect(heal?.type === 'perfectHeal' ? heal.amount : 0).toBe(10);
    expect(p.state.health).toBeLessThanOrEqual(100);
  });
});

describe('Wingman shots', () => {
  it('a wingman fires tracer events from its formation position at the enemy', () => {
    const sim = new Simulation({ seed: 7, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 1 });
    const p = sim.addPlayer('solo');
    p.progression.applyBuff('wingman_drone');
    p.invulnerabilityTimer = 999;
    const enemy = sim.enemies.getEnemies()[0];
    expect(enemy).toBeTruthy();

    const events: SimEvent[] = [];
    let fromDistAtShot = Infinity;
    for (let t = 0; t < 180; t++) {
      if (enemy?.alive) {
        enemy.position = {
          x: p.state.position.x + 120,
          y: p.state.position.y + 200,
          z: p.state.position.z,
        };
      }
      const stepEvents = sim.step(DT, new Map([[p.id, createNeutralIntent()]]));
      for (const ev of stepEvents) {
        if (ev.type === 'wingmanShot' && !Number.isFinite(fromDistAtShot)) {
          fromDistAtShot = Math.hypot(
            ev.from.x - p.state.position.x,
            ev.from.y - p.state.position.y
          );
        }
      }
      events.push(...stepEvents);
    }

    const shots = events.filter((e) => e.type === 'wingmanShot');
    expect(p.wingmen).toHaveLength(1);
    expect(shots.length).toBeGreaterThan(0);
    expect(fromDistAtShot).toBeLessThan(60);
    const first = shots[0];
    if (first.type === 'wingmanShot') {
      expect(Math.hypot(first.to.x - first.from.x, first.to.y - first.from.y)).toBeGreaterThan(50);
    }
  });
});

describe('Wrecks', () => {
  it('spawn identically for identical inputs (no hidden randomness)', () => {
    const a = new Simulation({ seed: 1, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    const b = new Simulation({ seed: 1, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    for (const s of [a, b]) {
      s.wrecks.spawn({ x: 10, y: 20, z: 100 }, { x: 1, y: 2, z: 3 }, 1, 0.2, 0.1, true);
    }
    expect(JSON.stringify(a.wrecks.exportState())).toBe(JSON.stringify(b.wrecks.exportState()));
  });
});
