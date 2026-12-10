import { describe, expect, it } from 'vitest';
import { ParticleSystem, TRACER_SPEED } from './ParticleSystem';
import { createInitialAircraftState } from '../entities/AircraftPhysics';
import type { CameraState, RenderableItem } from '../types';

const CAMERA: CameraState = {
  position: { x: 0, y: -160, z: 150 },
  yaw: 0,
  pitch: -0.12,
  roll: 0,
  focalLength: 204,
};

function collect(system: ParticleSystem): RenderableItem[] {
  const out: RenderableItem[] = [];
  system.collectRenderables(CAMERA, out, 384, 216);
  return out;
}

describe('wingman tracers', () => {
  it('streaks from muzzle to target and bursts on arrival', () => {
    const system = new ParticleSystem();
    const state = createInitialAircraftState();
    const from = { x: -20, y: 0, z: 100 };
    const to = { x: 160, y: 220, z: 105 };
    system.fireTracer(from, to, 8);

    // Mid-flight: the tracer streak itself is renderable.
    system.update(state, 0.1, 0);
    expect(collect(system).length).toBeGreaterThan(0);

    // Travel time at TRACER_SPEED from muzzle to target.
    const dist = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    const travel = dist / TRACER_SPEED;
    system.update(state, travel, 0);
    // Impact sparks were scheduled for arrival and are now alive.
    expect(collect(system).length).toBeGreaterThan(0);

    // Everything settles: tracer gone, sparks expired.
    system.update(state, 1, 0);
    expect(collect(system)).toHaveLength(0);
  });

  it('ignores a zero-length shot gracefully', () => {
    const system = new ParticleSystem();
    const state = createInitialAircraftState();
    system.fireTracer({ x: 0, y: 0, z: 100 }, { x: 0, y: 0, z: 100 });
    system.update(state, 0.2, 0);
    system.update(state, 1, 0);
    expect(collect(system)).toHaveLength(0);
  });
});
