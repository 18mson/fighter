import { describe, expect, it } from 'vitest';
import { EjectionSequence, RESCUE_TIMELINE } from '../entities/EjectionSequence';
import { RescueCamera } from '../camera/RescueCamera';
import { createInitialAircraftState } from '../entities/AircraftPhysics';
import { rescueEffectiveVolume, rescueGainScale } from './SoundEngine';

describe('rescueGainScale', () => {
  it('is full until canopy closing, then fades to the departure floor', () => {
    const { CLOSING_END, TOTAL } = RESCUE_TIMELINE;
    expect(rescueGainScale(0, CLOSING_END, TOTAL)).toBe(1);
    expect(rescueGainScale(CLOSING_END, CLOSING_END, TOTAL)).toBe(1);
    expect(rescueGainScale(TOTAL, CLOSING_END, TOTAL)).toBeCloseTo(0.22, 6);
    expect(rescueGainScale(TOTAL + 5, CLOSING_END, TOTAL)).toBeCloseTo(0.22, 6);

    let prev = 1;
    for (let t = CLOSING_END; t <= TOTAL; t += 0.1) {
      const scale = rescueGainScale(t, CLOSING_END, TOTAL);
      expect(scale).toBeLessThanOrEqual(prev);
      prev = scale;
    }
  });
});

describe('rescueEffectiveVolume', () => {
  it('never silent during approach, and peaks at flypast distance', () => {
    expect(rescueEffectiveVolume(5000, 1)).toBeGreaterThanOrEqual(0.18);
    expect(rescueEffectiveVolume(90, 1)).toBeGreaterThan(0.85);
    expect(rescueEffectiveVolume(90, 0.22)).toBeLessThan(rescueEffectiveVolume(90, 1) * 0.3);
  });
});

describe('ejection timeline volume envelope', () => {
  it('is audible from the start, swells to boarding, then recedes on departure', () => {
    const crash = { x: 0, y: 0, z: 120 };
    const seq = new EjectionSequence();
    const cam = new RescueCamera();
    cam.reset(crash, 0);
    seq.start(crash, 0);
    const dummy = createInitialAircraftState();
    const dt = 1 / 60;

    let smoothDist: number | null = null;
    const samples = new Map<string, number>();
    const record = (label: string, value: number) => {
      if (!samples.has(label)) samples.set(label, value);
    };

    for (let i = 0; i < 60 * 9 && seq.isActive(); i++) {
      seq.update(dt);
      const pilot = seq.getPilotPosition();
      const jet = seq.getJetPosition();
      cam.updateTimeline(dt, seq.getElapsed(), pilot, jet);
      const camPos = cam.computeTarget(dummy).position;
      const rawDist = Math.hypot(jet.x - camPos.x, jet.y - camPos.y, jet.z - camPos.z);
      smoothDist =
        smoothDist === null ? rawDist : smoothDist + (rawDist - smoothDist) * Math.min(1, dt * 3);
      const gainScale = rescueGainScale(
        seq.getElapsed(),
        RESCUE_TIMELINE.CLOSING_END,
        RESCUE_TIMELINE.TOTAL
      );
      const volume = rescueEffectiveVolume(smoothDist, gainScale);
      record('parachute', volume);
      if (seq.getPhase() === 'boarding') record('boarding', volume);
      if (seq.getPhase() === 'departure' && seq.getElapsed() > 7.7) record('lateDeparture', volume);
    }

    const parachute = samples.get('parachute') ?? 0;
    const boarding = samples.get('boarding') ?? 0;
    const lateDeparture = samples.get('lateDeparture') ?? 1;
    // Audible (never silent) while the pilot is still under the parachute...
    expect(parachute).toBeGreaterThanOrEqual(0.18);
    // ...swells as the jet closes in for pickup...
    expect(boarding).toBeGreaterThan(parachute);
    // ...and clearly recedes once the jet departs with the pilot.
    expect(lateDeparture).toBeLessThan(boarding * 0.45);
  });
});
