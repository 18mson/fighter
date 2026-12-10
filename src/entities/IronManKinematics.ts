import { clamp } from '../utils/MathUtils';

/**
 * Pure two-link limb kinematics for the Iron Man boss, in the model body frame
 * (X = right, F = forward/head direction in flight, Z = up/back side).
 * Shared by the renderer (rig FK) and the simulation (aim solving + muzzle
 * positions) so hands, flames, and projectiles always agree.
 */

export interface LimbVec {
  x: number;
  f: number;
  z: number;
}

export const UPPER_ARM_LENGTH = 11;
export const FOREARM_LENGTH = 11.4;
export const THIGH_LENGTH = 8.6;
export const SHIN_LENGTH = 10.4;
export const SHOULDER_POS = { x: 9.8, f: 7.6, z: 0 } as const;
export const HIP_POS = { x: 3.1, f: -11, z: 0.2 } as const;

export interface ArmJointAngles {
  /** Shoulder pitch: rotation about X (0 = along +F, positive raises toward +Z). */
  pitch: number;
  /** Shoulder abduction: rotation about Z toward the body's side (0 = in the sagittal plane). */
  abduct: number;
  /** Elbow bend added to the shoulder pitch for the forearm. */
  elbow: number;
}

export interface LegJointAngles {
  /** Hip swing added to the straight-back rest direction (positive swings toward the belly side). */
  hipPitch: number;
  hipAbduct: number;
  /** Knee flexion subtracted from the thigh pitch for the shin. */
  knee: number;
}

/**
 * Unit direction of a segment built along +F after abduction (about Z) then
 * pitch (about X) — the same order SpriteStack applies to part voxels.
 */
export function dirFromPitchAbduct(pitch: number, abduct: number, side: -1 | 1): LimbVec {
  const ca = Math.cos(abduct);
  return {
    x: side * Math.sin(abduct),
    f: ca * Math.cos(pitch),
    z: ca * Math.sin(pitch),
  };
}

export function armChain(
  shoulder: LimbVec,
  side: -1 | 1,
  pitch: number,
  abduct: number,
  elbow: number
): { elbow: LimbVec; hand: LimbVec } {
  const upper = dirFromPitchAbduct(pitch, abduct, side);
  const elbowPos: LimbVec = {
    x: shoulder.x + upper.x * UPPER_ARM_LENGTH,
    f: shoulder.f + upper.f * UPPER_ARM_LENGTH,
    z: shoulder.z + upper.z * UPPER_ARM_LENGTH,
  };
  const fore = dirFromPitchAbduct(pitch + elbow, abduct, side);
  const hand: LimbVec = {
    x: elbowPos.x + fore.x * FOREARM_LENGTH,
    f: elbowPos.f + fore.f * FOREARM_LENGTH,
    z: elbowPos.z + fore.z * FOREARM_LENGTH,
  };
  return { elbow: elbowPos, hand };
}

export function legChain(
  hip: LimbVec,
  side: -1 | 1,
  hipPitch: number,
  hipAbduct: number,
  knee: number
): { knee: LimbVec; foot: LimbVec } {
  const thighPitch = Math.PI + hipPitch;
  const thighDir = dirFromPitchAbduct(thighPitch, hipAbduct, side);
  const kneePos: LimbVec = {
    x: hip.x + thighDir.x * THIGH_LENGTH,
    f: hip.f + thighDir.f * THIGH_LENGTH,
    z: hip.z + thighDir.z * THIGH_LENGTH,
  };
  const shinDir = dirFromPitchAbduct(thighPitch - knee, hipAbduct, side);
  const foot: LimbVec = {
    x: kneePos.x + shinDir.x * SHIN_LENGTH,
    f: kneePos.f + shinDir.f * SHIN_LENGTH,
    z: kneePos.z + shinDir.z * SHIN_LENGTH,
  };
  return { knee: kneePos, foot };
}

/**
 * Two-link aim solution for one arm: finds shoulder pitch/abduction and elbow
 * bend so the hand lands on the target (clamped to reach). The elbow bends
 * forearm-up relative to the upper arm (elbow below the shoulder→target line).
 */
export function solveArmAim(
  shoulder: LimbVec,
  target: LimbVec,
  side: -1 | 1
): ArmJointAngles {
  const rx = target.x - shoulder.x;
  const rf = target.f - shoulder.f;
  const rz = target.z - shoulder.z;
  const dist = Math.hypot(rx, rf, rz) || 1;
  const reach = Math.min(dist, UPPER_ARM_LENGTH + FOREARM_LENGTH - 0.05);
  const abduct = clamp(Math.asin(clamp((side * rx) / dist, -1, 1)), -1.25, 1.25);
  const phi = Math.atan2(rz, rf);
  const cosInterior = clamp(
    (UPPER_ARM_LENGTH ** 2 + FOREARM_LENGTH ** 2 - reach ** 2) /
      (2 * UPPER_ARM_LENGTH * FOREARM_LENGTH),
    -1,
    1
  );
  const elbow = Math.PI - Math.acos(cosInterior);
  const cosBeta = clamp(
    (UPPER_ARM_LENGTH ** 2 + reach ** 2 - FOREARM_LENGTH ** 2) /
      (2 * UPPER_ARM_LENGTH * Math.max(0.01, reach)),
    -1,
    1
  );
  const beta = Math.acos(cosBeta);
  return { pitch: phi - beta, abduct, elbow };
}

function rotateRoll(v: LimbVec, roll: number): LimbVec {
  const c = Math.cos(roll);
  const s = Math.sin(roll);
  return { x: v.x * c + v.z * s, f: v.f, z: -v.x * s + v.z * c };
}

function rotatePitch(v: LimbVec, pitch: number): LimbVec {
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  return { x: v.x, f: v.f * c - v.z * s, z: v.f * s + v.z * c };
}

function rotateYaw(v: LimbVec, yaw: number): LimbVec {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: v.x * c + v.f * s, f: -v.x * s + v.f * c, z: v.z };
}

/** Model body-frame vector → world (same rotation order as SpriteStack). */
export function bodyVecToWorld(
  v: LimbVec,
  yaw: number,
  pitch: number,
  roll: number
): { x: number; y: number; z: number } {
  const afterYaw = rotateYaw(rotatePitch(rotateRoll(v, roll), pitch), yaw);
  return { x: afterYaw.x, y: afterYaw.f, z: afterYaw.z };
}

/** World vector → model body frame (inverse of bodyVecToWorld). */
export function worldVecToBody(
  v: { x: number; y: number; z: number },
  yaw: number,
  pitch: number,
  roll: number
): LimbVec {
  const unyawed = rotateYaw({ x: v.x, f: v.y, z: v.z }, -yaw);
  const unpitched = rotatePitch(unyawed, -pitch);
  return rotateRoll(unpitched, -roll);
}
