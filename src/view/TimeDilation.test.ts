import { describe, expect, it } from 'vitest';
import {
  DILATION_HOLD_END_SEC,
  DILATION_MIN_SCALE,
  DILATION_TOTAL_SEC,
  TimeDilation,
  dilationEnvelope,
} from './TimeDilation';

describe('dilationEnvelope', () => {
  it('starts and ends at 1', () => {
    expect(dilationEnvelope(-1)).toBe(1);
    expect(dilationEnvelope(0)).toBe(1);
    expect(dilationEnvelope(DILATION_TOTAL_SEC)).toBe(1);
    expect(dilationEnvelope(DILATION_TOTAL_SEC + 5)).toBe(1);
  });

  it('attacks quickly, holds at the minimum, then releases smoothly', () => {
    expect(dilationEnvelope(0.03)).toBeGreaterThan(DILATION_MIN_SCALE);
    expect(dilationEnvelope(0.03)).toBeLessThan(1);
    expect(dilationEnvelope(0.2)).toBe(DILATION_MIN_SCALE);
    expect(dilationEnvelope(DILATION_HOLD_END_SEC - 0.01)).toBe(DILATION_MIN_SCALE);

    let prev = DILATION_MIN_SCALE;
    for (let t = DILATION_HOLD_END_SEC; t < DILATION_TOTAL_SEC; t += 0.02) {
      const scale = dilationEnvelope(t);
      expect(scale).toBeGreaterThanOrEqual(prev);
      expect(scale).toBeLessThan(1);
      prev = scale;
    }
  });
});

describe('TimeDilation', () => {
  it('does not stack while a pulse is running', () => {
    const dilation = new TimeDilation();
    expect(dilation.trigger(1000)).toBe(true);
    expect(dilation.trigger(1100)).toBe(false);
    expect(dilation.getScale(1200)).toBe(DILATION_MIN_SCALE);
  });

  it('returns to 1 after the pulse and can trigger again', () => {
    const dilation = new TimeDilation();
    dilation.trigger(0);
    const endMs = DILATION_TOTAL_SEC * 1000;
    expect(dilation.getScale(endMs)).toBe(1);
    expect(dilation.isActive(endMs)).toBe(false);
    expect(dilation.trigger(endMs + 16)).toBe(true);
  });

  it('cancel ends the pulse immediately', () => {
    const dilation = new TimeDilation();
    dilation.trigger(0);
    dilation.cancel();
    expect(dilation.getScale(100)).toBe(1);
    expect(dilation.isActive(100)).toBe(false);
  });
});
