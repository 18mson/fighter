import type { ArmJointAngles } from '../entities/IronManKinematics';
import type { EntityId } from './ids';
import type { LockTargetKind } from './LockOn';

/** Seconds a hand must aim at its target before its missile launches. */
export const MECH_AIM_TIME = 0.45;
/** Seconds one hand rests after firing; the other hand is unaffected. */
export const MECH_HAND_COOLDOWN = 2.0;
/** Aim takes this much longer while boosting (arm must swing out of the swept pose). */
export const MECH_BOOST_AIM_SLOWDOWN = 1.6;

export type MechArmSide = 'left' | 'right';

export interface MechArmState {
  /** Seconds until this hand can aim again. */
  cooldown: number;
  /** Aim progress in seconds toward MECH_AIM_TIME; 0 when idle. */
  aimTimer: number;
  /** Assigned target while aiming; -1 when idle. */
  targetId: EntityId;
  targetKind: LockTargetKind;
  /** Last solved aim joints (sim-side IK), consumed by the renderer. */
  joints: ArmJointAngles;
}

export function createMechArmState(): MechArmState {
  return {
    cooldown: 0,
    aimTimer: 0,
    targetId: -1,
    targetKind: 'enemy',
    joints: { pitch: 3.0, abduct: 0.3, elbow: 0.4 },
  };
}

export interface MechArmTargetRef {
  id: EntityId;
  kind: LockTargetKind;
}

export interface MechArmHandInput {
  side: MechArmSide;
  /** Cooldown finished and not currently aiming. */
  available: boolean;
  /** Key (`kind:id`) of the target this hand is already aiming at, or null. */
  aimingKey: string | null;
  /** Aim cost per target index (lower = nearer arm for that target). */
  costs: readonly number[];
}

export const mechTargetKey = (t: { id: EntityId; kind: LockTargetKind }): string => `${t.kind}:${t.id}`;

/**
 * Assigns free hands to marked targets. Pure so the rules can be pinned by tests:
 * - two targets + two free hands: each hand a distinct target, cheapest total pairing;
 * - one target + two free hands: only the nearest hand takes it;
 * - targets already being aimed at by a busy hand are reserved for that hand;
 * - one free hand takes its cheapest remaining target.
 * Returns side -> index into `targets`.
 */
export function assignMechArmTargets(
  targets: readonly MechArmTargetRef[],
  hands: readonly MechArmHandInput[]
): Map<MechArmSide, number> {
  const result = new Map<MechArmSide, number>();
  if (targets.length === 0) return result;
  const reserved = new Set<string>();
  for (const h of hands) {
    if (h.aimingKey) reserved.add(h.aimingKey);
  }
  const free = hands.filter((h) => h.available);
  if (free.length === 0) return result;
  const availableIdx = targets
    .map((_t, i) => i)
    .filter((i) => !reserved.has(mechTargetKey(targets[i])));
  if (availableIdx.length === 0) return result;

  if (free.length === 1) {
    const hand = free[0];
    let best = availableIdx[0];
    for (const i of availableIdx) {
      if (hand.costs[i] < hand.costs[best]) best = i;
    }
    result.set(hand.side, best);
    return result;
  }

  // Two free hands.
  if (availableIdx.length === 1) {
    const only = availableIdx[0];
    let best = free[0];
    for (const h of free) {
      if (h.costs[only] < best.costs[only]) best = h;
    }
    result.set(best.side, only);
    return result;
  }

  const [a, b] = free;
  const [i, j] = [availableIdx[0], availableIdx[1]];
  const direct = a.costs[i] + b.costs[j];
  const crossed = a.costs[j] + b.costs[i];
  if (direct <= crossed) {
    result.set(a.side, i);
    result.set(b.side, j);
  } else {
    result.set(a.side, j);
    result.set(b.side, i);
  }
  return result;
}
