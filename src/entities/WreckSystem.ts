import type { ParticleSystem } from '../effects/ParticleSystem';
import { projectPoint } from '../engine/Projection';
import type { SpriteStackRenderer } from '../engine/SpriteStack';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import { wrapAngle } from '../utils/MathUtils';

interface Wreck {
  active: boolean;
  position: Vector3;
  velocity: Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  spinRoll: number;
  spinPitch: number;
  smokeTimer: number;
  isEnemy: boolean;
}

const MAX_WRECKS = 8;

export class WreckSystem {
  private readonly pool: Wreck[] = [];

  constructor() {
    for (let i = 0; i < MAX_WRECKS; i++) {
      this.pool.push({
        active: false,
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        yaw: 0,
        pitch: 0,
        roll: 0,
        spinRoll: 3.2,
        spinPitch: -1.1,
        smokeTimer: 0,
        isEnemy: false,
      });
    }
  }

  spawn(
    position: Vector3,
    velocity: Vector3,
    yaw: number,
    pitch: number,
    roll: number,
    isEnemy: boolean
  ): void {
    for (let i = 0; i < this.pool.length; i++) {
      const w = this.pool[i];
      if (!w.active) {
        w.active = true;
        w.position = { ...position };
        w.velocity = {
          x: velocity.x * 0.68,
          y: velocity.y * 0.68,
          z: Math.min(velocity.z * 0.5, 10),
        };
        w.yaw = yaw;
        w.pitch = pitch;
        w.roll = roll;
        w.spinRoll = (Math.random() > 0.5 ? 1 : -1) * (3.2 + Math.random() * 1.8);
        w.spinPitch = -0.9 - Math.random() * 0.6;
        w.smokeTimer = 0;
        w.isEnemy = isEnemy;
        return;
      }
    }
  }

  update(
    dt: number,
    particles: ParticleSystem,
    getGroundHeight: (x: number, y: number) => number,
    onImpact: (pos: Vector3) => void
  ): void {
    for (let i = 0; i < this.pool.length; i++) {
      const w = this.pool[i];
      if (!w.active) continue;

      w.velocity.z -= 72 * dt;
      w.velocity.x *= Math.max(0, 1 - 0.18 * dt);
      w.velocity.y *= Math.max(0, 1 - 0.18 * dt);

      w.position.x += w.velocity.x * dt;
      w.position.y += w.velocity.y * dt;
      w.position.z += w.velocity.z * dt;

      w.roll = wrapAngle(w.roll + w.spinRoll * dt);
      w.pitch = Math.max(-1.2, w.pitch + w.spinPitch * dt);

      w.smokeTimer -= dt;
      if (w.smokeTimer <= 0) {
        w.smokeTimer = 0.032;
        particles.emitFireSmoke(w.position);
      }

      const groundZ = getGroundHeight(w.position.x, w.position.y);
      if (w.position.z <= groundZ) {
        w.active = false;
        onImpact({ x: w.position.x, y: w.position.y, z: groundZ });
      }
    }
  }

  collectRenderables(
    camera: CameraState,
    playerSprite: SpriteStackRenderer,
    enemySprite: SpriteStackRenderer,
    out: RenderableItem[],
    width = 384,
    height = 216,
    depthBuffer?: Float32Array
  ): void {
    for (let i = 0; i < this.pool.length; i++) {
      const w = this.pool[i];
      if (!w.active) continue;

      const proj = projectPoint(w.position, camera, { width, height });
      if (!proj.visible) continue;

      if (depthBuffer) {
        const px = Math.min(width - 1, Math.max(0, Math.round(proj.screenX)));
        const py = Math.min(height - 1, Math.max(0, Math.round(proj.screenY)));
        if (proj.depth > depthBuffer[py * width + px] + 16) continue;
      }

      const renderer = w.isEnemy ? enemySprite : playerSprite;
      const relativeYaw = wrapAngle(w.yaw - camera.yaw);
      const renderScale = proj.scale * 1.0;

      out.push({
        depth: proj.depth,
        draw: (ctx) => {
          renderer.render(ctx, {
            screenX: proj.screenX,
            screenY: proj.screenY,
            scale: renderScale,
            relativeYaw,
            cameraPitch: camera.pitch,
            aircraftPitch: w.pitch,
            aircraftRoll: w.roll,
            cameraRoll: camera.roll,
          });
        },
      });
    }
  }
}
