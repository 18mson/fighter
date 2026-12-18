import { describe, expect, it } from 'vitest';
import { LowHpFeedback, lowHpTarget } from './LowHpFeedback';

describe('lowHpTarget', () => {
  it('is off above 35% and full at or below 12%', () => {
    expect(lowHpTarget(100, 100)).toBe(0);
    expect(lowHpTarget(35, 100)).toBe(0);
    expect(lowHpTarget(12, 100)).toBe(1);
    expect(lowHpTarget(1, 100)).toBe(1);
  });

  it('ramps linearly in between and is 0 when dead', () => {
    expect(lowHpTarget(23.5, 100)).toBeCloseTo(0.5, 5);
    expect(lowHpTarget(0, 100)).toBe(0);
  });

  it('scales with max health (e.g. mech hull)', () => {
    expect(lowHpTarget(14, 140)).toBeCloseTo(lowHpTarget(10, 100), 5);
  });
});

describe('LowHpFeedback', () => {
  function run(fb: LowHpFeedback, seconds: number, hp: number, alive = true) {
    let beats = 0;
    let relieved = 0;
    const dt = 1 / 60;
    for (let t = 0; t < seconds; t += dt) {
      fb.update(dt, hp, 100, alive);
      if (fb.beatTrigger) beats++;
      if (fb.relieved) relieved++;
    }
    return { beats, relieved };
  }

  it('stays silent at healthy hull', () => {
    const fb = new LowHpFeedback();
    const r = run(fb, 3, 90);
    expect(r.beats).toBe(0);
    expect(fb.intensity).toBe(0);
  });

  it('beats faster as hull gets lower', () => {
    const mild = new LowHpFeedback();
    const critical = new LowHpFeedback();
    const a = run(mild, 6, 30);
    const b = run(critical, 6, 5);
    expect(b.beats).toBeGreaterThan(a.beats);
    expect(critical.intensity).toBeCloseTo(1, 2);
  });

  it('signals relief once when hull recovers', () => {
    const fb = new LowHpFeedback();
    run(fb, 2, 8);
    const r = run(fb, 4, 80);
    expect(r.relieved).toBe(1);
    expect(fb.intensity).toBe(0);
  });

  it('fades without beating or relief when the pilot dies', () => {
    const fb = new LowHpFeedback();
    run(fb, 2, 8);
    const r = run(fb, 2, 0, false);
    expect(r.beats).toBe(0);
    expect(r.relieved).toBe(0);
    expect(fb.intensity).toBe(0);
  });

  it('reset clears everything', () => {
    const fb = new LowHpFeedback();
    run(fb, 2, 8);
    fb.reset();
    expect(fb.intensity).toBe(0);
    expect(fb.pulse).toBe(0);
  });
});
