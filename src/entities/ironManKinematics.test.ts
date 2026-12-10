import { describe, expect, it } from 'vitest';
import {
  armChain,
  bodyVecToWorld,
  dirFromPitchAbduct,
  FOREARM_LENGTH,
  legChain,
  SHOULDER_POS,
  solveArmAim,
  UPPER_ARM_LENGTH,
  worldVecToBody,
  type LimbVec,
} from './IronManKinematics';
import { IM_JOINTS } from '../sprites/IronManSprite';

function angleBetween(a: LimbVec, b: LimbVec): number {
  const la = Math.hypot(a.x, a.f, a.z);
  const lb = Math.hypot(b.x, b.f, b.z);
  const dot = (a.x * b.x + a.f * b.f + a.z * b.z) / (la * lb);
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

describe('dirFromPitchAbduct', () => {
  it('points along +F at rest, +Z when pitched 90°, and sideways when abducted 90°', () => {
    expect(dirFromPitchAbduct(0, 0, 1)).toEqual({ x: 0, f: 1, z: 0 });
    const up = dirFromPitchAbduct(Math.PI / 2, 0, 1);
    expect(up.z).toBeCloseTo(1, 6);
    expect(up.f).toBeCloseTo(0, 6);
    const side = dirFromPitchAbduct(0, Math.PI / 2, 1);
    expect(side.x).toBeCloseTo(1, 6);
    const sideL = dirFromPitchAbduct(0, Math.PI / 2, -1);
    expect(sideL.x).toBeCloseTo(-1, 6);
  });
});

describe('armChain / legChain', () => {
  it('straight arm reaches shoulder + full length along +F', () => {
    const shoulder: LimbVec = { x: SHOULDER_POS.x, f: SHOULDER_POS.f, z: SHOULDER_POS.z };
    const { elbow, hand } = armChain(shoulder, 1, 0, 0, 0);
    expect(elbow.f).toBeCloseTo(shoulder.f + UPPER_ARM_LENGTH, 6);
    expect(hand.f).toBeCloseTo(shoulder.f + UPPER_ARM_LENGTH + FOREARM_LENGTH, 6);
    expect(hand.x).toBeCloseTo(shoulder.x, 6);
  });

  it('straight leg reaches back along -F to the old boot position', () => {
    const hip: LimbVec = { x: 3.1, f: -11, z: 0.2 };
    const { knee, foot } = legChain(hip, 1, 0, 0, 0);
    expect(knee.f).toBeCloseTo(-19.6, 6);
    expect(foot.f).toBeCloseTo(-30, 6);
    expect(foot.z).toBeCloseTo(0.2, 6);
  });

  it('segment lengths in IM_JOINTS match the kinematics constants', () => {
    expect(IM_JOINTS.upperArmLength).toBe(UPPER_ARM_LENGTH);
    expect(IM_JOINTS.forearmLength).toBe(FOREARM_LENGTH);
    expect(IM_JOINTS.hipF).toBe(-11);
  });
});

describe('solveArmAim', () => {
  const shoulder: LimbVec = { x: SHOULDER_POS.x, f: SHOULDER_POS.f, z: SHOULDER_POS.z };

  it('target straight ahead: zero abduction, near-zero bend, hand reaches full length', () => {
    const target: LimbVec = { x: shoulder.x, f: shoulder.f + 100, z: shoulder.z };
    const j = solveArmAim(shoulder, target, 1);
    expect(j.abduct).toBeCloseTo(0, 6);
    // Reach is clamped just short of full extension, so a small elbow bend
    // and shoulder offset remain; the hand still lands on the target line.
    expect(Math.abs(j.pitch)).toBeLessThan(0.1);
    expect(j.elbow).toBeLessThan(0.2);
    const { hand } = armChain(shoulder, 1, j.pitch, j.abduct, j.elbow);
    expect(hand.f).toBeCloseTo(shoulder.f + UPPER_ARM_LENGTH + FOREARM_LENGTH - 0.05, 3);
  });

  it('points the hand at elevated and diagonal targets within tolerance', () => {
    const targets: LimbVec[] = [
      { x: shoulder.x, f: shoulder.f + 60, z: shoulder.z + 40 },
      { x: shoulder.x + 25, f: shoulder.f + 55, z: shoulder.z - 10 },
      { x: shoulder.x - 20, f: shoulder.f + 45, z: shoulder.z + 15 },
    ];
    for (const target of targets) {
      const j = solveArmAim(shoulder, target, 1);
      const { hand } = armChain(shoulder, 1, j.pitch, j.abduct, j.elbow);
      const handRel = { x: hand.x - shoulder.x, f: hand.f - shoulder.f, z: hand.z - shoulder.z };
      const targetRel = { x: target.x - shoulder.x, f: target.f - shoulder.f, z: target.z - shoulder.z };
      expect(angleBetween(handRel, targetRel)).toBeLessThan(0.12);
      expect(Math.hypot(handRel.x, handRel.f, handRel.z)).toBeLessThanOrEqual(
        UPPER_ARM_LENGTH + FOREARM_LENGTH + 1e-6
      );
    }
  });
});

describe('body/world rotation round-trip', () => {
  it('worldVecToBody(bodyVecToWorld(v)) returns v', () => {
    const v: LimbVec = { x: 3, f: 20, z: -7 };
    for (const [yaw, pitch, roll] of [
      [0, 0, 0],
      [0.7, -0.3, 0.2],
      [Math.PI, 0.5, -0.4],
    ] as const) {
      const world = bodyVecToWorld(v, yaw, pitch, roll);
      const back = worldVecToBody(world, yaw, pitch, roll);
      expect(back.x).toBeCloseTo(v.x, 9);
      expect(back.f).toBeCloseTo(v.f, 9);
      expect(back.z).toBeCloseTo(v.z, 9);
    }
  });
});
