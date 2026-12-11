import { describe, expect, it } from 'vitest';
import { EjectionSequence, RESCUE_TIMELINE } from './EjectionSequence';

const ORIGIN = { x: 0, y: 0, z: 200 };
const YAW = 0.7;

function startMech(): EjectionSequence {
  const s = new EjectionSequence();
  s.start(ORIGIN, YAW, { character: 'mech-trooper' });
  return s;
}

/** Advances the sequence in fixed steps until its timeline reaches `target` seconds. */
function stepTo(s: EjectionSequence, target: number): void {
  for (let guard = 0; guard < 1000 && s.getElapsed() < target; guard++) {
    if (s.update(0.05).completed) break;
  }
}

describe('Mech Trooper ejection (replacement unit)', () => {
  it('defaults to the pilot hull when no character is given', () => {
    const s = new EjectionSequence();
    expect(s.getCharacter()).toBe('pilot');
    s.start(ORIGIN, YAW);
    expect(s.getCharacter()).toBe('pilot');
  });

  it('spawns the replacement high above the crash point and descends', () => {
    const s = startMech();
    const atSpawn = { ...s.getPilotPosition() };
    expect(atSpawn.z).toBeGreaterThan(ORIGIN.z + 40);
    stepTo(s, 1);
    const z1 = s.getPilotPosition().z;
    stepTo(s, 3);
    const z3 = s.getPilotPosition().z;
    expect(z3).toBeLessThan(z1);
    expect(s.getPhase()).toBe('parachute');
    // Camera focus tracks the replacement unit itself during the descent.
    expect(s.getFocusPosition()).toEqual(s.getPilotPosition());
  });

  it('anchors the descent end at the conversion point', () => {
    const s = startMech();
    const anchor = s.getMechAnchorPosition();
    // The replacement spawns well above the anchor it descends to.
    expect(s.getPilotPosition().z).toBeGreaterThan(anchor.z + 40);
    stepTo(s, 5.0);
    const at5 = s.getPilotPosition();
    expect(Math.hypot(at5.x - anchor.x, at5.y - anchor.y, at5.z - anchor.z)).toBeLessThan(6);
  });

  it('walks the shared phase timeline', () => {
    const s = startMech();
    stepTo(s, 0.5);
    expect(s.getPhase()).toBe('eject');
    stepTo(s, 2);
    expect(s.getPhase()).toBe('parachute');
    stepTo(s, 4.3);
    expect(s.getPhase()).toBe('rendezvous');
    stepTo(s, 5.3);
    expect(s.getPhase()).toBe('boarding');
    stepTo(s, 6.0);
    expect(s.getPhase()).toBe('closing');
    stepTo(s, 7.2);
    expect(s.getPhase()).toBe('departure');
  });

  it('is continuous across the descent-to-launch boundary', () => {
    const s = startMech();
    stepTo(s, 4.95);
    const before = { ...s.getPilotPosition() };
    stepTo(s, 5.05);
    const after = s.getPilotPosition();
    const jump = Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z);
    // 0.1s at launch speed (~55 u/s) is ~5.5 units; a branch discontinuity would be far larger.
    expect(jump).toBeLessThan(15);
  });

  it('completes with the standard handoff contract', () => {
    const s = startMech();
    let result = s.update(0);
    for (let guard = 0; guard < 1000 && !result.completed; guard++) {
      result = s.update(0.05);
    }
    expect(result.completed).toBe(true);
    expect(result.finalSpeed).toBe(220);
    expect(result.finalPitch).toBe(0);
    expect(result.finalYaw).toBeCloseTo(YAW);
    expect(Number.isFinite(result.finalPos.x + result.finalPos.y + result.finalPos.z)).toBe(true);
    expect(s.isActive()).toBe(false);
    expect(RESCUE_TIMELINE.TOTAL).toBe(8);
  });

  it('round-trips character and position through export/import state', () => {
    const s = startMech();
    stepTo(s, 2);
    const st = s.exportState();
    expect(st.character).toBe('mech-trooper');
    const copy = new EjectionSequence();
    copy.importState(st);
    expect(copy.getCharacter()).toBe('mech-trooper');
    expect(copy.getElapsed()).toBeCloseTo(s.getElapsed());
    const a = s.getPilotPosition();
    const b = copy.getPilotPosition();
    expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeLessThan(0.01);
  });
});
