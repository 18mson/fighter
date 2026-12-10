import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameLoop } from './GameLoop';

interface Harness {
  loop: GameLoop;
  updates: number[];
  renders: () => number;
  frames: (count: number, frameMs: number) => void;
}

function makeHarness(getScale: () => number): Harness {
  const updates: number[] = [];
  let renderCount = 0;
  let rafCb: ((timestamp: number) => void) | null = null;
  vi.stubGlobal('requestAnimationFrame', (cb: (timestamp: number) => void) => {
    rafCb = cb;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);

  const loop = new GameLoop(
    (dt) => updates.push(dt),
    () => {
      renderCount += 1;
    }
  );
  loop.setTimeScaleProvider(getScale);
  loop.start();
  let now = performance.now() + 1;

  const frames = (count: number, frameMs: number): void => {
    for (let i = 0; i < count; i++) {
      now += frameMs;
      const cb = rafCb;
      rafCb = null;
      if (!cb) throw new Error('GameLoop did not request the next frame');
      cb(now);
    }
  };

  return { loop, updates, renders: () => renderCount, frames };
}

describe('GameLoop slow-motion stepping', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('at scale 1 steps once per 60Hz frame at the fixed dt', () => {
    const h = makeHarness(() => 1);
    h.frames(10, 1000 / 60);
    expect(h.updates).toHaveLength(10);
    for (const dt of h.updates) expect(dt).toBeCloseTo(1 / 60, 6);
    expect(h.renders()).toBe(10);
    h.loop.stop();
  });

  it('at 0.25x still updates every 60Hz frame, with quarter-size steps', () => {
    const h = makeHarness(() => 0.25);
    h.frames(20, 1000 / 60);
    // The old behavior starved the sim (~5 steps); sub-stepping keeps motion smooth.
    expect(h.updates.length).toBeGreaterThanOrEqual(18);
    for (const dt of h.updates) expect(dt).toBeCloseTo(1 / 240, 6);
    expect(h.renders()).toBe(20);
    h.loop.stop();
  });

  it('at 0.25x on a 120Hz display steps every other frame at 60 steps/s', () => {
    const h = makeHarness(() => 0.25);
    h.frames(40, 1000 / 120);
    expect(h.updates.length).toBeGreaterThanOrEqual(18);
    expect(h.updates.length).toBeLessThanOrEqual(22);
    for (const dt of h.updates) expect(dt).toBeCloseTo(1 / 240, 6);
    expect(h.renders()).toBe(40);
    h.loop.stop();
  });

  it('recovers to full-size steps when the scale returns to 1', () => {
    let scale = 0.25;
    const h = makeHarness(() => scale);
    h.frames(10, 1000 / 60);
    scale = 1;
    h.frames(5, 1000 / 60);
    const tail = h.updates.slice(-5);
    for (const dt of tail) expect(dt).toBeCloseTo(1 / 60, 6);
    h.loop.stop();
  });
});
