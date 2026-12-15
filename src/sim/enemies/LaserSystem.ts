import type { EnemyAircraft } from '../../entities/EnemyManager';
import type { Vector3 } from '../../types';
import type { EntityId, PlayerId } from '../ids';

export const LASER_CHARGE_DURATION = 1.2;
export const LASER_FIRE_DURATION = 0.8;
export const LASER_TICK_INTERVAL = 0.8 / 6;
export const LASER_TICK_DAMAGE = 5;
export const LASER_HIT_RADIUS = 26;
export const LASER_RANGE = 1100;

export interface LaserBeamState {
  enemyId: EntityId;
  targetId: PlayerId;
  origin: Vector3;
  endPos: Vector3;
  phase: 'charge' | 'fire';
  timer: number;
  tickAccum: number;
  chargeDuration: number;
  fireDuration: number;
  tickDamage: number;
  tickInterval: number;
  /** Charge fraction after which the beam stops tracking and locks. */
  trackFraction: number;
}

export interface LaserChargeOptions {
  chargeDuration?: number;
  fireDuration?: number;
  tickDamage?: number;
  /**
   * Fraction of the charge during which the beam keeps tracking the target;
   * after it, the aim is locked. Default reproduces the legacy behavior
   * (tracking stops 0.25s before firing: (1.2 - 0.25) / 1.2).
   */
  trackFraction?: number;
}

function pointToSegmentDistSq(p: Vector3, a: Vector3, b: Vector3): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq <= 1e-6) {
    const dx = p.x - a.x;
    const dy = p.y - a.y;
    const dz = p.z - a.z;
    return dx * dx + dy * dy + dz * dz;
  }
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq)
  );
  const cx = a.x + abx * t;
  const cy = a.y + aby * t;
  const cz = a.z + abz * t;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const dz = p.z - cz;
  return dx * dx + dy * dy + dz * dz;
}

function aimEndPos(origin: Vector3, targetPos: Vector3): Vector3 {
  const dx = targetPos.x - origin.x;
  const dy = targetPos.y - origin.y;
  const dz = targetPos.z - origin.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= 1e-4) {
    return { x: origin.x + LASER_RANGE, y: origin.y, z: origin.z };
  }
  const scale = LASER_RANGE / dist;
  return {
    x: origin.x + dx * scale,
    y: origin.y + dy * scale,
    z: origin.z + dz * scale,
  };
}

export class LaserSystem {
  private readonly beams: LaserBeamState[] = [];

  startCharge(
    enemyId: EntityId,
    targetId: PlayerId,
    origin: Vector3,
    targetPos: Vector3,
    opts: LaserChargeOptions = {}
  ): boolean {
    if (this.beams.some((b) => b.enemyId === enemyId)) return false;
    const chargeDuration = opts.chargeDuration ?? LASER_CHARGE_DURATION;
    const fireDuration = opts.fireDuration ?? LASER_FIRE_DURATION;
    this.beams.push({
      enemyId,
      targetId,
      origin: { ...origin },
      endPos: aimEndPos(origin, targetPos),
      phase: 'charge',
      timer: 0,
      tickAccum: 0,
      chargeDuration,
      fireDuration,
      tickDamage: opts.tickDamage ?? LASER_TICK_DAMAGE,
      tickInterval: fireDuration / 6,
      trackFraction: opts.trackFraction ?? (LASER_CHARGE_DURATION - 0.25) / LASER_CHARGE_DURATION,
    });
    return true;
  }

  update(
    dt: number,
    enemies: readonly EnemyAircraft[],
    players: readonly { id: PlayerId; position: Vector3; alive: boolean; invulnerable: boolean }[],
    onHit: (playerId: PlayerId, damage: number, pos: Vector3) => void
  ): void {
    const enemyMap = new Map<EntityId, EnemyAircraft>();
    for (const e of enemies) {
      if (e.alive) enemyMap.set(e.id, e);
    }
    const playerMap = new Map<PlayerId, { id: PlayerId; position: Vector3; alive: boolean; invulnerable: boolean }>();
    for (const p of players) {
      playerMap.set(p.id, p);
    }

    const hitRadiusSq = LASER_HIT_RADIUS * LASER_HIT_RADIUS;

    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      const enemy = enemyMap.get(b.enemyId);
      if (!enemy) {
        this.beams.splice(i, 1);
        continue;
      }
      b.origin = { ...enemy.position };
      const target = playerMap.get(b.targetId);

      b.timer += dt;
      if (b.phase === 'charge') {
        if (target && b.timer < b.chargeDuration * b.trackFraction) {
          b.endPos = aimEndPos(b.origin, target.position);
        }
        if (b.timer >= b.chargeDuration) {
          b.phase = 'fire';
          b.timer = 0;
          b.tickAccum = b.tickInterval;
        }
      } else {
        b.tickAccum += dt;
        while (b.tickAccum >= b.tickInterval) {
          b.tickAccum -= b.tickInterval;
          for (const p of players) {
            if (!p.alive || p.invulnerable) continue;
            if (pointToSegmentDistSq(p.position, b.origin, b.endPos) <= hitRadiusSq) {
              onHit(p.id, b.tickDamage, { ...p.position });
            }
          }
        }
        if (b.timer >= b.fireDuration) {
          this.beams.splice(i, 1);
        }
      }
    }
  }

  clearAll(): void {
    this.beams.length = 0;
  }

  getBeams(): readonly LaserBeamState[] {
    return this.beams;
  }

  hasWarningFor(playerId: PlayerId): boolean {
    return this.beams.some((b) => b.targetId === playerId);
  }
}
