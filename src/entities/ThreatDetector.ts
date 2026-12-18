import type { Vector3 } from '../types';
import { clamp } from '../utils/MathUtils';
import type { PlayerId } from '../sim/ids';

/**
 * Perfect band: press evade with this much time-to-impact left (seconds).
 * Tuned so the dodged missiles reach the aircraft's plane as the barrel roll
 * passes its second knife-edge attitude (~270°): travel time from press to
 * crossing is roughly TTI + HIT_RADIUS/closing, i.e. ~0.49s into the 0.65s roll.
 */
export const PERFECT_TTI_MIN = 0.3;
export const PERFECT_TTI_MAX = 0.42;

/** Narrow QTE evade window: only succeeds when the missile is very close (~0.48s before impact). */
export const EVADE_TTI_MAX = 0.48;
/** The timing ring appears at this TTI and converges to the target ring at EVADE_TTI_MAX. */
export const RING_SHOW_TTI = 1.9;
/** Collision radius used for missile-vs-target impact and TTI estimation. */
export const MISSILE_HIT_RADIUS = 24;

/** True when an evade pressed at `tti` seconds-to-impact earns the perfect grade. */
export function isPerfectTti(tti: number): boolean {
  return tti >= PERFECT_TTI_MIN && tti <= PERFECT_TTI_MAX;
}

export interface IncomingMissileStatus {
  count: number;
  /** Distance of the closest incoming missile (world units). */
  minDistance: number;
  /** Time-to-impact (seconds) of the most urgent incoming missile, from real closing speed. */
  minTti: number;
  /** True once the most urgent missile is inside the evade window. */
  inEvadeWindow: boolean;
  /** True once the most urgent missile is inside the perfect evade window. */
  inPerfectWindow: boolean;
  /** True while the timing ring should be on screen (TTI <= RING_SHOW_TTI). */
  ringVisible: boolean;
  /** 0 = ring at full size, 1 = ring exactly on the target ring (window open). Never exceeds 1. */
  ringProgress: number;
}

export const EMPTY_INCOMING_STATUS: IncomingMissileStatus = {
  count: 0,
  minDistance: Infinity,
  minTti: Infinity,
  inEvadeWindow: false,
  inPerfectWindow: false,
  ringVisible: false,
  ringProgress: 0,
};

export interface ThreatMissileSample {
  alive: boolean;
  evaded: boolean;
  targetKind: 'none' | 'enemy' | 'player';
  owner: 'player' | 'enemy';
  targetId: PlayerId;
  position: Vector3;
  velocity: Vector3;
}

/** True when a pooled missile is actively homing on the given player (or any player if omitted). */
export function isIncomingMissile(m: ThreatMissileSample, playerId?: PlayerId): boolean {
  if (!m.alive || m.evaded || m.targetKind !== 'player') return false;
  return playerId === undefined ? m.owner === 'enemy' : m.targetId === playerId;
}

/** Seconds until a missile reaches the player, using the real closing speed along the line of sight. */
export function computeTimeToImpact(m: ThreatMissileSample, playerPos: Vector3, playerVel: Vector3): number {
  const rx = m.position.x - playerPos.x;
  const ry = m.position.y - playerPos.y;
  const rz = m.position.z - playerPos.z;
  const dist = Math.hypot(rx, ry, rz) || 1;
  const vx = m.velocity.x - playerVel.x;
  const vy = m.velocity.y - playerVel.y;
  const vz = m.velocity.z - playerVel.z;
  const closing = -(rx * vx + ry * vy + rz * vz) / dist;
  if (closing <= 1) return Infinity;
  return Math.max(0, (dist - MISSILE_HIT_RADIUS) / closing);
}

/** Computes closest incoming missile distance, time-to-impact, and QTE evade ring progress. */
export function computeIncomingStatus(
  pool: readonly ThreatMissileSample[],
  playerPos: Vector3,
  playerVel: Vector3,
  evadeBonus = 0,
  playerId?: PlayerId
): IncomingMissileStatus {
  let count = 0;
  let minDistance = Infinity;
  let minTti = Infinity;
  const maxTti = EVADE_TTI_MAX + evadeBonus;

  for (let i = 0; i < pool.length; i++) {
    const m = pool[i];
    if (!isIncomingMissile(m, playerId)) continue;
    count++;
    const dist = Math.hypot(
      m.position.x - playerPos.x,
      m.position.y - playerPos.y,
      m.position.z - playerPos.z
    );
    if (dist < minDistance) minDistance = dist;
    const tti = computeTimeToImpact(m, playerPos, playerVel);
    if (tti < minTti) minTti = tti;
  }

  const ringVisible = count > 0 && minTti <= RING_SHOW_TTI;
  const ringProgress = ringVisible
    ? clamp((RING_SHOW_TTI - minTti) / Math.max(0.1, RING_SHOW_TTI - maxTti), 0, 1)
    : 0;

  return {
    count,
    minDistance,
    minTti,
    inEvadeWindow: count > 0 && minTti <= maxTti,
    inPerfectWindow: count > 0 && isPerfectTti(minTti),
    ringVisible,
    ringProgress,
  };
}
