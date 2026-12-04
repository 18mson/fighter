import { projectPoint } from '../engine/Projection';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import type { EnemyAircraft } from '../entities/EnemyManager';
import { createAircraftSpriteAtlas } from '../sprites/AircraftSprite';
import { ENEMY_PALETTE } from '../sprites/SpritePalette';
import type { CameraState, RenderableItem } from '../types';
import { wrapAngle } from '../utils/MathUtils';

/** Draws enemy aircraft from sim data. Holds the sprite atlas (needs a DOM canvas). */
export class EnemyView {
  private readonly spriteRenderer: SpriteStackRenderer;

  constructor() {
    const atlas = createAircraftSpriteAtlas(ENEMY_PALETTE, 'enemy-v1');
    this.spriteRenderer = new SpriteStackRenderer(atlas.canvas, atlas.stack);
  }

  getSpriteRenderer(): SpriteStackRenderer {
    return this.spriteRenderer;
  }

  collectRenderables(
    enemies: readonly EnemyAircraft[],
    camera: CameraState,
    out: RenderableItem[],
    width = 384,
    height = 216,
    timeSec = 0,
    depthBuffer?: Float32Array
  ): void {
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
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
