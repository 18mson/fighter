import type { EnemyManager } from '../entities/EnemyManager';
import type { Vector3 } from '../types';
import type { EntityId, PlayerId } from './ids';

export interface EmpZone {
  ownerId: PlayerId;
  position: Vector3;
  until: number;
}

/** Manages active Flare Mine EMP zones that deal periodic AoE damage to nearby enemies. */
export class EmpSystem {
  private zones: EmpZone[] = [];

  addZone(ownerId: PlayerId, position: Vector3, until: number): void {
    this.zones.push({ ownerId, position: { ...position }, until });
  }

  clear(): void {
    this.zones = [];
  }

  step(
    time: number,
    dt: number,
    radius: number,
    dps: number,
    enemies: EnemyManager,
    onKilled: (pos: Vector3, enemyId: EntityId, killerId: PlayerId) => void
  ): void {
    if (this.zones.length === 0) return;
    this.zones = this.zones.filter((z) => z.until > time);
    const radiusSq = radius * radius;
    for (const zone of this.zones) {
      for (const e of enemies.getEnemies()) {
        if (!e.alive) continue;
        const dx = e.position.x - zone.position.x;
        const dy = e.position.y - zone.position.y;
        const dz = e.position.z - zone.position.z;
        if (dx * dx + dy * dy + dz * dz > radiusSq) continue;
        if (enemies.damageEnemy(e.id, dps * dt, 'cannon')) {
          onKilled({ ...e.position }, e.id, zone.ownerId);
        }
      }
    }
  }
}
