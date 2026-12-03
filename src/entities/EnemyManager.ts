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
  private level = 1;
  private levelSpeedMul = 1;
  private globalSalvoCooldown = 5.5;

  setLevelScale(level: number): void {
    this.level = Math.max(1, level);
    this.levelSpeedMul = Math.min(1.45, 1 + (this.level - 1) * 0.06);
  }

  constructor(count = 5) {
    const atlas = createAircraftSpriteAtlas(ENEMY_PALETTE, 'enemy-v1');
    this.spriteRenderer = new SpriteStackRenderer(atlas.canvas, atlas.stack);

    for (let i = 0; i < count; i++) {
      this.enemies.push({
        position: { x: 0, y: 0, z: 100 },
        yaw: 0,
        pitch: 0,
        roll: 0,
        speed: 112 + (i % 3) * 14,
        turnRate: 0.72 + (i % 3) * 0.16,
        missileCooldown: 3.5 + i * 1.4,
        respawnTimer: 0,
        alive: true,
      });
    }
    this.spawnProcedural({ x: 0, y: 0, z: 150 }, 0);
  }

  /**
   * Procedurally places all enemies around the player while keeping them
   * outside the immediate forward lock-on cone at spawn.
   */
  spawnProcedural(playerPos: Vector3, playerYaw: number): void {
    const fwdX = Math.sin(playerYaw);
    const fwdY = Math.cos(playerYaw);

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      let angle = Math.random() * Math.PI * 2;
      // Ensure not directly in front of player nose (dot < 0.55)
      for (let attempt = 0; attempt < 8; attempt++) {
        const ax = Math.sin(angle);
        const ay = Math.cos(angle);
        if (ax * fwdX + ay * fwdY < 0.55) break;
        angle += Math.PI * 0.65;
      }

      const dist = 480 + Math.random() * 480;
      e.position = {
        x: playerPos.x + Math.sin(angle) * dist,
        y: playerPos.y + Math.cos(angle) * dist,
        z: 95 + Math.random() * 75,
      };
      e.yaw = wrapAngle(angle + Math.PI * 0.5 + (Math.random() - 0.5) * 0.6);
      e.pitch = 0;
      e.roll = 0;
      e.missileCooldown = 7.5 + i * 2.2 + Math.random() * 2.0;
      e.respawnTimer = 0;
      e.alive = true;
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
    const activeEnemyMissiles = missiles.getActiveEnemyMissileCount();
    if (activeEnemyMissiles === 0 && this.globalSalvoCooldown > 0) {
      this.globalSalvoCooldown = Math.max(0, this.globalSalvoCooldown - dt);
    }

    // Scale pursuit & turn aggression gently with roguelike level
    const pursuitWeight = clamp(0.35 + (this.level - 1) * 0.14, 0.35, 1.0);
    const turnScale = 0.55 + Math.min(0.65, (this.level - 1) * 0.12);
    const salvoGap = Math.max(2.5, 6.5 - (this.level - 1) * 0.7);

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) {
        e.respawnTimer -= dt;
        if (e.respawnTimer <= 0) {
          this.respawnNear(e, playerPos);
        }
        continue;
      }

      // Blend gentle patrol orbit with pursuit steering based on level
      const dxp = playerPos.x - e.position.x;
      const dyp = playerPos.y - e.position.y;
      const dzp = playerPos.z - e.position.z;
      const distToPlayer = Math.hypot(dxp, dyp, dzp);

      const desiredYaw = Math.atan2(dxp, dyp);
      const yawErr = shortestAngleDelta(e.yaw, desiredYaw);
      const orbitBias = (i % 2 === 0 ? 0.38 : -0.38) * (1 - pursuitWeight);
      const turnCmd = clamp(yawErr * 1.25 * pursuitWeight + orbitBias, -1, 1);

      e.yaw = wrapAngle(e.yaw + turnCmd * e.turnRate * turnScale * dt);
      e.roll = expLerp(e.roll, turnCmd * 0.65, 4.5, dt);

      const desiredPitch = clamp(dzp / Math.max(120, distToPlayer), -0.35, 0.35);
      e.pitch = expLerp(e.pitch, desiredPitch, 2.5, dt);

      const cosP = Math.cos(e.pitch);
      const spd = e.speed * this.levelSpeedMul;
      e.position.x += Math.sin(e.yaw) * cosP * spd * dt;
      e.position.y += Math.cos(e.yaw) * cosP * spd * dt;
      e.position.z = clamp(e.position.z + Math.sin(e.pitch) * spd * dt, 45, 320);

      // Re-center if drifted too far from player
      if (distToPlayer > 2200) {
        this.respawnNear(e, playerPos);
        continue;
      }

      // Fire twin homing missiles when aligned, in range, and global salvo gap has elapsed
      e.missileCooldown -= dt;
      if (
        playerActive &&
        e.missileCooldown <= 0 &&
        this.globalSalvoCooldown <= 0 &&
        distToPlayer > 280 &&
        distToPlayer < 1000 &&
        Math.abs(yawErr) < 0.48 &&
        activeEnemyMissiles === 0
      ) {
        e.missileCooldown = 9.0 + Math.random() * 4.0;
        this.globalSalvoCooldown = salvoGap;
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
    width = 384,
    height = 216,
    timeSec = 0,
    depthBuffer?: Float32Array
  ): void {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;

      const proj = projectPoint(e.position, camera, { width, height });
      if (!proj.visible) continue;

      if (depthBuffer) {
        const px = Math.min(width - 1, Math.max(0, Math.round(proj.screenX)));
        const py = Math.min(height - 1, Math.max(0, Math.round(proj.screenY)));
        if (proj.depth > depthBuffer[py * width + px] + 18) continue;
      }

      const relativeYaw = wrapAngle(e.yaw - camera.yaw);
      const renderScale = proj.scale * 1.0;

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
            flameLevel: 1,
            flameTime: timeSec + i * 0.37,
          });
        },
      });
    }
  }
}
