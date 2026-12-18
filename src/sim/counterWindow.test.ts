import { describe, expect, it } from 'vitest';
import { createDefaultModifiers } from '../core/RoguelikeManager';
import { computeWeaponDamageMult } from './CombatMath';
import { GAME_MODES } from './GameMode';
import { createNeutralIntent } from './InputIntent';
import {
  COUNTER_WINDOW_DURATION,
  COUNTER_WINDOW_MISSILE_DAMAGE_MULT,
  PERFECT_EVADE_COOLDOWN_CAP,
  Simulation,
} from './Simulation';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;

function makeSim(mode = GAME_MODES.single) {
  const sim = new Simulation({ seed: 42, mode, terrain: FLAT, enemyCount: 0 });
  const p = sim.addPlayer('Ace');
  if (sim.levelDirector) sim.levelDirector.phase = 'combat';
  p.state.position = { x: 0, y: 0, z: 200 };
  p.state.yaw = 0;
  p.state.pitch = 0;
  p.state.roll = 0;
  p.state.speed = 100;
  return { sim, p };
}

function spawnIncomingMissileAtTti(sim: Simulation, targetId: number, tti: number) {
  // Player at (0, 0, 200) moving +Y at 100 u/s; enemy missile at (0, y, 200) moving -Y at 300 u/s -> closing = 400 u/s.
  // HIT_RADIUS = 24 -> dist = 24 + tti * 400.
  const dist = 24 + tti * 400;
  sim.missiles.launchEnemyMissile(
    { x: 0, y: dist, z: 200 },
    { x: 0, y: 0, z: 200 },
    targetId
  );
  // Force exact velocity so TTI matches the requested value on the next step.
  const pool = (sim.missiles as unknown as { pool: { alive: boolean; velocity: { x: number; y: number; z: number } }[] }).pool;
  const m = pool.find((x) => x.alive);
  if (m) m.velocity = { x: 0, y: -300, z: 0 };
}

describe('Perfect evade counter window', () => {
  it('activates only on perfect evade, resets weapon cooldowns, and caps evade cooldown', () => {
    const { sim, p } = makeSim();
    p.weapons.missileCooldown = 2.5;
    p.weapons.cannonEnergy = 0.2;
    p.weapons.cannonOverheated = true;

    spawnIncomingMissileAtTti(sim, p.id, 0.36); // inside PERFECT_TTI_MIN..MAX (0.30..0.42)
    const intent = createNeutralIntent();
    intent.evade = true;
    const events = sim.step(DT, new Map([[p.id, intent]]));

    expect(p.counterWindowTimer).toBeCloseTo(COUNTER_WINDOW_DURATION, 5);
    expect(p.weapons.missileCooldown).toBe(0);
    expect(p.weapons.cannonEnergy).toBe(1);
    expect(p.weapons.cannonOverheated).toBe(false);
    expect(p.cooldowns.evade).toBeLessThanOrEqual(PERFECT_EVADE_COOLDOWN_CAP + 1e-6);
    expect(events.some((e) => e.type === 'counterWindow' && e.playerId === p.id)).toBe(true);
  });

  it('does not activate on regular evaded or early evade', () => {
    const { sim: simEvaded, p: pEvaded } = makeSim();
    spawnIncomingMissileAtTti(simEvaded, pEvaded.id, 0.15); // evaded, not perfect
    const intent = createNeutralIntent();
    intent.evade = true;
    simEvaded.step(DT, new Map([[pEvaded.id, intent]]));
    expect(pEvaded.counterWindowTimer).toBe(0);

    const { sim: simEarly, p: pEarly } = makeSim();
    spawnIncomingMissileAtTti(simEarly, pEarly.id, 1.2); // too early
    simEarly.step(DT, new Map([[pEarly.id, intent]]));
    expect(pEarly.counterWindowTimer).toBe(0);
  });

  it('expires after COUNTER_WINDOW_DURATION (2s) and resets on death', () => {
    const { sim, p } = makeSim();
    spawnIncomingMissileAtTti(sim, p.id, 0.36);
    const evadeIntent = createNeutralIntent();
    evadeIntent.evade = true;
    sim.step(DT, new Map([[p.id, evadeIntent]]));
    expect(p.counterWindowTimer).toBeGreaterThan(0);

    const neutral = createNeutralIntent();
    for (let i = 0; i < Math.ceil(COUNTER_WINDOW_DURATION / DT); i++) {
      for (let i = 0; i < 3; i++) sim.step(DT, new Map([[p.id, neutral]]));
    }
    expect(p.counterWindowTimer).toBeCloseTo(0, 5);

    // Reset on death
    p.counterWindowTimer = 1.5;
    p.state.health = 1;
    p.invulnerabilityTimer = 0;
    sim.missiles.launchEnemyMissile(
      { x: p.state.position.x, y: p.state.position.y + 10, z: p.state.position.z },
      p.state.position,
      p.id
    );
    for (let i = 0; i < 3; i++) sim.step(DT, new Map([[p.id, neutral]]));
    expect(p.counterWindowTimer).toBeCloseTo(0, 5);
  });

  it('does not activate in PvP mode', () => {
    const { sim, p } = makeSim(GAME_MODES.pvp);
    const attacker = sim.addPlayer('Rival');
    sim.missiles.launchPlayerMissile(
      { x: 0, y: 24 + 0.36 * 400, z: 200 },
      Math.PI,
      0,
      p.id,
      300,
      { ownerId: attacker.id, ownerTeam: attacker.team, targetKind: 'player' }
    );
    const pool = (sim.missiles as unknown as { pool: { alive: boolean; velocity: { x: number; y: number; z: number } }[] }).pool;
    const m = pool.find((x) => x.alive);
    if (m) m.velocity = { x: 0, y: -300, z: 0 };

    const intent = createNeutralIntent();
    intent.evade = true;
    const events = sim.step(DT, new Map([[p.id, intent]]));

    expect(p.counterWindowTimer).toBeCloseTo(0, 5);
    expect(events.some((e) => e.type === 'counterWindow')).toBe(false);
  });

  it('multiplies missile damage by 1.35 only while counterWindowTimer > 0', () => {
    const mods = createDefaultModifiers();
    expect(computeWeaponDamageMult(mods, 'missile', 0, 1.5, 1.0, COUNTER_WINDOW_MISSILE_DAMAGE_MULT)).toBeCloseTo(
      1.35,
      5
    );
    expect(computeWeaponDamageMult(mods, 'cannon', 0, 1.5, 1.0, COUNTER_WINDOW_MISSILE_DAMAGE_MULT)).toBe(1);
    expect(computeWeaponDamageMult(mods, 'missile', 0, 1.5, 0, COUNTER_WINDOW_MISSILE_DAMAGE_MULT)).toBe(1);
  });
});
