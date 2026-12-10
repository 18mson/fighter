import { describe, expect, it } from 'vitest';
import { spriteElevation } from './SpriteStack';

describe('spriteElevation (signed view angle)', () => {
  it('overhead camera (looking down) stays a from-above view', () => {
    expect(spriteElevation(-1.28)).toBeCloseTo(1.28, 6);
  });

  it('chase camera (slight down-tilt) is a shallow from-above view', () => {
    expect(spriteElevation(-0.14)).toBeCloseTo(0.14, 6);
  });

  it('level camera is a pure side view', () => {
    expect(spriteElevation(0)).toBe(0);
  });

  it('looking up (from below) yields negative elevation so the belly shows', () => {
    expect(spriteElevation(0.5)).toBeCloseTo(-0.5, 6);
    expect(spriteElevation(0.68)).toBeLessThan(0);
  });

  it('clamps to the supported range', () => {
    expect(spriteElevation(-3)).toBe(1.5);
    expect(spriteElevation(3)).toBe(-1.5);
  });
});
