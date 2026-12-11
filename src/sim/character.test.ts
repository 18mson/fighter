import { describe, expect, it } from 'vitest';
import { Simulation } from './Simulation';
import { GAME_MODES } from './GameMode';
import { applySnapshot, takeSnapshot } from './Snapshot';
import { decodeSnapshot, encodeSnapshot } from '../net/codec';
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
