import { projectPoint } from '../engine/Projection';
import type { AircraftState, CameraState, RenderableItem, Vector3 } from '../types';

export interface Projectile {
  active: boolean;
  position: Vector3;
  velocity: Vector3;
  life: number;
}

const MAX_PROJECTILES = 48;

export class ProjectileSystem {
  private readonly pool: Projectile[] = [];
  private cooldown = 0;

  constructor() {
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      this.pool.push({
        active: false,
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        life: 0,
      });
    }
  }

  tryFire(aircraft: AircraftState, cooldownMul = 1, spreadShot = false): boolean {
    if (this.cooldown > 0) return false;
    this.cooldown = 0.14 * cooldownMul;

    const sinYaw = Math.sin(aircraft.yaw);
    const cosYaw = Math.cos(aircraft.yaw);
    const cosPitch = Math.cos(aircraft.pitch);
    const sinPitch = Math.sin(aircraft.pitch);
    const speed = aircraft.speed + 520;

    // Right vector for twin wing-mounted cannons (+ optional center bolt)
    const rightX = cosYaw;
    const rightY = -sinYaw;
    const sides = spreadShot ? [-1, 0, 1] : [-1, 1];

    for (const side of sides) {
      this.spawn(
        {
          x: aircraft.position.x + sinYaw * 14 + rightX * side * 12,
          y: aircraft.position.y + cosYaw * 14 + rightY * side * 12,
          z: aircraft.position.z + 2,
        },
        {
          x: sinYaw * cosPitch * speed,
          y: cosYaw * cosPitch * speed,
          z: sinPitch * speed,
        }
      );
    }
    return true;
  }

  private spawn(position: Vector3, velocity: Vector3): void {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) {
        p.active = true;
        p.position = position;
        p.velocity = velocity;
        p.life = 1.35;
        return;
      }
    }
  }

  update(dt: number): void {
    if (this.cooldown > 0) {
      this.cooldown = Math.max(0, this.cooldown - dt);
    }

    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.position.x += p.velocity.x * dt;
      p.position.y += p.velocity.y * dt;
      p.position.z += p.velocity.z * dt;
    }
  }

  getActiveProjectiles(): readonly Projectile[] {
    return this.pool;
  }

  collectRenderables(
    camera: CameraState,
    out: RenderableItem[],
    width = 384,
    height = 216,
    depthBuffer?: Float32Array
  ): void {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;

      const proj = projectPoint(p.position, camera, { width, height });
      if (!proj.visible) continue;

      if (depthBuffer) {
        const px = Math.min(width - 1, Math.max(0, Math.round(proj.screenX)));
        const py = Math.min(height - 1, Math.max(0, Math.round(proj.screenY)));
        if (proj.depth > depthBuffer[py * width + px] + 10) continue;
      }

      const size = Math.max(2, Math.round(3.5 * proj.scale));
      out.push({
        depth: proj.depth,
        draw: (ctx) => {
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(
            Math.round(proj.screenX - size * 0.5),
            Math.round(proj.screenY - size * 0.5),
            size,
            size
          );
          ctx.fillStyle = '#f97316';
          ctx.fillRect(
            Math.round(proj.screenX - size * 0.25),
            Math.round(proj.screenY - size * 0.25),
            Math.max(1, Math.floor(size * 0.5)),
            Math.max(1, Math.floor(size * 0.5))
          );
        },
      });
    }
  }
}
