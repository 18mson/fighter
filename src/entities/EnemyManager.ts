import { projectPoint } from '../engine/Projection';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import { createAircraftSpriteAtlas } from '../sprites/AircraftSprite';
import { ENEMY_PALETTE } from '../sprites/SpritePalette';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import { wrapAngle } from '../utils/MathUtils';
import type { ProjectileSystem } from './ProjectileSystem';

export interface EnemyAircraft {
  position: Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  orbitDir: number;
  turnRate: number;
  respawnTimer: number;
  alive: boolean;
}

export class EnemyManager {
  private readonly enemies: EnemyAircraft[] = [];
  private readonly spriteRenderer: SpriteStackRenderer;

  constructor(count = 5) {
    const atlas = createAircraftSpriteAtlas(ENEMY_PALETTE, 'enemy-v1');
    this.spriteRenderer = new SpriteStackRenderer(atlas.canvas, atlas.stack);

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const dist = 380 + (i % 3) * 220;
      this.enemies.push({
        position: {
          x: Math.cos(angle) * dist,
          y: Math.sin(angle) * dist,
          z: 85 + (i % 3) * 30,
        },
        yaw: wrapAngle(angle + Math.PI * 0.5),
        pitch: 0,
        roll: 0.35,
        speed: 95 + (i % 3) * 18,
        orbitDir: i % 2 === 0 ? 1 : -1,
        turnRate: 0.26 + (i % 3) * 0.08,
        respawnTimer: 0,
        alive: true,
      });
    }
  }

  private respawnNear(enemy: EnemyAircraft, playerPos: Vector3): void {
    const angle = Math.random() * Math.PI * 2;
    const dist = 520 + Math.random() * 480;
    enemy.position.x = playerPos.x + Math.cos(angle) * dist;
    enemy.position.y = playerPos.y + Math.sin(angle) * dist;
    enemy.position.z = 75 + Math.random() * 90;
    enemy.yaw = wrapAngle(angle + Math.PI * 0.6);
    enemy.alive = true;
    enemy.respawnTimer = 0;
  }

  update(
    dt: number,
    playerPos: Vector3,
    projectiles: ProjectileSystem,
    onEnemyDestroyed: (pos: Vector3) => void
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

      // Patrol flight
      e.yaw = wrapAngle(e.yaw + e.orbitDir * e.turnRate * dt);
      e.roll = e.orbitDir * 0.38;
      e.position.x += Math.sin(e.yaw) * e.speed * dt;
      e.position.y += Math.cos(e.yaw) * e.speed * dt;

      // Re-center if drifted too far from player
      const dxp = e.position.x - playerPos.x;
      const dyp = e.position.y - playerPos.y;
      if (dxp * dxp + dyp * dyp > 2200 * 2200) {
        this.respawnNear(e, playerPos);
        continue;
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
          e.alive = false;
          e.respawnTimer = 4.0;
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
