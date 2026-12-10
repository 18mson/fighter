import type { Vector3 } from '../types';
import { clamp, expLerp, expLerpAngle, expLerpVec3, wrapAngle } from '../utils/MathUtils';
import { NO_ID, type EntityId } from './ids';

/** A drone escort owned by a single player. Plain JSON-able sim state (see Snapshot). */
export interface WingmanDroneState {
  position: Vector3;
  /** Facing of the drone model, smoothed in the sim so every peer agrees. */
  yaw: number;
  pitch: number;
  /** Orbit angle relative to the owner's yaw. Advances every tick, engaged or not. */
  orbitAngle: number;
  orbitRadius: number;
  /** rad/s added to orbitAngle while idle. Both drones share the sign so their phase offset holds. */
  orbitSpeed: number;
  /** Currently engaged enemy id, or NO_ID (-1) while patrolling. */
  targetId: EntityId;
  retargetTimer: number;
  shotTimer: number;
  interceptTimer: number;
}

export interface WingmanTargetCandidate {
  id: EntityId;
  position: Vector3;
  alive: boolean;
}

export const WINGMAN_DETECT_RANGE = 700;
export const WINGMAN_WEAPON_RANGE = 560;
export const WINGMAN_INTERCEPT_RANGE = 420;
export const WINGMAN_DAMAGE = 8;
export const WINGMAN_SHOT_COOLDOWN = 1.2;
export const WINGMAN_INTERCEPT_COOLDOWN = 2.4;

const RETARGET_INTERVAL = 0.25;
/** Keep the current target out to this multiple of the detect range (anti-flicker hysteresis). */
const KEEP_RANGE_MUL = 1.25;
/** Switch targets only when the new one is closer than this fraction of the current distance. */
const SWITCH_RATIO = 0.8;
const ORBIT_RADII = [24, 38];
const ORBIT_SPEED = 0.6;
const FOLLOW_SPEED = 8;
const SNAP_DISTANCE = 120;
const ENGAGE_ORBIT_BLEND = 3;
const ENGAGE_SPIN_MUL = 0.15;
const FACE_SPEED = 7;
const PATROL_FACE_SPEED = 4;

function distSq(a: Vector3, b: Vector3): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  return dx * dx + dy * dy + dz * dz;
}

/** World-space point of `drone`'s current orbit slot around the owner. */
export function desiredOrbitPosition(
  ownerPosition: Vector3,
  ownerYaw: number,
  drone: WingmanDroneState,
  index: number,
  time: number
): Vector3 {
  const sinYaw = Math.sin(ownerYaw);
  const cosYaw = Math.cos(ownerYaw);
  // Local frame: forward = (sinYaw, cosYaw), right = (cosYaw, -sinYaw), matching LockOn.
  const right = Math.sin(drone.orbitAngle) * drone.orbitRadius;
  const forward = Math.cos(drone.orbitAngle) * drone.orbitRadius;
  return {
    x: ownerPosition.x + cosYaw * right + sinYaw * forward,
    y: ownerPosition.y - sinYaw * right + cosYaw * forward,
    z: ownerPosition.z + 6 + Math.sin(time * 3 + index * Math.PI) * 2,
  };
}

export function createWingmanState(
  index: number,
  ownerPosition: Vector3,
  ownerYaw: number,
  time: number
): WingmanDroneState {
  const drone: WingmanDroneState = {
    position: { ...ownerPosition },
    yaw: ownerYaw,
    pitch: 0,
    // Start on the old formation sides: drone 0 left, drone 1 right.
    orbitAngle: index === 0 ? -Math.PI / 2 : Math.PI / 2,
    orbitRadius: ORBIT_RADII[index] ?? 24,
    orbitSpeed: ORBIT_SPEED,
    targetId: NO_ID,
    retargetTimer: 0,
    shotTimer: 0.45,
    interceptTimer: 0.8,
  };
  drone.position = desiredOrbitPosition(ownerPosition, ownerYaw, drone, index, time);
  drone.yaw = ownerYaw + drone.orbitAngle + Math.PI / 2;
  return drone;
}

/** Grow/shrink `drones` to `count`, spawning new ones on their orbit slot and dropping extras. */
export function syncWingmen(
  drones: WingmanDroneState[],
  count: number,
  ownerPosition: Vector3,
  ownerYaw: number,
  time: number
): WingmanDroneState[] {
  const wanted = Math.max(0, Math.min(2, count));
  while (drones.length > wanted) drones.pop();
  while (drones.length < wanted) {
    drones.push(createWingmanState(drones.length, ownerPosition, ownerYaw, time));
  }
  return drones;
}

/** Nearest living enemy within `maxRange` of `origin`, or null. Pure, so every peer agrees. */
export function findNearestEnemy<T extends WingmanTargetCandidate>(
  origin: Vector3,
  enemies: readonly T[],
  maxRange: number
): T | null {
  let best: T | null = null;
  let bestDistSq = maxRange * maxRange;
  for (const enemy of enemies) {
    if (!enemy.alive) continue;
    const dSq = distSq(origin, enemy.position);
    if (dSq < bestDistSq) {
      best = enemy;
      bestDistSq = dSq;
    }
  }
  return best;
}

