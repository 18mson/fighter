import { describe, expect, it } from 'vitest';
import { Simulation } from './Simulation';
import { GAME_MODES } from './GameMode';
import { applySnapshot, takeSnapshot } from './Snapshot';
import { decodeSnapshot, encodeSnapshot } from '../net/codec';
import { createNeutralIntent } from './InputIntent';
import { MECH_HEALTH_MUL, MECH_SPEED_MUL } from './PlayerSim';
import { HostSession } from '../net/HostSession';
import { LoopbackNetwork, PERFECT_LINK } from '../net/LoopbackNetwork';

const FLAT = { getGroundHeightAt: () => 0 };

describe('Player character (pilot vs Mech Trooper)', () => {
  it('defaults to the pilot and keeps it through snapshot + codec round-trips', () => {
    const sim = new Simulation({ seed: 5, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    const p = sim.addPlayer('Pilot');
    expect(p.character).toBe('pilot');
    const snap = takeSnapshot(sim);
    expect(snap.players[0].character).toBe('pilot');
    expect(decodeSnapshot(encodeSnapshot(snap)).players[0].character).toBe('pilot');
  });

  it('carries the mech hull through snapshot, codec, and applySnapshot', () => {
    const sim = new Simulation({ seed: 5, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    sim.addPlayer('Mech', undefined, undefined, 'mech-trooper');
    const snap = takeSnapshot(sim);
    expect(decodeSnapshot(encodeSnapshot(snap)).players[0].character).toBe('mech-trooper');

    const restored = new Simulation({ seed: 5, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    applySnapshot(restored, snap);
    expect([...restored.players.values()][0].character).toBe('mech-trooper');
  });

  it('old snapshots without a character field fall back to the pilot', () => {
    const sim = new Simulation({ seed: 5, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    sim.addPlayer('Mech', undefined, undefined, 'mech-trooper');
    const snap = takeSnapshot(sim);
    delete snap.players[0].character;
    const restored = new Simulation({ seed: 5, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    applySnapshot(restored, snap);
    expect([...restored.players.values()][0].character).toBe('pilot');
  });

  it('mech hull trades speed for health: +40% hull, -15% speed, jet unchanged', () => {
    const sim = new Simulation({ seed: 5, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    const pilot = sim.addPlayer('Pilot');
    const mech = sim.addPlayer('Mech', undefined, undefined, 'mech-trooper');

    expect(pilot.maxHealth).toBe(100);
    expect(mech.maxHealth).toBe(Math.round(100 * MECH_HEALTH_MUL));
    expect(mech.state.health).toBe(mech.maxHealth);
    expect(pilot.speedMul).toBe(1);
    expect(mech.speedMul).toBeCloseTo(MECH_SPEED_MUL);

    // Settled cruise speed: mech slower than the jet by the hull factor.
    const intents = new Map([
      [pilot.id, createNeutralIntent()],
      [mech.id, createNeutralIntent()],
    ]);
    for (let t = 0; t < 180; t++) sim.step(1 / 60, intents);
    expect(pilot.state.speed).toBeGreaterThan(210);
    expect(mech.state.speed).toBeGreaterThan(pilot.state.speed * MECH_SPEED_MUL - 12);
    expect(mech.state.speed).toBeLessThan(pilot.state.speed * 0.92);
  });

  it('host assigns the joining client character from acceptPeer', () => {
    const net = new LoopbackNetwork(2);
    const link = net.createLink(PERFECT_LINK);
    const sim = new Simulation({ seed: 2, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    sim.addPlayer('Host', undefined, 1);
    const host = new HostSession(sim);
    host.acceptPeer(2, 'MechWingman', link.a, undefined, 'mech-trooper');
    expect(sim.getPlayer(2)?.character).toBe('mech-trooper');
    expect(sim.getPlayer(1)?.character).toBe('pilot');
  });
});
