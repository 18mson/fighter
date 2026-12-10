import { describe, expect, it } from 'vitest';
import { BossCinematicCamera } from './BossCinematicCamera';
import { createInitialAircraftState } from '../entities/AircraftPhysics';

describe('BossCinematicCamera', () => {
  const dummy = createInitialAircraftState();

  it('frames the boss close at entrance start and hands back to chase at the end', () => {
    const rig = new BossCinematicCamera();
    const boss = { x: 0, y: 750, z: 150 };
    const player = { x: 0, y: 0, z: 120 };

    rig.updateTimeline(0, boss, player, 0);
    const start = rig.computeTarget(dummy);
    const startDist = Math.hypot(
      start.position.x - boss.x,
      start.position.y - boss.y,
      start.position.z - boss.z
    );
    expect(startDist).toBeLessThan(120);
    expect(Number.isFinite(start.yaw)).toBe(true);
    expect(Number.isFinite(start.pitch)).toBe(true);

    rig.updateTimeline(1, boss, player, 0);
    const end = rig.computeTarget(dummy);
    // Ends at the standard chase offset behind the player.
    expect(end.position.y).toBeCloseTo(player.y - 72, 0);
    expect(end.position.z).toBeGreaterThanOrEqual(player.z);
  });

  it('stays finite and above the floor for mid-entrance progress', () => {
    const rig = new BossCinematicCamera();
    rig.updateTimeline(0.5, { x: 300, y: 900, z: 160 }, { x: 200, y: 300, z: 100 }, 1.2);
    const mid = rig.computeTarget(dummy);
    expect(mid.position.z).toBeGreaterThanOrEqual(16);
    expect(Number.isFinite(mid.yaw)).toBe(true);
    expect(Number.isFinite(mid.pitch)).toBe(true);
    expect(mid.focalLength).toBeGreaterThan(200);
  });
});
