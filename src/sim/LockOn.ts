import type { Vector3 } from '../types';
import type { EntityId } from './ids';

export type LockTargetKind = 'enemy' | 'player';

export interface LockTarget {
  kind: LockTargetKind;
  id: EntityId;
  position: Vector3;
}

export interface LockCandidate extends LockTarget {
  distance: number;
}

const MIN_RANGE = 40;
const MAX_RANGE = 1150;
const MIN_DOT = 0.86;

/** Nearest target inside the forward lock cone. Pure function so every peer agrees. */
export function findLockCandidate(
  origin: Vector3,
  yaw: number,
  pitch: number,
  targets: readonly LockTarget[]
): LockCandidate | null {
  const cosPitch = Math.cos(pitch);
  const fwdX = Math.sin(yaw) * cosPitch;
  const fwdY = Math.cos(yaw) * cosPitch;
  const fwdZ = Math.sin(pitch);

  let best: LockCandidate | null = null;
  for (const t of targets) {
    const dx = t.position.x - origin.x;
    const dy = t.position.y - origin.y;
    const dz = t.position.z - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < MIN_RANGE || dist > MAX_RANGE) continue;
    const dot = (dx * fwdX + dy * fwdY + dz * fwdZ) / dist;
    if (dot >= MIN_DOT && (!best || dist < best.distance)) {
      best = { ...t, distance: dist };
    }
  }
  return best;
}
