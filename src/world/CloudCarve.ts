import type { Vector3 } from '../types';

/**
 * A point on an aircraft's body that cuts the cloud volume (body frame: right / up / forward, world units).
 * A profile of several samples makes the eroded groove follow the airframe: body channel + wing grooves that tilt when banking.
 */
export interface CarveSample {
  right: number;
  up: number;
  fwd: number;
  radius: number;
}

/**
 * Jet fighter (~29 unit wingspan; contact deliberately wider than the airframe
 * so the tunnel reads clearly as the jet passes): nose, body, plus a wing
 * sample each side past the tips.
 */
export const JET_CARVE_PROFILE: readonly CarveSample[] = [
  { right: 0, up: 0, fwd: 10, radius: 11 },
  { right: 0, up: 0, fwd: 0, radius: 15 },
  { right: -17, up: 0, fwd: -1, radius: 9 },
  { right: 17, up: 0, fwd: -1, radius: 9 },
];

/**
 * Mech Trooper humanoid (~27 units long, fists ~21 units apart): a wide body
 * channel from head to hips plus hand and foot samples, all inflated past the
 * hull so the cloud visibly parts around the whole figure.
 */
export const MECH_CARVE_PROFILE: readonly CarveSample[] = [
  { right: 0, up: 1, fwd: 10, radius: 13 },
  { right: 0, up: 0, fwd: 1, radius: 18 },
  { right: 0, up: 0, fwd: -8, radius: 15 },
  { right: -11, up: -2, fwd: -2, radius: 10 },
  { right: 11, up: -2, fwd: -2, radius: 10 },
  { right: -3, up: -1, fwd: -15, radius: 10 },
  { right: 3, up: -1, fwd: -15, radius: 10 },
];

/** Level-7 Carrier boss (~120 unit span): wide tunnel, inner nacelle tunnels, long wing slits. */
export const CARRIER_CARVE_PROFILE: readonly CarveSample[] = [
  { right: 0, up: 0, fwd: 0, radius: 32 },
  { right: -30, up: 0, fwd: -4, radius: 18 },
  { right: 30, up: 0, fwd: -4, radius: 18 },
  { right: -54, up: -1, fwd: -8, radius: 13 },
  { right: 54, up: -1, fwd: -8, radius: 13 },
  { right: 0, up: 11, fwd: -26, radius: 11 },
];

export interface CarvePose {
  position: Vector3;
  yaw: number;
  pitch: number;
  roll: number;
}

/**
 * Resolves a profile into world-space sample positions for an aircraft pose.
 * Forward = (sin yaw cos p, cos yaw cos p, sin p); right = (cos yaw, -sin yaw, 0); roll rotates right/up about forward.
 */
export function forEachCarveSample(
  pose: CarvePose,
  profile: readonly CarveSample[],
  cb: (index: number, x: number, y: number, z: number, radius: number) => void
): void {
  const sy = Math.sin(pose.yaw);
  const cy = Math.cos(pose.yaw);
  const sp = Math.sin(pose.pitch);
  const cp = Math.cos(pose.pitch);
  const sr = Math.sin(pose.roll);
  const cr = Math.cos(pose.roll);
  // forward, right, up (pre-roll)
  const fx = sy * cp;
  const fy = cy * cp;
  const fz = sp;
  const rx = cy;
  const ry = -sy;
  const ux = -sy * sp;
  const uy = -cy * sp;
  const uz = cp;
  // roll about forward
  const r2x = rx * cr + ux * sr;
  const r2y = ry * cr + uy * sr;
  const r2z = uz * sr;
  const u2x = -rx * sr + ux * cr;
  const u2y = -ry * sr + uy * cr;
  const u2z = uz * cr;
  for (let i = 0; i < profile.length; i++) {
    const s = profile[i];
    cb(
      i,
      pose.position.x + r2x * s.right + u2x * s.up + fx * s.fwd,
      pose.position.y + r2y * s.right + u2y * s.up + fy * s.fwd,
      pose.position.z + r2z * s.right + u2z * s.up + fz * s.fwd,
      s.radius
    );
  }
}
