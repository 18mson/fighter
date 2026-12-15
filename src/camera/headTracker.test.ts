import { describe, expect, it } from 'vitest';
import { OneEuroFilter, applyHeadTracking, detectFaceInRgba, ZERO_HEAD_POSE } from './HeadTracker';
import type { CameraState } from '../types';
import { worldToCameraSpace } from '../engine/Projection';

const cam: CameraState = { position: { x: 10, y: 20, z: 30 }, yaw: 0.6, pitch: -0.2, roll: 0.1, focalLength: 200 };

describe('head tracking', () => {
  it('one-euro filter passes the first sample and converges', () => {
    const f = new OneEuroFilter();
    expect(f.filter(1, 0)).toBe(1);
    let v = 1;
    for (let i = 1; i < 60; i++) v = f.filter(0, i * 16);
    expect(Math.abs(v)).toBeLessThan(0.1);
  });

  it('is a no-op with zero confidence and moves the camera otherwise', () => {
    expect(applyHeadTracking(cam, ZERO_HEAD_POSE, 1, 'chase')).toBe(cam);
    const moved = applyHeadTracking(cam, { ...ZERO_HEAD_POSE, x: 1, confidence: 1 }, 1, 'cockpit');
    expect(moved.position.x).not.toBe(cam.position.x);
  });

  it('keeps the focus point centered while the eye moves (window-box)', () => {
    const base: CameraState = { position: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, roll: 0, focalLength: 200 };
    const moved = applyHeadTracking(base, { ...ZERO_HEAD_POSE, x: 1, y: 0.5, confidence: 1 }, 1, 'chase');
    expect(moved.position.x).toBeGreaterThan(0);
    const focus = { x: 0, y: 150, z: 0 };
    const c = worldToCameraSpace(focus, moved);
    expect(Math.abs(c.x)).toBeLessThan(1e-6);
    expect(Math.abs(c.z)).toBeLessThan(1e-6);
  });

  it('detects a skin-colored blob', () => {
    const w = 96;
    const h = 72;
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const inFace = Math.hypot(x - 60, y - 30) < 14;
        px[i] = inFace ? 224 : 20;
        px[i + 1] = inFace ? 172 : 30;
        px[i + 2] = inFace ? 150 : 90;
        px[i + 3] = 255;
      }
    }
    const det = detectFaceInRgba(px, w, h, null);
    expect(det).not.toBeNull();
    expect(det!.cx).toBeCloseTo(60 / w, 1);
    expect(det!.cy).toBeCloseTo(30 / h, 1);
  });
});
