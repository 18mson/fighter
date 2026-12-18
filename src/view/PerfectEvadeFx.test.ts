import { describe, expect, it } from 'vitest';
import { PerfectEvadeFx } from './PerfectEvadeFx';

describe('PerfectEvadeFx', () => {
  it('ramps punch up in 0.05s and decays flash, punch, and speedLines over wall-clock time', () => {
    const fx = new PerfectEvadeFx();
    fx.trigger(1, -1);
    expect(fx.flash).toBe(1);
    expect(fx.speedLines).toBe(1);

    fx.update(0.05);
    expect(fx.punch).toBeCloseTo(1, 4);
    expect(fx.tilt).toBeCloseTo(-0.05, 4);

    fx.update(0.25); // t = 0.30 -> flash is 0, punch & speedLines still decaying
    expect(fx.flash).toBe(0);
    expect(fx.punch).toBeGreaterThan(0);
    expect(fx.speedLines).toBeGreaterThan(0);

    fx.update(0.5); // t = 0.80 -> all finished
    expect(fx.punch).toBe(0);
    expect(fx.speedLines).toBe(0);
    expect(fx.tilt).toBe(0);
  });

  it('scales intensity +15% per chain up to chain 3 and tracks counterRemaining', () => {
    const fx = new PerfectEvadeFx();
    fx.counterRemaining = 2.0;
    fx.trigger(5, 1); // clamped to chain 3 -> scale 1.3
    fx.update(0.05);
    expect(fx.punch).toBe(1); // capped at 1
    expect(fx.counterRemaining).toBeCloseTo(1.95, 5);

    fx.reset();
    expect(fx.punch).toBe(0);
    expect(fx.flash).toBe(0);
    expect(fx.speedLines).toBe(0);
    expect(fx.counterRemaining).toBe(0);
  });
});
