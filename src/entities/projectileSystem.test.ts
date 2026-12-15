import { describe, expect, it } from 'vitest';
import { ProjectileSystem } from './ProjectileSystem';
import type { Vector3 } from '../types';

const ORIGIN: Vector3 = { x: 0, y: 0, z: 100 };
const TARGET: Vector3 = { x: 0, y: 500, z: 100 };

function activeVelocities(ps: ProjectileSystem): Vector3[] {
  return ps
    .getActiveProjectiles()
    .filter((p) => p.active)
    .map((p) => ({ ...p.velocity }));
}

function yawOf(v: Vector3): number {
  return Math.atan2(v.y, v.x);
}

describe('ProjectileSystem.fireEnemyBolt options (Fase 0)', () => {
  it('default is the legacy single aimed bolt at full speed', () => {
    const ps = new ProjectileSystem();
    ps.fireEnemyBolt(ORIGIN, TARGET);
    const bolts = activeVelocities(ps);
    expect(bolts).toHaveLength(1);
    expect(Math.hypot(bolts[0].x, bolts[0].y, bolts[0].z)).toBeCloseTo(460, 6);
    expect(yawOf(bolts[0])).toBeCloseTo(Math.PI / 2, 6); // straight ahead (+Y)
  });

  it('fanYawOffsetsRad spawns one bolt per offset around the aim direction', () => {
    const ps = new ProjectileSystem();
    ps.fireEnemyBolt(ORIGIN, TARGET, 460, { fanYawOffsetsRad: [-0.1, 0, 0.1] });
    const bolts = activeVelocities(ps);
    expect(bolts).toHaveLength(3);
    const yaws = bolts.map(yawOf).sort((a, b) => a - b);
    expect(yaws[0]).toBeCloseTo(Math.PI / 2 - 0.1, 6);
    expect(yaws[1]).toBeCloseTo(Math.PI / 2, 6);
    expect(yaws[2]).toBeCloseTo(Math.PI / 2 + 0.1, 6);
    for (const b of bolts) {
      expect(Math.hypot(b.x, b.y, b.z)).toBeCloseTo(460, 6);
      expect(b.z).toBeCloseTo(0, 6);
    }
  });

  it('aimPoint redirects the bolt and jitterRad rotates it deterministically', () => {
    const ps = new ProjectileSystem();
    const lead: Vector3 = { x: 250, y: 500, z: 100 };
    ps.fireEnemyBolt(ORIGIN, TARGET, 460, { aimPoint: lead });
    const [bolt] = activeVelocities(ps);
    expect(yawOf(bolt)).toBeCloseTo(Math.atan2(500, 250), 6);

    const ps2 = new ProjectileSystem();
    ps2.fireEnemyBolt(ORIGIN, TARGET, 460, { jitterRad: 0.05 });
    const [jittered] = activeVelocities(ps2);
    expect(yawOf(jittered)).toBeCloseTo(Math.PI / 2 + 0.05, 6);
  });
});
