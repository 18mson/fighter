import { projectPoint } from '../engine/Projection';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import { createAircraftSpriteAtlas } from '../sprites/AircraftSprite';
import { ENEMY_PALETTE } from '../sprites/SpritePalette';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import { clamp, expLerp, shortestAngleDelta, wrapAngle } from '../utils/MathUtils';
import type { MissileSystem } from './MissileSystem';
import type { ProjectileSystem } from './ProjectileSystem';

export interface EnemyAircraft {
  position: Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  turnRate: number;
  missileCooldown: number;
  respawnTimer: number;
  alive: boolean;
}

export interface LockCandidate {
  index: number;
  position: Vector3;
  distance: number;
}

export class EnemyManager {
  private readonly enemies: EnemyAircraft[] = [];
  private readonly spriteRenderer: SpriteStackRenderer;

  constructor(count = 5) {
    const atlas = createAircraftSpriteAtlas(ENEMY_PALETTE, 'enemy-v1');
    this.spriteRenderer = new SpriteStackRenderer(atlas.canvas, atlas.stack);

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const dist = 360 + (i % 3) * 190;
      this.enemies.push({
        position: {
          x: Math.cos(angle) * dist,
          y: Math.sin(angle) * dist,
          z: 85 + (i % 3) * 28,
        },
        yaw: wrapAngle(angle + Math.PI * 0.5),
        pitch: 0,
        roll: 0,
        speed: 112 + (i % 3) * 14,
        turnRate: 0.72 + (i % 3) * 0.16,
        missileCooldown: 2.5 + i * 1.4,
        respawnTimer: 0,
        alive: true,
      });
    }
  }

  getEnemies(): readonly EnemyAircraft[] {
    return this.enemies;
  }

  getSpriteRenderer(): SpriteStackRenderer {
    return this.spriteRenderer;
  }

  destroyEnemy(index: number): void {
    const e = this.enemies[index];
    if (!e || !e.alive) return;
    e.alive = false;
    e.respawnTimer = 4.0;
  }

  private respawnNear(enemy: EnemyAircraft, playerPos: Vector3): void {
    const angle = Math.random() * Math.PI * 2;
    const dist = 500 + Math.random() * 440;
    enemy.position.x = playerPos.x + Math.cos(angle) * dist;
    enemy.position.y = playerPos.y + Math.sin(angle) * dist;
    enemy.position.z = 80 + Math.random() * 85;
    enemy.yaw = wrapAngle(Math.atan2(playerPos.x - enemy.position.x, playerPos.y - enemy.position.y));
    enemy.missileCooldown = 3.5 + Math.random() * 3.0;
    enemy.alive = true;
    enemy.respawnTimer = 0;
  }

  findLockCandidate(
    playerPos: Vector3,
    playerYaw: number,
    playerPitch: number
  ): LockCandidate | null {
    const cosPitch = Math.cos(playerPitch);
    const fwdX = Math.sin(playerYaw) * cosPitch;
    const fwdY = Math.cos(playerYaw) * cosPitch;
    const fwdZ = Math.sin(playerPitch);

    let best: LockCandidate | null = null;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;

      const dx = e.position.x - playerPos.x;
      const dy = e.position.y - playerPos.y;
      const dz = e.position.z - playerPos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 40 || dist > 1150) continue;

      const dot = (dx * fwdX + dy * fwdY + dz * fwdZ) / dist;
      if (dot >= 0.86) {
        if (!best || dist < best.distance) {
          best = { index: i, position: e.position, distance: dist };
        }
      }
    }

    return best;
  }

  update(
    dt: number,
    playerPos: Vector3,
    playerActive: boolean,
    projectiles: ProjectileSystem,
    missiles: MissileSystem,
    onEnemyDestroyed: (pos: Vector3) => void,
    onEnemyFiredMissile: () => void
  ): void {
    const activeProjectiles = projectiles.getActiveProjectiles();
    const hitRadiusSq = 28 * 28;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) {
        e.respawnTimer -= dt;
        if (e.respawnTimer <= 0) {
          this.respawnNear(e, playerPos);
        }
        continue;
      }

      // Aggressive pursuit steering toward player
      const dxp = playerPos.x - e.position.x;
      const dyp = playerPos.y - e.position.y;
      const dzp = playerPos.z - e.position.z;
      const distToPlayer = Math.hypot(dxp, dyp, dzp);

      const desiredYaw = Math.atan2(dxp, dyp);
      const yawErr = shortestAngleDelta(e.yaw, desiredYaw);
      const turnCmd = clamp(yawErr * 1.4, -1, 1);

      e.yaw = wrapAngle(e.yaw + turnCmd * e.turnRate * dt);
      e.roll = expLerp(e.roll, turnCmd * 0.65, 4.5, dt);

      const desiredPitch = clamp(dzp / Math.max(120, distToPlayer), -0.35, 0.35);
      e.pitch = expLerp(e.pitch, desiredPitch, 2.5, dt);

      const cosP = Math.cos(e.pitch);
      e.position.x += Math.sin(e.yaw) * cosP * e.speed * dt;
      e.position.y += Math.cos(e.yaw) * cosP * e.speed * dt;
      e.position.z = clamp(e.position.z + Math.sin(e.pitch) * e.speed * dt, 45, 320);

      // Re-center if drifted too far from player
      if (distToPlayer > 2200) {
        this.respawnNear(e, playerPos);
        continue;
      }

      // Fire twin homing missiles when aligned & in combat range
      e.missileCooldown -= dt;
      if (
        playerActive &&
        e.missileCooldown <= 0 &&
        distToPlayer > 220 &&
        distToPlayer < 1050 &&
        Math.abs(yawErr) < 0.75 &&
        missiles.getActiveEnemyMissileCount() === 0
      ) {
        e.missileCooldown = 7.5 + Math.random() * 3.5;
        missiles.launchEnemyTwinSalvo(e.position, playerPos);
        onEnemyFiredMissile();
      }

      // Check projectile hits
      for (let j = 0; j < activeProjectiles.length; j++) {
        const p = activeProjectiles[j];
        if (!p.active) continue;
        const dx = p.position.x - e.position.x;
        const dy = p.position.y - e.position.y;
        const dz = p.position.z - e.position.z;
        if (dx * dx + dy * dy + dz * dz <= hitRadiusSq) {
          p.active = false;
          this.destroyEnemy(i);
          onEnemyDestroyed({ ...e.position });
          break;
        }
      }
    }
  }

  getAliveCount(): number {
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].alive) count++;
    }
    return count;
  }

  collectRenderables(
    camera: CameraState,
    out: RenderableItem[],
    width = 640,
    height = 360
  ): void {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;

      const proj = projectPoint(e.position, camera, { width, height });
      if (!proj.visible) continue;

      const relativeYaw = wrapAngle(e.yaw - camera.yaw);
      const renderScale = proj.scale * 0.88;

      out.push({
        depth: proj.depth,
        draw: (ctx) => {
          this.spriteRenderer.render(ctx, {
            screenX: proj.screenX,
            screenY: proj.screenY,
            scale: renderScale,
            relativeYaw,
            cameraPitch: camera.pitch,
            aircraftPitch: e.pitch,
            aircraftRoll: e.roll,
            cameraRoll: camera.roll,
          });
        },
      });
    }
  }
}
