import { describe, expect, it } from 'vitest';
import { WreckSystem } from './WreckSystem';
import type { SimEvent } from '../sim/SimEvents';

const events: SimEvent[] = [];

describe('Mech wreck (destroyed unit)', () => {
  it('keeps the destroyed mech as a tumbling wreck with its character intact', () => {
    const ws = new WreckSystem();
    ws.spawn({ x: 0, y: 0, z: 300 }, { x: 10, y: 120, z: 0 }, 0.5, 0.1, 0.2, false, 'mech-trooper');
    const st = ws.exportState();
    expect(st).toHaveLength(1);
    expect(st[0].character).toBe('mech-trooper');

    // It keeps falling (gravity) instead of vanishing at spawn.
    ws.update(0.5, () => 0, events);
    const after = ws.exportState();
    expect(after).toHaveLength(1);
    expect(after[0].position.z).toBeLessThan(300);
    expect(after[0].character).toBe('mech-trooper');

    // Round-trips through import (network snapshot path).
    const copy = new WreckSystem();
    copy.importState(after);
    expect(copy.exportState()[0].character).toBe('mech-trooper');
  });

  it('rests on the ground for a while after impact instead of vanishing', () => {
    const ws = new WreckSystem();
    const evts: SimEvent[] = [];
    ws.spawn({ x: 0, y: 0, z: 10 }, { x: 0, y: 20, z: 0 }, 0, 0, 0, false, 'mech-trooper');
    // Falls to the ground (~0.5s), then rests smoking for 2.5s.
    for (let i = 0; i < 20; i++) ws.update(0.1, () => 0, evts);
    expect(ws.exportState()).toHaveLength(1);
    expect(ws.exportState()[0].position.z).toBe(0);
    for (let i = 0; i < 40; i++) ws.update(0.1, () => 0, evts);
    expect(ws.exportState()).toHaveLength(0);
  });

  it('defaults to the jet hull when no character is given', () => {
    const ws = new WreckSystem();
    ws.spawn({ x: 0, y: 0, z: 300 }, { x: 0, y: 50, z: 0 }, 0, 0, 0, true);
    expect(ws.exportState()[0].character).toBe('pilot');
  });
});
