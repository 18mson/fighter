import { projectPoint } from '../engine/Projection';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import type { EnemyAircraft } from '../entities/EnemyManager';
import { IronManRig, type IronManPose } from '../entities/IronManRig';
import { createAircraftSpriteAtlas } from '../sprites/AircraftSprite';
import {
  AEGIS_PALETTE,
  BOSS_PALETTE,
  DRONE_PALETTE,
  ENEMY_PALETTE,
  LANCER_PALETTE,
  LASER_GUNNER_PALETTE,
  STRIKER_PALETTE,
} from '../sprites/SpritePalette';
import type { EnemyKindId } from '../sim/enemies/EnemyKinds';
import type { CameraState, RenderableItem } from '../types';
import { wrapAngle } from '../utils/MathUtils';

/** Draws enemy aircraft from sim data. Holds the sprite atlases (needs a DOM canvas). */
export class EnemyView {
  private readonly spriteRenderer: SpriteStackRenderer;
  private readonly bossRenderer: SpriteStackRenderer;
  private readonly ironManRig = new IronManRig();
  private lastIronManPulse = 0;
  private lastIronManVolley = 0;
  private lastIronManTime = -1;
  private readonly kindRenderers = new Map<EnemyKindId, SpriteStackRenderer>();

  constructor() {
    const atlas = createAircraftSpriteAtlas(ENEMY_PALETTE, 'enemy-v1');
    this.spriteRenderer = new SpriteStackRenderer(atlas.canvas, atlas.stack);
    const bossAtlas = createAircraftSpriteAtlas(BOSS_PALETTE, 'enemy-boss-v1');
    this.bossRenderer = new SpriteStackRenderer(bossAtlas.canvas, bossAtlas.stack);
    this.kindRenderers.set('interceptor', this.spriteRenderer);
    const strikerAtlas = createAircraftSpriteAtlas(STRIKER_PALETTE, 'enemy-striker-v1');
    this.kindRenderers.set('striker', new SpriteStackRenderer(strikerAtlas.canvas, strikerAtlas.stack));
    const laserAtlas = createAircraftSpriteAtlas(LASER_GUNNER_PALETTE, 'enemy-laser-v1');
    this.kindRenderers.set('laser_gunner', new SpriteStackRenderer(laserAtlas.canvas, laserAtlas.stack));
    const lancerAtlas = createAircraftSpriteAtlas(LANCER_PALETTE, 'enemy-lancer-v1');
    this.kindRenderers.set('lancer', new SpriteStackRenderer(lancerAtlas.canvas, lancerAtlas.stack));
    const aegisAtlas = createAircraftSpriteAtlas(AEGIS_PALETTE, 'enemy-aegis-v1');
    this.kindRenderers.set('aegis', new SpriteStackRenderer(aegisAtlas.canvas, aegisAtlas.stack));
    this.kindRenderers.set('warder', new SpriteStackRenderer(aegisAtlas.canvas, aegisAtlas.stack));
    const droneAtlas = createAircraftSpriteAtlas(DRONE_PALETTE, 'enemy-drone-v1');
    this.kindRenderers.set('drone', new SpriteStackRenderer(droneAtlas.canvas, droneAtlas.stack));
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
      const renderScale = proj.scale * (e.renderScaleMul ?? 1.0);
      const isIronMan = Boolean(e.isBoss && e.bossId === 'final');
      if (isIronMan) {
        const dt =
          this.lastIronManTime < 0
            ? 1 / 60
            : Math.max(0.001, Math.min(0.1, timeSec - this.lastIronManTime));
        this.lastIronManTime = timeSec;
        const bp = e.bossPose;
        const pose: IronManPose =
          (bp?.unibeamTimer ?? 0) > 0
            ? 'unibeam_charge'
            : (bp?.missilePodTimer ?? 0) > 0
              ? 'missile_volley'
              : (bp?.aimTimer ?? 0) > 0
                ? 'aim_dual'
                : e.speed > 170
                  ? 'boost_chase'
                  : 'cruise';
        this.ironManRig.setPose(pose);
        if ((bp?.firePulseSeq ?? 0) > this.lastIronManPulse) {
          this.lastIronManPulse = bp?.firePulseSeq ?? 0;
          this.ironManRig.pulseFire();
        }
        if ((bp?.volleySeq ?? 0) > this.lastIronManVolley) {
          this.lastIronManVolley = bp?.volleySeq ?? 0;
          this.ironManRig.fireVolley();
        }
        const armor = Math.min(2, Math.max(0, (bp?.phase ?? 1) - 1)) as 0 | 1 | 2;
        this.ironManRig.update(dt, { aimPitch: bp?.aimPitch ?? 0, armor });
      }
      const renderer = e.isBoss
        ? this.bossRenderer
        : (e.kind ? this.kindRenderers.get(e.kind) : undefined) ?? this.spriteRenderer;
      const maxHp = e.maxHealth ?? 100;
      const telegraph = (e.telegraphTimer ?? 0) > 0;

      out.push({
        depth: proj.depth,
        draw: (ctx) => {
          if (isIronMan) {
            this.ironManRig.render(ctx, {
              screenX: proj.screenX,
              screenY: proj.screenY,
              scale: renderScale,
              relativeYaw,
              cameraPitch: camera.pitch,
              cameraRoll: camera.roll,
              pitch: e.pitch,
              roll: e.roll,
              timeSec,
            });
          } else {
            renderer.render(ctx, {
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
          }
          if ((e.kind === 'warder' && (e.shield ?? 0) > 0) || e.protectedByEscort) {
            const radiusX = Math.max(9, 14 * renderScale);
            const radiusY = Math.max(6, 9 * renderScale);
            ctx.save();
            ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
            ctx.beginPath();
            ctx.ellipse(proj.screenX, proj.screenY, radiusX, radiusY, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
          if (telegraph) {
            ctx.save();
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(proj.screenX, proj.screenY, Math.max(4, 9 * renderScale), 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
          const hp = e.health ?? maxHp;
          const shield = e.shield ?? 0;
          const maxShield = e.maxShield ?? 0;
          if ((hp > 0 && hp < maxHp) || (shield > 0 && maxShield > 0)) {
            const barW = Math.max(12, Math.min(34, Math.round(24 * renderScale)));
            const barH = Math.max(2, Math.round(3 * Math.min(1.4, Math.max(0.7, renderScale))));
            const barX = Math.round(proj.screenX - barW / 2);
            const barY = Math.round(proj.screenY - Math.max(10, 18 * renderScale) - barH);
            if (hp > 0 && hp < maxHp) {
              const ratio = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
              ctx.fillStyle = 'rgba(10, 14, 20, 0.85)';
              ctx.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
              ctx.fillStyle = ratio > 0.5 ? '#4ade80' : ratio > 0.25 ? '#facc15' : '#ef4444';
              ctx.fillRect(barX, barY, Math.max(1, Math.round(barW * ratio)), barH);
            }
            if (shield > 0 && maxShield > 0) {
              const sRatio = Math.max(0, Math.min(1, shield / maxShield));
              const sY = barY - barH - 2;
              ctx.fillStyle = 'rgba(10, 14, 20, 0.85)';
              ctx.fillRect(barX - 1, sY - 1, barW + 2, barH + 2);
              ctx.fillStyle = '#38bdf8';
              ctx.fillRect(barX, sY, Math.max(1, Math.round(barW * sRatio)), barH);
            }
          }
        },
      });
    }
  }
}
