import type { Vector3 } from '../types';
import type { EntityId } from './ids';
import type { PlayerModifiers } from '../core/RoguelikeManager';

/** Computes the effective weapon damage multiplier for a player. */
export function computeWeaponDamageMult(
  modifiers: PlayerModifiers,
  kind: 'cannon' | 'missile',
  perfectDodgerTimer: number,
  perfectDodgerMult: number,
  counterWindowTimer = 0,
  counterWindowMissileMult = 1
): number {
  let mult = (kind === 'cannon' ? modifiers.cannonDamageMult : modifiers.missileDamageMult) * modifiers.synergyDamageMult;
  if (modifiers.perfectDodger && perfectDodgerTimer > 0) mult *= perfectDodgerMult;
  if (kind === 'missile' && counterWindowTimer > 0) mult *= counterWindowMissileMult;
  return mult;
}

export interface ChainTargetCandidate {
  id: EntityId;
  alive: boolean;
  position: Vector3;
}

/** Finds the nearest alive enemy (excluding `killedId`) within `radius` for Chain Missile splash. */
export function findNearestChainTarget<T extends ChainTargetCandidate>(
  enemies: readonly T[],
  pos: Vector3,
  killedId: EntityId,
  radius: number
): T | null {
  let nearest: T | null = null;
  let bestSq = radius * radius;
  for (const e of enemies) {
    if (!e.alive || e.id === killedId) continue;
    const dx = e.position.x - pos.x;
    const dy = e.position.y - pos.y;
    const dz = e.position.z - pos.z;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq <= bestSq) {
      bestSq = dSq;
      nearest = e;
    }
  }
  return nearest;
}
