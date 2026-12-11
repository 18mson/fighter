import { describe, expect, it } from 'vitest';
import { assignMechArmTargets, type MechArmHandInput } from './MechArms';
import { createNeutralIntent, type InputIntent } from './InputIntent';
import { GAME_MODES } from './GameMode';
import { Simulation } from './Simulation';
import type { PlayerId } from './ids';
import type { SimEvent } from './SimEvents';

const hand = (
  side: 'left' | 'right',
  available: boolean,
  aimingKey: string | null,
  costs: number[]
): MechArmHandInput => ({ side, available, aimingKey, costs });

describe('mech arm assignment', () => {
  const twoTargets = [
    { id: 11, kind: 'enemy' as const },
    { id: 22, kind: 'enemy' as const },
  ];

  it('gives each hand a distinct target when both are marked and free', () => {
    const r = assignMechArmTargets(twoTargets, [
      hand('left', true, null, [1, 9]),
      hand('right', true, null, [9, 1]),
    ]);
    expect(r.get('left')).toBe(0);
    expect(r.get('right')).toBe(1);
  });

  it('crosses neither hand when crossed pairing is cheaper overall', () => {
    const r = assignMechArmTargets(twoTargets, [
      hand('left', true, null, [9, 1]),
      hand('right', true, null, [1, 9]),
    ]);
    expect(r.get('left')).toBe(1);
    expect(r.get('right')).toBe(0);
  });

  it('uses only the nearest hand for a single marked target', () => {
    const r = assignMechArmTargets([twoTargets[0]], [
      hand('left', true, null, [5]),
      hand('right', true, null, [2]),
    ]);
    expect(r.size).toBe(1);
    expect(r.get('right')).toBe(0);
  });

  it('falls back to the other hand when the nearest is cooling down', () => {
    const r = assignMechArmTargets([twoTargets[0]], [
      hand('left', false, null, [1]),
      hand('right', true, null, [4]),
    ]);
    expect(r.get('right')).toBe(0);
  });

  it('reserves the target a busy hand is already aiming at', () => {
    const r = assignMechArmTargets(twoTargets, [
      hand('left', false, 'enemy:11', [1, 1]),
      hand('right', true, null, [1, 9]),
    ]);
    expect(r.get('right')).toBe(1);
    expect(r.has('left')).toBe(false);
  });
});

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;

function makeMechSim(): Simulation {
  const sim = new Simulation({ seed: 4242, mode: GAME_MODES.coop, terrain: FLAT });
  const p = sim.addPlayer('Mech', undefined, undefined, 'mech-trooper');
  p.state.position = { x: 0, y: 0, z: 500 };
  p.state.yaw = 0;
  p.state.pitch = 0;
  p.state.roll = 0;
  return sim;
}

/** Pins the first two enemies ahead of the player each tick so they stay in the lock cone. */
function pinEnemies(sim: Simulation, id: PlayerId): void {
  const p = sim.getPlayer(id)!;
  const enemies = sim.enemies.getEnemies();
  if (enemies[0]) enemies[0].position = { x: p.state.position.x - 50, y: p.state.position.y + 300, z: p.state.position.z };
  if (enemies[1]) enemies[1].position = { x: p.state.position.x + 50, y: p.state.position.y + 320, z: p.state.position.z };
}

function runUntilLaunches(
  sim: Simulation,
  id: PlayerId,
  makeIntent: (step: number) => InputIntent,
  maxSteps: number
): { launches: number[]; events: SimEvent[] } {
  const launches: number[] = [];
  const events: SimEvent[] = [];
  for (let step = 0; step < maxSteps; step++) {
    pinEnemies(sim, id);
    const intents = new Map<PlayerId, InputIntent>([[id, makeIntent(step)]]);
    const evts = sim.step(DT, intents);
    events.push(...evts);
    for (const e of evts) {
      if (e.type === 'missileLaunched' && e.ownerId === id) launches.push(step);
    }
    if (launches.length >= 2) break;
  }
  return { launches, events };
}

function fireIntent(extra: Partial<InputIntent> = {}): InputIntent {
  const i = createNeutralIntent();
  i.fireMissile = true;
  return Object.assign(i, extra);
}

describe('mech dual lock + simultaneous missiles (sim)', () => {
  it('marks two enemies and launches two missiles (one per hand)', () => {
    const sim = makeMechSim();
    const id = sim.getPlayer(sim.players.keys().next().value!)!.id;
    const mechId = [...sim.players.keys()][0];
    const { launches } = runUntilLaunches(sim, mechId, () => fireIntent(), 600);
    expect(launches.length).toBe(2);
    // Both hands aim for the same duration, so the volley lands nearly together.
    expect(Math.abs(launches[1] - launches[0])).toBeLessThan(20);
    void id;
  });

  it('launches after a single-tick F press (real input is an edge, not held)', () => {
    const sim = makeMechSim();
    const mechId = [...sim.players.keys()][0];
    const { launches } = runUntilLaunches(
      sim,
      mechId,
      (step) => {
        // Real keyboard/gamepad fireMissile is true for exactly one tick.
        const intent = createNeutralIntent();
        intent.fireMissile = step === 70;
        return intent;
      },
      400
    );
    expect(launches.length).toBe(2);
    // Aim (0.45s = 27 ticks) runs on after the press: no instant launch.
    expect(launches[0]).toBeGreaterThan(70 + 15);
    expect(Math.abs(launches[1] - launches[0])).toBeLessThan(20);
  });

  it('aim takes longer while boosting than at cruise speed', () => {
    const cruise = makeMechSim();
    const cruiseId = [...cruise.players.keys()][0];
    const cruiseRun = runUntilLaunches(cruise, cruiseId, () => fireIntent(), 600);

    const boosted = makeMechSim();
    const boostedId = [...boosted.players.keys()][0];
    const boostRun = runUntilLaunches(boosted, boostedId, () => fireIntent({ boost: true }), 600);

    expect(cruiseRun.launches.length).toBeGreaterThan(0);
    expect(boostRun.launches.length).toBeGreaterThan(0);
    expect(boostRun.launches[0]).toBeGreaterThan(cruiseRun.launches[0] + 8);
  });

  it('evading mid-aim freezes progress instead of launching mid-roll', () => {
    const plain = makeMechSim();
    const plainId = [...plain.players.keys()][0];
    const plainRun = runUntilLaunches(plain, plainId, () => fireIntent(), 600);

    const evaded = makeMechSim();
    const evadedId = [...evaded.players.keys()][0];
    let evadeSent = false;
    const evadeRun = runUntilLaunches(
      evaded,
      evadedId,
      (step) => {
        // Evade once marking is done and aim should be under way (~1.2s in).
        const intent = fireIntent();
        if (!evadeSent && step === 72) {
          intent.evade = true;
          evadeSent = true;
        }
        return intent;
      },
      900
    );
    expect(evadeRun.launches.length).toBeGreaterThan(0);
    expect(evadeRun.launches[0]).toBeGreaterThan(plainRun.launches[0] + 20);
  });
});
