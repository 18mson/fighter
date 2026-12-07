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

  startCharge(enemyId: EntityId, targetId: PlayerId, origin: Vector3, targetPos: Vector3): boolean {
    if (this.beams.some((b) => b.enemyId === enemyId)) return false;
    this.beams.push({
      enemyId,
      targetId,
      origin: { ...origin },
      endPos: aimEndPos(origin, targetPos),
      phase: 'charge',
      timer: 0,
      tickAccum: 0,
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
        if (target && b.timer < LASER_CHARGE_DURATION - 0.25) {
          b.endPos = aimEndPos(b.origin, target.position);
        }
        if (b.timer >= LASER_CHARGE_DURATION) {
          b.phase = 'fire';
          b.timer = 0;
          b.tickAccum = LASER_TICK_INTERVAL;
        }
      } else {
        b.tickAccum += dt;
        while (b.tickAccum >= LASER_TICK_INTERVAL) {
          b.tickAccum -= LASER_TICK_INTERVAL;
          for (const p of players) {
            if (!p.alive || p.invulnerable) continue;
            if (pointToSegmentDistSq(p.position, b.origin, b.endPos) <= hitRadiusSq) {
              onHit(p.id, LASER_TICK_DAMAGE, { ...p.position });
            }
          }
        }
        if (b.timer >= LASER_FIRE_DURATION) {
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