export interface StepWingmanInput {
  ownerPosition: Vector3;
  ownerYaw: number;
  time: number;
  enemies: readonly WingmanTargetCandidate[];
  /** Owner's current lock-on target (enemy kind only): preferred over the nearest enemy. */
  preferredTargetId?: EntityId;
  groundHeightAt?: (x: number, y: number) => number;
}

/**
 * Advances one drone by `dt`: retargets periodically, rotates its orbit slot toward the
 * engaged enemy (or keeps patrolling), follows the orbit point, and faces its heading
 * (tangent while patrolling, the enemy while engaged). Returns the engaged enemy, if any.
 * Firing and missile interception stay in Simulation, which owns weapons and events.
 */
export function stepWingmanDrone(
  drone: WingmanDroneState,
  index: number,
  input: StepWingmanInput,
  dt: number
): WingmanTargetCandidate | null {
  const { ownerPosition, ownerYaw, time, enemies } = input;
  const maxDt = Math.max(0, dt);

  let current: WingmanTargetCandidate | null = null;
  for (const enemy of enemies) {
    if (enemy.id === drone.targetId) {
      current = enemy.alive ? enemy : null;
      break;
    }
  }
  if (current && distSq(drone.position, current.position) > (WINGMAN_DETECT_RANGE * KEEP_RANGE_MUL) ** 2) {
    current = null;
  }
  if (!current) {
    drone.targetId = NO_ID;
    drone.retargetTimer = 0;
  }

  drone.retargetTimer -= maxDt;
  if (drone.retargetTimer <= 0) {
    drone.retargetTimer = RETARGET_INTERVAL;
    let candidate: WingmanTargetCandidate | null = null;
    const preferredId = input.preferredTargetId ?? NO_ID;
    if (preferredId !== NO_ID) {
      for (const enemy of enemies) {
        if (enemy.id === preferredId && enemy.alive && distSq(drone.position, enemy.position) <= WINGMAN_DETECT_RANGE ** 2) {
          candidate = enemy;
          break;
        }
      }
    }
    candidate ??= findNearestEnemy(drone.position, enemies, WINGMAN_DETECT_RANGE);
    if (candidate) {
      if (!current) {
        current = candidate;
      } else if (candidate.id !== current.id) {
        const candDist = Math.sqrt(distSq(drone.position, candidate.position));
        const currDist = Math.sqrt(distSq(drone.position, current.position));
        if (candDist < currDist * SWITCH_RATIO) current = candidate;
      }
      drone.targetId = current.id;
    }
  }

  if (current) {
    const dx = current.position.x - ownerPosition.x;
    const dy = current.position.y - ownerPosition.y;
    const bearing = wrapAngle(Math.atan2(dx, dy) - ownerYaw);
    const desiredAngle = bearing + index * Math.PI;
    drone.orbitAngle = expLerpAngle(drone.orbitAngle, desiredAngle, ENGAGE_ORBIT_BLEND, maxDt);
    drone.orbitAngle = wrapAngle(drone.orbitAngle + drone.orbitSpeed * ENGAGE_SPIN_MUL * maxDt);
  } else {
    drone.orbitAngle = wrapAngle(drone.orbitAngle + drone.orbitSpeed * maxDt);
  }

  const desired = desiredOrbitPosition(ownerPosition, ownerYaw, drone, index, time);
  if (input.groundHeightAt) {
    desired.z = Math.max(desired.z, input.groundHeightAt(desired.x, desired.y) + 4);
  }
  const followSpeed = distSq(drone.position, desired) > SNAP_DISTANCE ** 2 ? FOLLOW_SPEED * 3 : FOLLOW_SPEED;
  drone.position = expLerpVec3(drone.position, desired, followSpeed, maxDt);

  if (current) {
    const dx = current.position.x - drone.position.x;
    const dy = current.position.y - drone.position.y;
    const dz = current.position.z - drone.position.z;
    const desiredYaw = Math.atan2(dx, dy);
    const desiredPitch = clamp(Math.atan2(dz, Math.hypot(dx, dy)), -1.2, 1.2);
    drone.yaw = expLerpAngle(drone.yaw, desiredYaw, FACE_SPEED, maxDt);
    drone.pitch = expLerp(drone.pitch, desiredPitch, FACE_SPEED, maxDt);
  } else {
    const tangentYaw = ownerYaw + drone.orbitAngle + (drone.orbitSpeed >= 0 ? Math.PI / 2 : -Math.PI / 2);
    drone.yaw = expLerpAngle(drone.yaw, tangentYaw, PATROL_FACE_SPEED, maxDt);
    drone.pitch = expLerp(drone.pitch, 0, PATROL_FACE_SPEED, maxDt);
  }

  // Wrap so a long session never accumulates float drift in the snapshot.
  drone.orbitAngle = wrapAngle(drone.orbitAngle);
  drone.yaw = wrapAngle(drone.yaw);
  return current;
}
